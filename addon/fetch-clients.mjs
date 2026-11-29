import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const clientsOutRoot = path.join(rootDir, "release-out", "clients-dist");

const CLIENTS = [
    {
        name: "vencord-dist",
        label: "Vencord",
        url: "https://github.com/Vendicated/Vencord/releases/latest/download/desktop.asar"
    },
    {
        name: "equicord-dist",
        label: "Equicord",
        url: "https://github.com/Equicord/Equicord/releases/latest/download/desktop.asar"
    }
];

const KEEP_FILES = new Set([
    "package.json",
    "patcher.js",
    "patcher.js.LEGAL.txt",
    "preload.js",
    "renderer.js",
    "renderer.js.LEGAL.txt",
    "renderer.css"
]);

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

function unpackAsar(asarBuf, destDir) {
    if (asarBuf.length < 16) throw new Error("Archivo ASAR inválido (muy pequeño)");
    const headerTotalSize = asarBuf.readUInt32LE(4);
    const jsonSize = asarBuf.readUInt32LE(12);
    const header = JSON.parse(asarBuf.subarray(16, 16 + jsonSize).toString("utf8"));
    const dataBaseOffset = 8 + headerTotalSize;

    fs.mkdirSync(destDir, { recursive: true });

    const walk = (nodeFiles, relDir) => {
        for (const [entryName, entry] of Object.entries(nodeFiles || {})) {
            if (entry.files) {
                walk(entry.files, relDir ? path.join(relDir, entryName) : entryName);
                continue;
            }
            const relFile = relDir ? path.join(relDir, entryName) : entryName;
            if (!KEEP_FILES.has(relFile.replace(/\\/g, "/"))) continue;
            if (entry.unpacked) continue;

            const offset = Number(entry.offset);
            const size = Number(entry.size);
            const outPath = path.join(destDir, relFile);
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(outPath, asarBuf.subarray(dataBaseOffset + offset, dataBaseOffset + offset + size));
        }
    };

    walk(header.files, "");

    for (const reqFile of ["package.json", "patcher.js", "preload.js", "renderer.js", "renderer.css"]) {
        if (!fs.existsSync(path.join(destDir, reqFile))) {
            throw new Error(`Falta archivo esperado tras extraer ASAR: ${reqFile}`);
        }
    }
}

async function main() {
    const force = process.argv.includes("--force");
    fs.mkdirSync(clientsOutRoot, { recursive: true });

    for (const client of CLIENTS) {
        const destDir = path.join(clientsOutRoot, client.name);
        const alreadyReady = ["patcher.js", "preload.js", "renderer.js", "renderer.css", "package.json"]
            .every(f => fs.existsSync(path.join(destDir, f)));

        if (alreadyReady && !force) {
            console.log(`[CinemaCord] ${client.label} ya en caché: ${destDir}`);
            continue;
        }

        console.log(`[CinemaCord] Descargando ${client.label} oficial desde GitHub...`);
        const buf = await downloadBuffer(client.url);
        fs.rmSync(destDir, { recursive: true, force: true });
        unpackAsar(buf, destDir);
        console.log(`[CinemaCord] ${client.label} extraído correctamente en ${destDir}`);
    }
}

main().catch(err => {
    console.error("[CinemaCord] Error descargando clientes:", err);
    process.exit(1);
});
