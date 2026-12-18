# CinemaCord VPN Sidecar (`cinemacord-vpn`)

Sidecar opcional escrito en **Go** usando `wireguard-go/tun/netstack` (espacio de usuario puro: **sin permisos de Administrador**, **sin driver Wintun**, **sin modificar las rutas de Windows**).

## Prioridad de túnel
1. **WireGuard `.conf` propio** (`--wg-conf ruta/a/tu.conf`)
2. **Cloudflare WARP automático gratuito** (sin cuenta, perfil cacheado en `%LOCALAPPDATA%\CinemaCord\warp-profile.json`)
3. **Proxy fallback opcional** (`--fallback-proxy 127.0.0.1:PORT`, p. ej. cliente Psiphon local)

Expone un proxy local unificado **SOCKS5 + HTTP CONNECT** en `127.0.0.1:10808` que la Guardia VPN del daemon Rust detecta automáticamente.

## Compilación (requiere Go 1.22+)
```powershell
npm run build:vpn
```
El binario generado se coloca en `release-out/addon-dist/bin/cinemacord-vpn.exe`.
