import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as https from "node:https";
import * as os from "node:os";
import * as path from "node:path";

export function getDataDir(): string {
    let base: string;
    if (process.platform === "win32") {
        base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    } else if (process.platform === "darwin") {
        base = path.join(os.homedir(), "Library", "Application Support");
    } else {
        base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    }
    const dir = path.join(base, "CinemaCord");
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

export function generateToken(bytes = 12): string {
    return crypto.randomBytes(bytes).toString("base64url");
}

export function generateRoomCode(): string {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const buf = crypto.randomBytes(6);
    let out = "";
    for (let i = 0; i < 6; i++) {
        out += alphabet[buf[i] % alphabet.length];
    }
    return out;
}

export function escapeHtml(str: string): string {
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let idx = 0;
    let value = bytes;
    while (value >= 1024 && idx < units.length - 1) {
        value /= 1024;
        idx++;
    }
    return `${value.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function downloadWithRedirects(url: string, destPath: string, maxRedirects = 8): Promise<void> {
    return new Promise((resolve, reject) => {
        if (maxRedirects < 0) {
            reject(new Error("Too many redirects while downloading file"));
            return;
        }
        const req = https.get(url, {
            headers: { "User-Agent": "CinemaCord/0.1" }
        }, res => {
            const status = res.statusCode ?? 0;
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.resume();
                const nextUrl = new URL(res.headers.location, url).toString();
                downloadWithRedirects(nextUrl, destPath, maxRedirects - 1).then(resolve, reject);
                return;
            }
            if (status < 200 || status >= 300) {
                res.resume();
                reject(new Error(`HTTP ${status} downloading ${url}`));
                return;
            }
            const tmpPath = `${destPath}.tmp`;
            const out = fs.createWriteStream(tmpPath);
            res.pipe(out);
            out.on("finish", () => {
                out.close(() => {
                    try {
                        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
                        fs.renameSync(tmpPath, destPath);
                        resolve();
                    } catch (err) {
                        reject(err);
                    }
                });
            });
            out.on("error", err => {
                out.destroy();
                try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
                reject(err);
            });
        });
        req.on("error", reject);
    });
}

export const LANG_NAMES: Record<string, string> = {
    es: "Español", spa: "Español", esp: "Español", spn: "Español", cas: "Español",
    "es-419": "Español (Latino)", lat: "Español (Latino)", spl: "Español (Latino)",
    en: "Inglés", eng: "Inglés",
    fr: "Francés", fre: "Francés", fra: "Francés",
    ja: "Japonés", jpn: "Japonés", jap: "Japonés",
    de: "Alemán", ger: "Alemán", deu: "Alemán",
    it: "Italiano", ita: "Italiano",
    pt: "Portugués", por: "Portugués", pob: "Portugués (BR)",
    ru: "Ruso", rus: "Ruso",
    ko: "Coreano", kor: "Coreano",
    zh: "Chino", chi: "Chino", zho: "Chino", zht: "Chino (Tradicional)",
    ca: "Catalán", cat: "Catalán",
    pl: "Polaco", pol: "Polaco",
    nl: "Neerlandés", dut: "Neerlandés", nld: "Neerlandés",
    ar: "Árabe", ara: "Árabe",
    tr: "Turco", tur: "Turco",
    und: "Original"
};

export function resolveLanguageName(code?: string, title?: string): string {
    const raw = (code || "").trim().toLowerCase();
    if (title) {
        if (/latino|latam|es-419/i.test(title)) return "Español (Latino)";
        if (/castellano|espa[ñn]ol|spanish/i.test(title)) return "Español";
        if (/ingl[eé]s|english/i.test(title)) return "Inglés";
        if (/japon[eé]s|japanese/i.test(title)) return "Japonés";
        if (/franc[eé]s|french/i.test(title)) return "Francés";
    }
    return LANG_NAMES[raw] || (raw ? raw.toUpperCase() : "Desconocido");
}

export function srtToVtt(srt: string): string {
    const cleaned = srt
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    if (cleaned.trimStart().startsWith("WEBVTT")) {
        return cleaned;
    }
    return `WEBVTT\n\n${cleaned.trim()}\n`;
}
