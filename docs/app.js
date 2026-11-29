(() => {
  /* =====================================================================
     1. FONDO ANIMADO INTERACTIVO (RED P2P EN CANVAS) + SELECTOR DE TEMA
     ===================================================================== */
  const canvas = document.getElementById("bgCanvas");
  const canvasWrap = document.getElementById("bgCanvasWrap");
  const btnAnimar = document.getElementById("btnAnimar");
  const circlesTray = document.getElementById("circlesTray");
  const circleBtns = Array.from(document.querySelectorAll(".circle-btn"));

  const THEME_COLORS = {
    stremio: { dot: "rgba(157, 130, 255, 0.72)", line: "rgba(157, 130, 255, 0.15)" },
    cyber: { dot: "rgba(0, 212, 255, 0.7)", line: "rgba(0, 212, 255, 0.14)" },
    cinema: { dot: "rgba(245, 158, 11, 0.72)", line: "rgba(245, 158, 11, 0.14)" }
  };

  let activeTheme = "stremio";
  let animEnabled = true;
  let nodes = [];
  let rafId = null;

  const initNodes = () => {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = Math.min(54, Math.max(22, Math.floor((canvas.width * canvas.height) / 32000)));
    nodes = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      vx: (Math.random() - 0.5) * 0.42,
      vy: (Math.random() - 0.5) * 0.42,
      r: 1.5 + Math.random() * 1.8
    }));
  };

  const renderBg = () => {
    if (!animEnabled || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const palette = THEME_COLORS[activeTheme] || THEME_COLORS.stremio;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      a.x += a.vx;
      a.y += a.vy;
      if (a.x < 0 || a.x > canvas.width) a.vx *= -1;
      if (a.y < 0 || a.y > canvas.height) a.vy *= -1;

      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < 155) {
          ctx.strokeStyle = palette.line;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      ctx.fillStyle = palette.dot;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
      ctx.fill();
    }
    rafId = requestAnimationFrame(renderBg);
  };

  initNodes();
  renderBg();
  window.addEventListener("resize", initNodes);

  btnAnimar?.addEventListener("click", () => {
    animEnabled = !animEnabled;
    btnAnimar.classList.toggle("active", animEnabled);
    canvasWrap?.classList.toggle("active", animEnabled);
    circlesTray?.classList.toggle("open", animEnabled);
    if (animEnabled) renderBg();
    else if (rafId) cancelAnimationFrame(rafId);
  });

  circleBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      activeTheme = btn.dataset.theme || "stremio";
      document.body.dataset.theme = activeTheme;
      circleBtns.forEach(b => b.classList.toggle("active", b === btn));
    });
  });

  /* =====================================================================
     2. ÍNDICE LATERAL + SIDEBAR DOCS (SCROLL SPY)
     ===================================================================== */
  const sideDots = Array.from(document.querySelectorAll(".side-index-dot"));
  const docsLinks = Array.from(document.querySelectorAll(".docs-side-link"));
  const spyTargets = sideDots.length ? sideDots : docsLinks;
  const sections = spyTargets
    .map(el => document.querySelector(el.getAttribute("href") || ""))
    .filter(Boolean);

  if ("IntersectionObserver" in window && sections.length) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const id = "#" + entry.target.id;
        spyTargets.forEach(d => d.classList.toggle("active", d.getAttribute("href") === id));
      });
    }, { rootMargin: "-35% 0px -50% 0px" });
    sections.forEach(sec => io.observe(sec));
  }

  /* =====================================================================
     3. SIMULADOR INTERACTIVO DEL REPRODUCTOR CINEMACORD
     ===================================================================== */
  const mockStage = document.getElementById("mockStage");
  const mockCinemaFrame = document.getElementById("mockCinemaFrame");
  const mockAspectBadge = document.getElementById("mockAspectBadge");
  const mockModePill = document.getElementById("mockModePill");
  const mockOsd = document.getElementById("mockOsd");
  const mockSubOverlay = document.getElementById("mockSubOverlay");
  const mockPopover = document.getElementById("mockPopover");
  const mockSyncVal = document.getElementById("mockSyncVal");
  const mockSyncMinus = document.getElementById("mockSyncMinus");
  const mockSyncPlus = document.getElementById("mockSyncPlus");
  const mockSyncDone = document.getElementById("mockSyncDone");
  const mockTime = document.getElementById("mockTime");
  const mockSeekFill = document.getElementById("mockSeekFill");
  const mockSeekThumb = document.getElementById("mockSeekThumb");
  const mockSeekBar = document.getElementById("mockSeekBar");
  const mockPlayBtn = document.getElementById("mockPlayBtn");
  const mockPlaySvg = document.getElementById("mockPlaySvg");
  const mockBackBtn = document.getElementById("mockBackBtn");
  const mockFwdBtn = document.getElementById("mockFwdBtn");
  const mockAudioBtn = document.getElementById("mockAudioBtn");
  const mockSubBtn = document.getElementById("mockSubBtn");
  const mockStatsBtn = document.getElementById("mockStatsBtn");
  const mockAspectBtn = document.getElementById("mockAspectBtn");
  const mockPipBtn = document.getElementById("mockPipBtn");

  const TOTAL_SEC = 5820;
  let curSec = 1480;
  let playing = true;
  let activePop = null;
  let streamMode = "tunnel";
  let audioLang = "Japonés (Original)";
  let subLang = "Español (OpenSubtitles v3)";
  let subSize = 100;
  let subPos = 0;
  let subOffset = 0;
  let aspectIdx = 0;
  let osdTimer = null;

  const ASPECTS = [
    { name: "Original", cls: "", badge: "Original · Keyframe exacto" },
    { name: "Recortar (Llenar)", cls: "mode-cover", badge: "Recortar (Llenar)" },
    { name: "Estirar", cls: "mode-stretch", badge: "Estirar" },
    { name: "Zoom 125%", cls: "mode-zoom", badge: "Zoom 125%" },
    { name: "Cine 21:9", cls: "mode-cine", badge: "Cine 21:9" }
  ];

  const SUB_LINES = {
    "Español (OpenSubtitles v3)": "\"Todos arrancan a la vez en el mismo keyframe.<br />Cada amigo elige su audio y sus subtítulos.\"",
    "English SDH (Incrustado)": "\"Keyframe-aligned seeks keep subtitles<br />locked frame-for-frame for everyone.\"",
    "Español latinoamericano": "\"El modo Torrent Directo conecta tu PC directo<br />al swarm con OpenSubtitles propios.\""
  };

  const fmtTime = sec => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return [h, m, r].map(v => String(v).padStart(2, "0")).join(":");
  };

  const fmtOffset = v => (v > 0.01 ? "+" : "") + v.toFixed(1) + "s";

  const showMockOsd = text => {
    if (!mockOsd) return;
    if (osdTimer) clearTimeout(osdTimer);
    mockOsd.textContent = text;
    mockOsd.classList.add("visible");
    osdTimer = setTimeout(() => mockOsd.classList.remove("visible"), 1600);
  };

  const renderSubState = () => {
    if (!mockSubOverlay) return;
    mockSubOverlay.style.setProperty("--mock-sub-scale", String(subSize / 100));
    mockSubOverlay.style.setProperty("--mock-sub-pos", subPos + "px");
    if (subLang === "Desactivados") {
      mockSubOverlay.style.display = "none";
    } else {
      mockSubOverlay.style.display = "block";
      mockSubOverlay.innerHTML = SUB_LINES[subLang] || SUB_LINES["Español (OpenSubtitles v3)"];
    }
    if (mockSyncVal) mockSyncVal.textContent = fmtOffset(subOffset);
  };

  const updateMockTime = () => {
    const pct = (curSec / TOTAL_SEC) * 100;
    if (mockSeekFill) mockSeekFill.style.width = pct.toFixed(2) + "%";
    if (mockSeekThumb) mockSeekThumb.style.left = pct.toFixed(2) + "%";
    if (mockTime) mockTime.textContent = fmtTime(curSec) + " / " + fmtTime(TOTAL_SEC);
  };

  setInterval(() => {
    if (playing) {
      curSec = (curSec + 1) % TOTAL_SEC;
      updateMockTime();
    }
  }, 1000);
  updateMockTime();
  renderSubState();

  const closeMockPop = () => {
    activePop = null;
    if (mockPopover) {
      mockPopover.classList.remove("open", "right");
      mockPopover.innerHTML = "";
    }
  };

  const openMockPop = (name, alignRight, htmlBuilder) => {
    if (!mockPopover) return;
    if (activePop === name) {
      closeMockPop();
      return;
    }
    activePop = name;
    mockPopover.classList.toggle("right", alignRight);
    mockPopover.innerHTML = "";
    htmlBuilder(mockPopover);
    mockPopover.classList.add("open");
  };

  mockModePill?.addEventListener("click", () => {
    streamMode = streamMode === "tunnel" ? "torrent-direct" : "tunnel";
    mockModePill.textContent = streamMode === "tunnel" ? "🌐 Modo: Túnel Cloudflare" : "🧲 Modo: Torrent Directo";
    showMockOsd(streamMode === "tunnel" ? "Túnel Cloudflare · Apto para web y móvil" : "Torrent Directo · Solo plugin PC + OpenSubtitles");
    if (activePop === "stats") {
      closeMockPop();
      mockStatsBtn?.click();
    }
  });

  mockPlayBtn?.addEventListener("click", () => {
    playing = !playing;
    if (mockPlaySvg) {
      mockPlaySvg.innerHTML = playing
        ? '<path d="M6 5h4v14H6V5Zm8 0h4v14h-4V5Z"/>'
        : '<path d="M8 5v14l11-7-11-7Z"/>';
    }
    showMockOsd(playing ? "Reproduciendo sincronizado" : "Pausa sincronizada");
  });

  mockBackBtn?.addEventListener("click", () => {
    curSec = Math.max(0, curSec - 10);
    updateMockTime();
    showMockOsd("-10s · Keyframe exacto");
  });
  mockFwdBtn?.addEventListener("click", () => {
    curSec = Math.min(TOTAL_SEC - 1, curSec + 10);
    updateMockTime();
    showMockOsd("+10s · Keyframe exacto");
  });

  mockSeekBar?.addEventListener("click", e => {
    const rect = mockSeekBar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    curSec = Math.floor(ratio * TOTAL_SEC);
    updateMockTime();
    showMockOsd("Salto sincronizado (" + fmtTime(curSec) + ")");
  });

  mockAudioBtn?.addEventListener("click", () => {
    openMockPop("audio", true, pop => {
      pop.innerHTML = '<div class="mp-head">Pista de audio (independiente)</div>';
      ["Japonés (Original)", "Español (Castellano)", "English 5.1"].forEach(lang => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "mp-item" + (lang === audioLang ? " active" : "");
        b.textContent = lang;
        b.onclick = () => {
          audioLang = lang;
          closeMockPop();
          showMockOsd("Audio: " + lang);
        };
        pop.appendChild(b);
      });
    });
  });

  mockSubBtn?.addEventListener("click", () => {
    openMockPop("sub", true, pop => {
      const grid = document.createElement("div");
      grid.className = "mp-sub-grid";
      const left = document.createElement("div");
      left.className = "mp-sub-list";
      left.innerHTML = '<div class="mp-head">OpenSubtitles / MKV</div>';
      ["Desactivados", "Español (OpenSubtitles v3)", "Español latinoamericano", "English SDH (Incrustado)"].forEach(lang => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "mp-item" + (lang === subLang ? " active" : "");
        b.textContent = lang;
        b.onclick = () => {
          subLang = lang;
          renderSubState();
          closeMockPop();
        };
        left.appendChild(b);
      });

      const right = document.createElement("div");
      right.className = "mp-sub-ctrl";
      const syncBtn = document.createElement("button");
      syncBtn.type = "button";
      syncBtn.className = "mp-sync-btn";
      syncBtn.textContent = "Ajustar Sync ±";
      syncBtn.onclick = () => {
        closeMockPop();
        mockStage?.classList.add("sync-mode");
      };
      right.appendChild(syncBtn);

      const mkStep = (lbl, getV, delta) => {
        const box = document.createElement("div");
        const t = document.createElement("div");
        t.className = "mp-step-lbl";
        t.textContent = lbl;
        const row = document.createElement("div");
        row.className = "mp-step-row";
        const m = document.createElement("button");
        m.type = "button"; m.className = "mp-step-b"; m.textContent = "−";
        const v = document.createElement("span");
        v.className = "mp-step-v"; v.textContent = getV();
        const p = document.createElement("button");
        p.type = "button"; p.className = "mp-step-b"; p.textContent = "+";
        m.onclick = () => { delta(-1); v.textContent = getV(); renderSubState(); };
        p.onclick = () => { delta(1); v.textContent = getV(); renderSubState(); };
        row.append(m, v, p);
        box.append(t, row);
        return box;
      };
      right.appendChild(mkStep("Tamaño", () => subSize + "%", d => { subSize = Math.max(60, Math.min(200, subSize + d * 10)); }));
      right.appendChild(mkStep("Posición", () => (subPos >= 0 ? "+" : "") + subPos + "px", d => { subPos = Math.max(-20, Math.min(80, subPos + d * 8)); }));

      grid.append(left, right);
      pop.appendChild(grid);
    });
  });

  mockSyncMinus?.addEventListener("click", () => {
    subOffset = Math.round((subOffset - 0.1) * 10) / 10;
    renderSubState();
  });
  mockSyncPlus?.addEventListener("click", () => {
    subOffset = Math.round((subOffset + 0.1) * 10) / 10;
    renderSubState();
  });
  mockSyncVal?.addEventListener("click", () => {
    subOffset = 0;
    renderSubState();
  });
  mockSyncDone?.addEventListener("click", () => {
    mockStage?.classList.remove("sync-mode");
  });

  mockAspectBtn?.addEventListener("click", () => {
    aspectIdx = (aspectIdx + 1) % ASPECTS.length;
    const item = ASPECTS[aspectIdx];
    if (mockCinemaFrame) mockCinemaFrame.className = "mock-cinema-frame " + item.cls;
    if (mockAspectBadge) mockAspectBadge.textContent = item.badge;
    showMockOsd("Pantalla: " + item.name);
  });

  mockPipBtn?.addEventListener("click", () => {
    showMockOsd("PiP arrastrable sobre Discord / OS PiP en Android");
  });

  mockStatsBtn?.addEventListener("click", () => {
    openMockPop("stats", true, pop => {
      const modeName = streamMode === "tunnel" ? "Túnel Cloudflare + P2P" : "Torrent Directo (Plugin)";
      const pipe = streamMode === "tunnel" ? "Remux -c:v copy" : "Torrent local + RTX/Remux";
      pop.innerHTML = `
        <div class="mp-head" style="color:#fff;font-size:13px;text-transform:none">Telemetría en vivo</div>
        <div class="mp-stats-grid">
          <div><div class="mp-stat-k">Modo</div><div class="mp-stat-v">${modeName}</div></div>
          <div><div class="mp-stat-k">Pipeline</div><div class="mp-stat-v">${pipe}</div></div>
          <div><div class="mp-stat-k">Subtítulos</div><div class="mp-stat-v">OpenSubtitles v3</div></div>
          <div><div class="mp-stat-k">Alineación</div><div class="mp-stat-v">Keyframe PTS 0ms</div></div>
          <div><div class="mp-stat-k">Subida host</div><div class="mp-stat-v">${streamMode === "tunnel" ? "Compartida P2P" : "0 KB/s vídeo"}</div></div>
          <div><div class="mp-stat-k">Espectadores</div><div class="mp-stat-v">4 en llamada</div></div>
        </div>
      `;
    });
  });

  /* =====================================================================
     4. COPIAR COMANDOS Y MODAL LINUX
     ===================================================================== */
  document.querySelectorAll(".copy-code-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const text = btn.getAttribute("data-copy")
        || (btn.id === "btnCopyLinuxCurl" ? (document.getElementById("linuxCurlCmd")?.textContent || "") : "");
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text.trim());
        const prev = btn.textContent;
        btn.textContent = "Copiado ✓";
        setTimeout(() => { btn.textContent = prev; }, 1500);
      } catch {}
    });
  });

  const linuxModal = document.getElementById("linuxModal");
  const btnLinuxCascade = document.getElementById("btnLinuxCascade");
  const linuxModalClose = document.getElementById("linuxModalClose");

  const openLinuxModal = () => {
    if (!linuxModal) return;
    linuxModal.classList.add("open");
    linuxModal.setAttribute("aria-hidden", "false");
  };
  const closeLinuxModal = () => {
    if (!linuxModal) return;
    linuxModal.classList.remove("open");
    linuxModal.setAttribute("aria-hidden", "true");
  };

  btnLinuxCascade?.addEventListener("click", openLinuxModal);
  linuxModalClose?.addEventListener("click", closeLinuxModal);
  linuxModal?.addEventListener("click", e => {
    if (e.target === linuxModal) closeLinuxModal();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && linuxModal?.classList.contains("open")) closeLinuxModal();
  });

  const linuxModalCopyBtn = document.getElementById("linuxModalCopyBtn");
  linuxModalCopyBtn?.addEventListener("click", async () => {
    const cmd = linuxModalCopyBtn.getAttribute("data-copy") || "";
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      linuxModalCopyBtn.classList.add("copied");
      setTimeout(() => linuxModalCopyBtn.classList.remove("copied"), 1500);
    } catch {}
  });
})();
