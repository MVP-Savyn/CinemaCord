package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/crypto/curve25519"
	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

// CinemaCord User-Space VPN Sidecar (Zero Admin / Zero Wintun / Zero Tor)
// Priority order:
//   1. Custom WireGuard .conf (--wg-conf <path>)
//   2. Automatic Cloudflare WARP (free, no account, cached in warp-profile.json)
//   3. Psiphon / External Fallback Proxy (--fallback-proxy <host:port>, e.g. Psiphon Go client)
//
// Exposes a local SOCKS5 + HTTP CONNECT proxy on 127.0.0.1:10808 so cinemacord-daemon
// can route outbound requests through the encrypted tunnel without altering Windows routes.

type wgConfig struct {
	PrivateKeyHex string
	PeerPublicHex string
	Endpoint      string
	LocalIPs      []netip.Addr
	DNS           []netip.Addr
	MTU           int
	Reserved      []byte
}

type warpProfile struct {
	PrivateKey string `json:"privateKey"`
	PublicKey  string `json:"publicKey"`
	PeerPubKey string `json:"peerPublicKey"`
	Endpoint   string `json:"endpoint"`
	V4         string `json:"v4"`
	V6         string `json:"v6"`
	ClientID   string `json:"clientId"`
}

func main() {
	listenAddr := flag.String("listen", "127.0.0.1:10808", "Local SOCKS5/HTTP proxy listen address")
	wgConfPath := flag.String("wg-conf", "", "Optional WireGuard .conf file (priority 1)")
	profilePath := flag.String("warp-profile", defaultWarpProfilePath(), "Path to cached Cloudflare WARP profile")
	fallbackProxy := flag.String("fallback-proxy", "", "Optional fallback upstream proxy host:port (e.g. Psiphon local proxy)")
	flag.Parse()

	log.SetFlags(log.LstdFlags | log.Lshortfile)
	log.Printf("[cinemacord-vpn] Starting user-space VPN sidecar on %s", *listenAddr)

	var dialFn func(ctx context.Context, network, addr string) (net.Conn, error)
	var activeMode string
	var wgDev *device.Device

	// Priority 1: Custom WireGuard .conf
	if strings.TrimSpace(*wgConfPath) != "" {
		cfg, err := parseWireGuardConf(*wgConfPath)
		if err != nil {
			log.Printf("[cinemacord-vpn] WireGuard .conf load failed: %v (falling back to WARP)", err)
		} else {
			dev, tnet, err := startUserspaceWireGuard(cfg)
			if err != nil {
				log.Printf("[cinemacord-vpn] WireGuard user-space init failed: %v (falling back to WARP)", err)
			} else {
				wgDev = dev
				dialFn = tnet.DialContext
				activeMode = "wireguard-custom"
			}
		}
	}

	// Priority 2: Automatic Cloudflare WARP (free, no account)
	if dialFn == nil {
		cfg, err := loadOrRegisterWarp(*profilePath)
		if err != nil {
			log.Printf("[cinemacord-vpn] Cloudflare WARP registration failed: %v", err)
		} else {
			dev, tnet, err := startUserspaceWireGuard(cfg)
			if err != nil {
				log.Printf("[cinemacord-vpn] Cloudflare WARP tunnel failed: %v", err)
			} else {
				wgDev = dev
				dialFn = tnet.DialContext
				activeMode = "cloudflare-warp"
			}
		}
	}

	// Priority 3: Fallback upstream proxy (e.g. Psiphon Go client)
	if dialFn == nil && strings.TrimSpace(*fallbackProxy) != "" {
		upstream := strings.TrimSpace(*fallbackProxy)
		log.Printf("[cinemacord-vpn] Using fallback upstream proxy %s", upstream)
		dialFn = func(ctx context.Context, network, addr string) (net.Conn, error) {
			return dialViaHTTPConnect(ctx, upstream, addr)
		}
		activeMode = "fallback-proxy"
	}

	if dialFn == nil {
		log.Fatalf("[cinemacord-vpn] No VPN backend succeeded (WireGuard/WARP/Fallback). Exiting.")
	}

	defer func() {
		if wgDev != nil {
			wgDev.Close()
		}
	}()

	ln, err := net.Listen("tcp", *listenAddr)
	if err != nil {
		log.Fatalf("[cinemacord-vpn] Failed to listen on %s: %v", *listenAddr, err)
	}
	defer ln.Close()

	log.Printf("[cinemacord-vpn] READY mode=%s listen=%s", activeMode, *listenAddr)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		<-sigCh
		log.Printf("[cinemacord-vpn] Shutting down...")
		_ = ln.Close()
	}()

	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go handleClient(c, dialFn)
	}
}

func defaultWarpProfilePath() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base, _ = os.UserConfigDir()
	}
	return filepath.Join(base, "CinemaCord", "warp-profile.json")
}

