const SW_VERSION = "2";
const APP_BASE_RE = /^(.*?\/p2p\/app)(?:\/|$)/i;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

let ownerClientId = null;
const pendingHttp = new Map();

function clearPendingHttp(reqSeq) {
  const entry = pendingHttp.get(reqSeq);
  if (entry && entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  pendingHttp.delete(reqSeq);
}

function sanitizeResponseHeaders(rawHeaders, appPrefix, isHtmlRewrite) {
  const headers = new Headers();
  if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      const lower = k.toLowerCase();
      if (
        lower === "x-frame-options" ||
        lower === "content-encoding" ||
        lower === "transfer-encoding" ||
        lower === "connection" ||
        lower === "keep-alive"
      ) {
        continue;
      }
      if (isHtmlRewrite && lower === "content-length") {
        continue;
      }
      if (lower === "content-security-policy") {
        const cleaned = String(v)
          .replace(/frame-ancestors\s+[^;]*(?:;|$)/gi, "")
          .replace(/;;+/g, ";")
          .replace(/^\s*;|;\s*$/g, "")
          .trim();
        if (cleaned) headers.set("Content-Security-Policy", cleaned);
        continue;
      }
      if (lower === "location") {
        const loc = String(v);
        if (loc.startsWith("/") && !loc.startsWith(appPrefix + "/")) {
          headers.set("Location", appPrefix + loc);
        } else {
          headers.set("Location", loc);
        }
        continue;
      }
      headers.set(k, String(v));
    }
  }
  return headers;
}

function buildApiPatchScript(appPrefix) {
  const safePrefix = JSON.stringify(appPrefix);
  return `<script>(function(){var P=${safePrefix};var RE=/^\\/(?:api\\/room|hls|media|subs|assets|cinema)\\//;function rw(u){if(typeof u!=="string")return u;if(RE.test(u))return P+u;var o=location.origin;if(u.indexOf(o+"/")===0){var r=u.slice(o.length);if(RE.test(r))return o+P+r;}return u;}var _f=window.fetch;if(typeof _f==="function"){window.fetch=function(input,init){if(typeof input==="string")return _f.call(this,rw(input),init);if(input&&typeof Request==="function"&&input instanceof Request){var nu=rw(input.url);if(nu!==input.url)return _f.call(this,new Request(nu,input),init);}return _f.call(this,input,init);};}var _ES=window.EventSource;if(typeof _ES==="function"){window.EventSource=function(url,cfg){return cfg===undefined?new _ES(rw(String(url))):new _ES(rw(String(url)),cfg);};window.EventSource.prototype=_ES.prototype;window.EventSource.CONNECTING=_ES.CONNECTING;window.EventSource.OPEN=_ES.OPEN;window.EventSource.CLOSED=_ES.CLOSED;}var _xo=window.XMLHttpRequest&&window.XMLHttpRequest.prototype.open;if(typeof _xo==="function"){window.XMLHttpRequest.prototype.open=function(method,url){var args=Array.prototype.slice.call(arguments);if(args.length>=2)args[1]=rw(String(url));return _xo.apply(this,args);};}})();</script>`;
}

function rewriteHtmlPaths(html, appPrefix) {
  const esc = appPrefix.replace(/\$/g, "$$$$");
  let out = html
    .replace(/\b(src|href|action)="\/(assets|cinema|hls|media|subs|api\/room)\//gi, `$1="${esc}/$2/`)
    .replace(/\b(src|href|action)='\/(assets|cinema|hls|media|subs|api\/room)\//gi, `$1='${esc}/$2/`);
  const patch = buildApiPatchScript(appPrefix);
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, m => `${m}\n${patch}`);
  } else {
    out = patch + out;
  }
  return out;
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

async function findOwnerClientOnce(fallbackClientId) {
  if (ownerClientId) {
    const owned = await self.clients.get(ownerClientId);
    if (owned && !owned.url.includes("/p2p/app/")) return owned;
    ownerClientId = null;
  }
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of list) {
    if (c.url && c.url.includes("/p2p/") && !c.url.includes("/p2p/app/")) {
      ownerClientId = c.id;
      return c;
    }
  }
  if (fallbackClientId) {
    const fb = await self.clients.get(fallbackClientId);
    if (fb && !fb.url.includes("/p2p/app/")) return fb;
  }
  return null;
}

async function getOwnerClient(fallbackClientId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const found = await findOwnerClientOnce(fallbackClientId);
    if (found) return found;
    if (attempt < 3) {
      await new Promise(r => setTimeout(r, 150));
    }
  }
  return null;
}

