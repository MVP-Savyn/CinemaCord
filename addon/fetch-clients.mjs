import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const clientsOutRoot = path.join(rootDir, "release-out", "clients-dist");

const CLIENTS = [
    {
        file: "vencord.asar",
        label: "Vencord",
        url: "https://github.com/Vendicated/Vencord/releases/latest/download/desktop.asar"
    },
    {
        file: "equicord.asar",
        label: "Equicord",
        url: "https://github.com/Equicord/Equicord/releases/latest/download/desktop.asar"
    }
];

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

async function main() {
    const force = process.argv.includes("--force");
    fs.mkdirSync(clientsOutRoot, { recursive: true });

    // Remove legacy unpacked directories if present from previous builds
    for (const oldDir of ["vencord-dist", "equicord-dist"]) {
        fs.rmSync(path.join(clientsOutRoot, oldDir), { recursive: true, force: true });
    }

    for (const client of CLIENTS) {
        const destPath = path.join(clientsOutRoot, client.file);
        if (fs.existsSync(destPath) && !force) {
            try {
                validateAsar(fs.readFileSync(destPath), client.label);
                console.log(`[CinemaCord] ${client.label} ya en caché: ${destPath}`);
                continue;
            } catch {}
        }

        console.log(`[CinemaCord] Descargando ${client.label} oficial (desktop.asar)...`);
        const buf = await downloadBuffer(client.url);
        validateAsar(buf, client.label);
        fs.writeFileSync(destPath, buf);
        console.log(`[CinemaCord] ${client.label} guardado (${(buf.length / 1048576).toFixed(2)} MB): ${destPath}`);
    }
}

main().catch(err => {
    console.error("[CinemaCord] Error descargando clientes:", err);
    process.exit(1);
});
