import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const clientsOutRoot = path.join(rootDir, "release-out", "clients-dist");

const VENCORD_BASE_URL = "https://github.com/Vendicated/Vencord/releases/latest/download";
const VENCORD_FILES = ["patcher.js", "preload.js", "renderer.js", "renderer.css"];
const EQUICORD_ASAR_URL = "https://github.com/Equicord/Equicord/releases/latest/download/desktop.asar";

function downloadBuffer(url, redirectsLeft = 8) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": "CinemaCord-Builder/1.0" } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                if (redirectsLeft <= 0) {
                    reject(new Error(`Demasiadas redirecciones descargando ${url}`));
                    return;
                }
                const nextUrl = new URL(res.headers.location, url).toString();
                res.resume();
                resolve(downloadBuffer(nextUrl, redirectsLeft - 1));
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`HTTP ${res.statusCode} descargando ${url}`));
                return;
            }
            const chunks = [];
            res.on("data", c => chunks.push(c));
            res.on("end", () => resolve(Buffer.concat(chunks)));
            res.on("error", reject);
        });
        req.on("error", reject);
    });
}

function validateAsar(buf, label) {
    if (buf.length < 65536) {
        throw new Error(`ASAR inválido para ${label} (${buf.length} bytes)`);
    }
    const jsonSize = buf.readUInt32LE(12);
    const hdr = JSON.parse(buf.subarray(16, 16 + jsonSize).toString("utf8"));
    if (!hdr?.files?.["patcher.js"] || !hdr?.files?.["preload.js"] || !hdr?.files?.["renderer.js"]) {
        throw new Error(`El ASAR de ${label} no contiene patcher.js/preload.js/renderer.js`);
    }
}

function validateVencordDir(dir) {
    for (const file of VENCORD_FILES) {
        const full = path.join(dir, file);
        if (!fs.existsSync(full) || fs.statSync(full).size < 1024) {
            return false;
        }
    }
    const patcher = fs.readFileSync(path.join(dir, "patcher.js"), "utf8");
    if (patcher.includes("migrateLegacyToAsar")) {
        return false;
    }
    return fs.existsSync(path.join(dir, "package.json"));
}

async function fetchVencordDist(force) {
    const vencordDir = path.join(clientsOutRoot, "vencord-dist");
    if (!force && validateVencordDir(vencordDir)) {
        console.log(`[CinemaCord] Vencord actual ya en caché: ${vencordDir}`);
        return;
    }

    fs.rmSync(vencordDir, { recursive: true, force: true });
    fs.mkdirSync(vencordDir, { recursive: true });
    console.log("[CinemaCord] Descargando Vencord actual (patcher.js, preload.js, renderer.js, renderer.css)...");
    const results = await Promise.all(
        VENCORD_FILES.map(async file => ({
            file,
            buf: await downloadBuffer(`${VENCORD_BASE_URL}/${file}`)
        }))
    );

    let total = 0;
    for (const { file, buf } of results) {
        if (buf.length < 1024) {
            throw new Error(`Archivo inválido para Vencord: ${file} (${buf.length} bytes)`);
        }
        fs.writeFileSync(path.join(vencordDir, file), buf);
        total += buf.length;
    }
    fs.writeFileSync(path.join(vencordDir, "package.json"), "{}", "utf8");
    console.log(`[CinemaCord] Vencord guardado (${(total / 1024).toFixed(1)} KB): ${vencordDir}`);
}

async function fetchEquicordAsar(force) {
    const destPath = path.join(clientsOutRoot, "equicord.asar");
    if (!force && fs.existsSync(destPath)) {
        try {
            validateAsar(fs.readFileSync(destPath), "Equicord");
            console.log(`[CinemaCord] Equicord ya en caché: ${destPath}`);
            return;
        } catch {}
    }

    console.log("[CinemaCord] Descargando Equicord oficial (desktop.asar)...");
    const buf = await downloadBuffer(EQUICORD_ASAR_URL);
    validateAsar(buf, "Equicord");
    fs.writeFileSync(destPath, buf);
    console.log(`[CinemaCord] Equicord guardado (${(buf.length / 1048576).toFixed(2)} MB): ${destPath}`);
}

async function main() {
    const force = process.argv.includes("--force");
    fs.mkdirSync(clientsOutRoot, { recursive: true });

    // Remove stale frozen desktop.asar cache from older releases (Vendicated stopped updating it in 2024-07-18)
    fs.rmSync(path.join(clientsOutRoot, "vencord.asar"), { force: true });
    fs.rmSync(path.join(clientsOutRoot, "equicord-dist"), { recursive: true, force: true });

    await fetchVencordDist(force);
    await fetchEquicordAsar(force);
}

main().catch(err => {
    console.error("[CinemaCord] Error descargando clientes:", err);
    process.exit(1);
});