self.addEventListener("message", event => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === "SW_OWNER_READY") {
    if (event.source && event.source.id) {
      ownerClientId = event.source.id;
    }
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true });
    }
    return;
  }

  if (data.type === "SW_CLEANUP") {
    for (const [reqSeq, entry] of pendingHttp.entries()) {
      entry.closed = true;
      if (entry.timer) clearTimeout(entry.timer);
      try {
        if (!entry.resolved) entry.resolve(new Response("Cerrado", { status: 499 }));
        else if (entry.controller) entry.controller.close();
      } catch {}
      pendingHttp.delete(reqSeq);
    }
    return;
  }

  if (data.type === "HTTP_RES_HEAD") {
    const entry = pendingHttp.get(data.reqSeq);
    if (!entry) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.status = Number(data.status) || 200;
    entry.rawHeaders = data.headers || {};
    const ctype = String(entry.rawHeaders["content-type"] || entry.rawHeaders["Content-Type"] || "").toLowerCase();
    entry.bufferHtml = ctype.includes("text/html") && !entry.isHead && entry.status >= 200 && entry.status < 300;
    if (entry.isHead || entry.status === 204 || entry.status === 304) {
      entry.closed = true;
      const headers = sanitizeResponseHeaders(entry.rawHeaders, entry.appPrefix, false);
      clearPendingHttp(data.reqSeq);
      entry.resolve(new Response(null, { status: entry.status, headers }));
      return;
    }
    if (!entry.bufferHtml) {
      const headers = sanitizeResponseHeaders(entry.rawHeaders, entry.appPrefix, false);
      entry.resolve(new Response(entry.stream, { status: entry.status, headers }));
    }
    return;
  }

  if (data.type === "HTTP_RES_CHUNK") {
    const entry = pendingHttp.get(data.reqSeq);
    if (!entry || entry.closed) return;
    try {
      const bytes = data.chunk instanceof Uint8Array ? data.chunk : new Uint8Array(data.chunk);
      if (entry.bufferHtml) {
        entry.htmlChunks.push(bytes);
      } else if (entry.controller) {
        entry.controller.enqueue(bytes);
      }
    } catch {
      entry.closed = true;
      clearPendingHttp(data.reqSeq);
    }
    return;
  }

  if (data.type === "HTTP_RES_END") {
    const entry = pendingHttp.get(data.reqSeq);
    if (!entry) return;
    entry.closed = true;
    if (entry.bufferHtml) {
      const merged = concatUint8Arrays(entry.htmlChunks);
      entry.htmlChunks = [];
      const text = new TextDecoder("utf-8").decode(merged);
      const rewritten = rewriteHtmlPaths(text, entry.appPrefix);
      const headers = sanitizeResponseHeaders(entry.rawHeaders, entry.appPrefix, true);
      clearPendingHttp(data.reqSeq);
      entry.resolve(new Response(rewritten, { status: entry.status, headers }));
      return;
    }
    try { if (entry.controller) entry.controller.close(); } catch {}
    clearPendingHttp(data.reqSeq);
    return;
  }

  if (data.type === "HTTP_RES_ERR") {
    const entry = pendingHttp.get(data.reqSeq);
    if (!entry) return;
    entry.closed = true;
    try {
      if (!entry.resolved) {
        entry.resolve(new Response(data.message || "Error WebRTC", { status: Number(data.status) || 502 }));
      } else if (entry.controller) {
        entry.controller.error(new Error(data.message || "Error WebRTC"));
      }
    } catch {}
    clearPendingHttp(data.reqSeq);
  }
});

let nextHttpSeq = 1;

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const appMatch = APP_BASE_RE.exec(url.pathname);
  if (!appMatch) return;

  const appPrefix = appMatch[1];
  const upstreamPath = (url.pathname.slice(appPrefix.length) || "/") + url.search;
  const method = event.request.method.toUpperCase();
  const isHead = method === "HEAD";
  const reqSeq = nextHttpSeq++;

  const fwdHeaders = {};
  for (const name of ["range", "content-type", "accept", "if-range", "if-none-match", "if-modified-since", "last-event-id"]) {
    const val = event.request.headers.get(name);
    if (val) fwdHeaders[name] = val;
  }

  event.respondWith(
    (async () => {
      const client = await getOwnerClient(event.clientId);
      if (!client) {
        return new Response("Sesión WebRTC no activa. Vuelve a abrir el enlace.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }

      let bodyBuffer = null;
      if (method === "POST") {
        try {
          bodyBuffer = await event.request.arrayBuffer();
        } catch {
          bodyBuffer = null;
        }
      }

      return new Promise(resolve => {
        let controllerRef = null;
        let resolved = false;
        const stream = isHead ? null : new ReadableStream({
          start(controller) {
            controllerRef = controller;
          },
          cancel() {
            const entry = pendingHttp.get(reqSeq);
            if (entry) entry.closed = true;
            clearPendingHttp(reqSeq);
            client.postMessage({ type: "SW_HTTP_ABORT", reqSeq });
          }
        });

        const timer = setTimeout(() => {
          const entry = pendingHttp.get(reqSeq);
          if (entry && !entry.resolved) {
            entry.closed = true;
            clearPendingHttp(reqSeq);
            client.postMessage({ type: "SW_HTTP_ABORT", reqSeq });
            entry.resolve(new Response("Timeout esperando respuesta del host WebRTC.", { status: 504 }));
          }
        }, 30000);

        pendingHttp.set(reqSeq, {
          stream,
          controller: controllerRef,
          appPrefix,
          isHead,
          timer,
          status: 200,
          rawHeaders: {},
          bufferHtml: false,
          htmlChunks: [],
          closed: false,
          get resolved() { return resolved; },
          resolve(resp) {
            if (resolved) return;
            resolved = true;
            resolve(resp);
          }
        });

        const msg = {
          type: "SW_HTTP_REQ",
          reqSeq,
          method,
          path: upstreamPath,
          headers: fwdHeaders,
          body: bodyBuffer
        };
        if (bodyBuffer && bodyBuffer.byteLength > 0) {
          client.postMessage(msg, [bodyBuffer]);
        } else {
          client.postMessage(msg);
        }
      });
    })()
  );
});