func generateWireGuardKeypair() (privB64, pubB64 string, err error) {
	var priv [32]byte
	if _, err = rand.Read(priv[:]); err != nil {
		return "", "", err
	}
	priv[0] &= 248
	priv[31] &= 127
	priv[31] |= 64
	pub, err := curve25519.X25519(priv[:], curve25519.Basepoint)
	if err != nil {
		return "", "", err
	}
	return base64.StdEncoding.EncodeToString(priv[:]), base64.StdEncoding.EncodeToString(pub), nil
}

func loadOrRegisterWarp(path string) (*wgConfig, error) {
	if raw, err := os.ReadFile(path); err == nil {
		var p warpProfile
		if json.Unmarshal(raw, &p) == nil && p.PrivateKey != "" && p.PeerPubKey != "" && p.V4 != "" {
			return warpProfileToWG(&p)
		}
	}

	privB64, pubB64, err := generateWireGuardKeypair()
	if err != nil {
		return nil, err
	}

	payload := map[string]any{
		"key":        pubB64,
		"install_id": "",
		"fcm_token":  "",
		"tos":        time.Now().UTC().Format(time.RFC3339Nano),
		"model":      "PC",
		"type":       "Android",
		"locale":     "en_US",
	}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequest("POST", "https://api.cloudflareclient.com/v0a2158/reg", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "okhttp/3.12.1")

	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("WARP reg request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("WARP reg HTTP %d", resp.StatusCode)
	}

	var parsed struct {
		Config struct {
			ClientID string `json:"client_id"`
			Peers    []struct {
				PublicKey string `json:"public_key"`
				Endpoint  struct {
					Host string `json:"host"`
				} `json:"endpoint"`
			} `json:"peers"`
			Interface struct {
				Addresses struct {
					V4 string `json:"v4"`
					V6 string `json:"v6"`
				} `json:"addresses"`
			} `json:"interface"`
		} `json:"config"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("WARP decode: %w", err)
	}
	if len(parsed.Config.Peers) == 0 {
		return nil, fmt.Errorf("WARP response had no peers")
	}

	ep := parsed.Config.Peers[0].Endpoint.Host
	if !strings.Contains(ep, ":") {
		ep = "162.159.192.1:2408"
	}
	prof := warpProfile{
		PrivateKey: privB64,
		PublicKey:  pubB64,
		PeerPubKey: parsed.Config.Peers[0].PublicKey,
		Endpoint:   ep,
		V4:         parsed.Config.Interface.Addresses.V4,
		V6:         parsed.Config.Interface.Addresses.V6,
		ClientID:   parsed.Config.ClientID,
	}

	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	if out, err := json.MarshalIndent(&prof, "", "  "); err == nil {
		_ = os.WriteFile(path, out, 0o600)
	}
	return warpProfileToWG(&prof)
}

func warpProfileToWG(p *warpProfile) (*wgConfig, error) {
	privHex, err := b64ToHex(p.PrivateKey)
	if err != nil {
		return nil, err
	}
	peerHex, err := b64ToHex(p.PeerPubKey)
	if err != nil {
		return nil, err
	}
	v4, err := netip.ParseAddr(strings.Split(p.V4, "/")[0])
	if err != nil {
		return nil, err
	}
	ips := []netip.Addr{v4}
	if p.V6 != "" {
		if v6, err := netip.ParseAddr(strings.Split(p.V6, "/")[0]); err == nil {
			ips = append(ips, v6)
		}
	}
	return &wgConfig{
		PrivateKeyHex: privHex,
		PeerPublicHex: peerHex,
		Endpoint:      p.Endpoint,
		LocalIPs:      ips,
		DNS:           []netip.Addr{netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr("1.0.0.1")},
		MTU:           1280,
	}, nil
}

func parseWireGuardConf(path string) (*wgConfig, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	cfg := &wgConfig{
		DNS: []netip.Addr{netip.MustParseAddr("1.1.1.1")},
		MTU: 1280,
	}
	sc := bufio.NewScanner(bytes.NewReader(raw))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "[") {
			continue
		}
		parts := strings.SplitN(line, "=", 2)
		if len(parts) != 2 {
			continue
		}
		k := strings.ToLower(strings.TrimSpace(parts[0]))
		v := strings.TrimSpace(parts[1])
		switch k {
		case "privatekey":
			if h, err := b64ToHex(v); err == nil {
				cfg.PrivateKeyHex = h
			}
		case "publickey":
			if h, err := b64ToHex(v); err == nil {
				cfg.PeerPublicHex = h
			}
		case "endpoint":
			cfg.Endpoint = v
		case "address":
			for _, item := range strings.Split(v, ",") {
				ipStr := strings.TrimSpace(strings.Split(strings.TrimSpace(item), "/")[0])
				if addr, err := netip.ParseAddr(ipStr); err == nil {
					cfg.LocalIPs = append(cfg.LocalIPs, addr)
				}
			}
		case "dns":
			cfg.DNS = nil
			for _, item := range strings.Split(v, ",") {
				if addr, err := netip.ParseAddr(strings.TrimSpace(item)); err == nil {
					cfg.DNS = append(cfg.DNS, addr)
				}
			}
		}
	}
	if cfg.PrivateKeyHex == "" || cfg.PeerPublicHex == "" || cfg.Endpoint == "" || len(cfg.LocalIPs) == 0 {
		return nil, fmt.Errorf("incomplete WireGuard .conf")
	}
	return cfg, nil
}

func b64ToHex(s string) (string, error) {
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(s))
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func startUserspaceWireGuard(cfg *wgConfig) (*device.Device, *netstack.Net, error) {
	tunDev, tnet, err := netstack.CreateNetTUN(cfg.LocalIPs, cfg.DNS, cfg.MTU)
	if err != nil {
		return nil, nil, err
	}
	dev := device.NewDevice(tunDev, conn.NewDefaultBind(), device.NewLogger(device.LogLevelError, "[wg] "))
	uapi := fmt.Sprintf(
		"private_key=%s\npublic_key=%s\nendpoint=%s\nallowed_ip=0.0.0.0/0\nallowed_ip=::/0\npersistent_keepalive_interval=25\n",
		cfg.PrivateKeyHex, cfg.PeerPublicHex, cfg.Endpoint,
	)
	if err := dev.IpcSet(uapi); err != nil {
		dev.Close()
		return nil, nil, err
	}
	if err := dev.Up(); err != nil {
		dev.Close()
		return nil, nil, err
	}
	return dev, tnet, nil
}

// Unified SOCKS5 + HTTP CONNECT handler on the same local port.
func handleClient(client net.Conn, dialFn func(context.Context, string, string) (net.Conn, error)) {
	defer client.Close()
	br := bufio.NewReader(client)
	first, err := br.Peek(1)
	if err != nil {
		return
	}
	if first[0] == 0x05 {
		handleSocks5(client, br, dialFn)
	} else {
		handleHTTPProxy(client, br, dialFn)
	}
}

func handleSocks5(client net.Conn, br *bufio.Reader, dialFn func(context.Context, string, string) (net.Conn, error)) {
	hdr := make([]byte, 2)
	if _, err := io.ReadFull(br, hdr); err != nil {
		return
	}
	methods := make([]byte, int(hdr[1]))
	if _, err := io.ReadFull(br, methods); err != nil {
		return
	}
	_, _ = client.Write([]byte{0x05, 0x00}) // No auth

	req := make([]byte, 4)
	if _, err := io.ReadFull(br, req); err != nil || req[1] != 0x01 {
		return
	}
	var host string
	switch req[3] {
	case 0x01:
		ip := make([]byte, 4)
		if _, err := io.ReadFull(br, ip); err != nil {
			return
		}
		host = net.IP(ip).String()
	case 0x03:
		n, err := br.ReadByte()
		if err != nil {
			return
		}
		dom := make([]byte, int(n))
		if _, err := io.ReadFull(br, dom); err != nil {
			return
		}
		host = string(dom)
	case 0x04:
		ip := make([]byte, 16)
		if _, err := io.ReadFull(br, ip); err != nil {
			return
		}
		host = net.IP(ip).String()
	default:
		return
	}
	portBuf := make([]byte, 2)
	if _, err := io.ReadFull(br, portBuf); err != nil {
		return
	}
	port := int(portBuf[0])<<8 | int(portBuf[1])
	target := net.JoinHostPort(host, fmt.Sprintf("%d", port))

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	remote, err := dialFn(ctx, "tcp", target)
	cancel()
	if err != nil {
		_, _ = client.Write([]byte{0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	defer remote.Close()
	_, _ = client.Write([]byte{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
	pipeBidirectional(client, br, remote)
}

func handleHTTPProxy(client net.Conn, br *bufio.Reader, dialFn func(context.Context, string, string) (net.Conn, error)) {
	req, err := http.ReadRequest(br)
	if err != nil {
		return
	}
	target := req.Host
	if !strings.Contains(target, ":") {
		if req.Method == http.MethodConnect {
			target += ":443"
		} else {
			target += ":80"
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	remote, err := dialFn(ctx, "tcp", target)
	cancel()
	if err != nil {
		_, _ = client.Write([]byte("HTTP/1.1 502 Bad Gateway\r\n\r\n"))
		return
	}
	defer remote.Close()

	if req.Method == http.MethodConnect {
		_, _ = client.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n"))
		pipeBidirectional(client, br, remote)
		return
	}
	_ = req.Write(remote)
	pipeBidirectional(client, br, remote)
}

func dialViaHTTPConnect(ctx context.Context, proxyAddr, target string) (net.Conn, error) {
	var d net.Dialer
	c, err := d.DialContext(ctx, "tcp", proxyAddr)
	if err != nil {
		return nil, err
	}
	fmt.Fprintf(c, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target)
	br := bufio.NewReader(c)
	statusLine, err := br.ReadString('\n')
	if err != nil || !strings.Contains(statusLine, "200") {
		_ = c.Close()
		return nil, fmt.Errorf("upstream CONNECT failed: %s", strings.TrimSpace(statusLine))
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil || strings.TrimSpace(line) == "" {
			break
		}
	}
	return c, nil
}

func pipeBidirectional(client net.Conn, br *bufio.Reader, remote net.Conn) {
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(remote, br)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(client, remote)
		done <- struct{}{}
	}()
	<-done
}
