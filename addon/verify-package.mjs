import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ID_RE = /^[A-Za-z0-9._-]+$/;
const EMOJI_RE = /\p{Extended_Pictographic}/u;
const FORBIDDEN_ZIP_TOKENS_RE = /(?:^|[-_.])(installer|bundle|standalone)(?:[-_.]|$)/i;
const FORBIDDEN_INNER_EXT_RE = /\.(exe|msi|pkg|dmg|deb|rpm|AppImage|tar\.gz|tgz)$/i;

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function parseArgValue(flag) {
    const idx = process.argv.indexOf(flag);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    const prefix = `${flag}=`;
    const match = process.argv.find(a => a.startsWith(prefix));
    return match ? match.slice(prefix.length) : null;
}

function fail(errors, msg) {
    errors.push(msg);
}

function isSafeRelativePath(p) {
    if (typeof p !== "string" || !p.trim()) return false;
    if (p.includes("\\")) return false;
    if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return false;
    if (/[\x00-\x1f]/.test(p)) return false;
    const segments = p.split("/");
    return segments.every(seg => seg !== ".." && seg !== ".");
}

function parseZip32(buf, errors) {
    if (buf.length < 22) {
        fail(errors, "Archive is smaller than minimum ZIP32 EOCD size.");
        return [];
    }

    const maxComment = Math.min(0xffff, buf.length - 22);
    let eocdOffset = -1;
    for (let i = buf.length - 22; i >= buf.length - 22 - maxComment; i--) {
        if (buf.readUInt32LE(i) === EOCD_SIG) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) {
        fail(errors, "Missing ZIP32 End of Central Directory signature.");
        return [];
    }

    const diskNum = buf.readUInt16LE(eocdOffset + 4);
    const cdDisk = buf.readUInt16LE(eocdOffset + 6);
    const totalEntriesDisk = buf.readUInt16LE(eocdOffset + 8);
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);

    if (diskNum !== 0 || cdDisk !== 0 || totalEntriesDisk !== totalEntries) {
        fail(errors, "Multi-disk ZIP archives are not allowed.");
    }
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        fail(errors, "ZIP64 archives are not allowed; use standard ZIP32.");
        return [];
    }
    if (cdOffset + cdSize > eocdOffset) {
        fail(errors, "ZIP32 central directory bounds exceed file size.");
        return [];
    }

    const entries = [];
    const seenLower = new Set();
    let pos = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
        if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CEN_SIG) {
            fail(errors, `Invalid central directory entry header at index ${i}.`);
            break;
        }

        const versionMadeBy = buf.readUInt16LE(pos + 4);
        const flags = buf.readUInt16LE(pos + 8);
        const method = buf.readUInt16LE(pos + 10);
        const expectedCrc = buf.readUInt32LE(pos + 16);
        const compSize = buf.readUInt32LE(pos + 20);
        const uncompSize = buf.readUInt32LE(pos + 24);
        const nameLen = buf.readUInt16LE(pos + 28);
        const extraLen = buf.readUInt16LE(pos + 30);
        const commentLen = buf.readUInt16LE(pos + 32);
        const extAttrs = buf.readUInt32LE(pos + 38);
        const localOffset = buf.readUInt32LE(pos + 42);

        const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
        pos += 46 + nameLen + extraLen + commentLen;

        if ((flags & 1) !== 0) {
            fail(errors, `Encrypted entry is not allowed: ${rawName}`);
        }
        if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
            fail(errors, `ZIP64 entry is not allowed: ${rawName}`);
            continue;
        }

        const creatorOs = (versionMadeBy >>> 8) & 0xff;
        const unixMode = (extAttrs >>> 16) & 0xffff;
        if (creatorOs === 3 && (unixMode & 0o170000) === 0o120000) {
            fail(errors, `Symlink entry is not allowed: ${rawName}`);
        }

        const normalizedName = rawName.replace(/\/+$/, "");
        const isDir = rawName.endsWith("/");

        if (!rawName || rawName.includes("\\") || rawName.startsWith("/") || /^[A-Za-z]:/.test(rawName) || /[\x00-\x1f]/.test(rawName)) {
            fail(errors, `Unsafe path in ZIP: ${JSON.stringify(rawName)}`);
            continue;
        }
        if (normalizedName.split("/").some(seg => seg === ".." || seg === ".")) {
            fail(errors, `Path traversal segment in ZIP: ${rawName}`);
            continue;
        }

        const lowerKey = normalizedName.toLowerCase();
        if (seenLower.has(lowerKey)) {
            fail(errors, `Duplicate entry (case-insensitive) in ZIP: ${rawName}`);
        } else {
            seenLower.add(lowerKey);
        }

        if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOC_SIG) {
            fail(errors, `Invalid local file header for entry: ${rawName}`);
            continue;
        }
        const locNameLen = buf.readUInt16LE(localOffset + 26);
        const locExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + locNameLen + locExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > buf.length) {
            fail(errors, `Truncated entry payload for: ${rawName}`);
            continue;
        }

        let data = null;
        if (!isDir) {
            const compBuf = buf.subarray(dataStart, dataEnd);
            try {
                if (method === 0) {
                    data = compBuf;
                } else if (method === 8) {
                    data = zlib.inflateRawSync(compBuf);
                } else {
                    fail(errors, `Unsupported compression method ${method} for entry: ${rawName}`);
                }
            } catch (err) {
                fail(errors, `Failed to decompress entry ${rawName}: ${err.message}`);
            }

            if (data) {
                if (data.length !== uncompSize) {
                    fail(errors, `Size mismatch for entry ${rawName}: got ${data.length}, expected ${uncompSize}`);
                }
                const actualCrc = crc32(data);
                if (actualCrc !== expectedCrc) {
                    fail(errors, `CRC-32 mismatch for entry ${rawName}: got ${actualCrc.toString(16)}, expected ${expectedCrc.toString(16)}`);
                }
            }
        }

        entries.push({
            name: normalizedName,
            rawName,
            isDir,
            creatorOs,
            unixMode,
            data
        });
    }

    return entries;
}

function main() {
    const zipPath = process.argv[2];
    if (!zipPath || zipPath.startsWith("--")) {
        console.error("Usage: node addon/verify-package.mjs <path-to-zip> [--platform <win-x64|linux-x64|macos-universal>] [--version <x.y.z>]");
        process.exit(1);
    }

    const expectPlatform = parseArgValue("--platform");
    const expectVersion = parseArgValue("--version")?.replace(/^v/i, "") || null;
    const errors = [];

    if (!fs.existsSync(zipPath)) {
        console.error(`ERROR: Zip file not found: ${zipPath}`);
        process.exit(1);
    }

    const baseName = path.basename(zipPath);
    if (!baseName.toLowerCase().endsWith(".zip")) {
        fail(errors, `Release asset must be a .zip file, got: ${baseName}`);
    }
    if (FORBIDDEN_ZIP_TOKENS_RE.test(baseName)) {
        fail(errors, `Release zip name contains forbidden token (installer/bundle/standalone): ${baseName}`);
    }
    if (expectPlatform && baseName !== `CinemaCord-${expectPlatform}.zip`) {
        fail(errors, `Unexpected zip filename for platform ${expectPlatform}: expected CinemaCord-${expectPlatform}.zip, got ${baseName}`);
    }

    const buf = fs.readFileSync(zipPath);
    const entries = parseZip32(buf, errors);
    const files = new Map();
    const dirs = new Set();

    for (const e of entries) {
        if (e.isDir) {
            dirs.add(e.name);
        } else {
            files.set(e.name, e);
            const parts = e.name.split("/");
            for (let i = 1; i < parts.length; i++) {
                dirs.add(parts.slice(0, i).join("/"));
            }

            if (path.posix.basename(e.name).toLowerCase() === "sha256sums.txt") {
                fail(errors, `Forbidden hash file inside zip: ${e.name}`);
            }
            const isInsideBin = e.name.startsWith("bin/");
            if (FORBIDDEN_INNER_EXT_RE.test(e.name) && !(isInsideBin && e.name.toLowerCase().endsWith(".exe"))) {
                fail(errors, `Forbidden binary/archive file inside zip: ${e.name}`);
            }
        }
    }

    const manifestEntry = files.get("manifest.json");
    if (!manifestEntry || !manifestEntry.data) {
        fail(errors, "manifest.json is missing at the root of the zip.");
    } else {
        let manifestText = "";
        let manifest = null;
        try {
            manifestText = manifestEntry.data.toString("utf8");
            if (EMOJI_RE.test(manifestText)) {
                fail(errors, "manifest.json must not contain emojis.");
            }
            manifest = JSON.parse(manifestText);
        } catch (err) {
            fail(errors, `manifest.json is invalid JSON: ${err.message}`);
        }

        if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
            if (manifest.id !== "CinemaCord" || !ID_RE.test(manifest.id) || manifest.id.includes("..")) {
                fail(errors, `Invalid manifest.id: ${JSON.stringify(manifest.id)}`);
            }
            if (manifest.name !== "CinemaCord") {
                fail(errors, `Invalid manifest.name: ${JSON.stringify(manifest.name)}`);
            }
            if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
                fail(errors, `Invalid manifest.version (must be semver without 'v' prefix): ${JSON.stringify(manifest.version)}`);
            } else if (expectVersion && manifest.version !== expectVersion) {
                fail(errors, `manifest.version mismatch: got ${manifest.version}, expected ${expectVersion}`);
            }
            if (typeof manifest.description !== "string" || !manifest.description.trim()) {
                fail(errors, "manifest.description must be a non-empty string.");
            }
            if (manifest.repo !== "MVP-Savyn/CinemaCord") {
                fail(errors, `Invalid manifest.repo: ${JSON.stringify(manifest.repo)}`);
            }
            if (manifest.ipcPrefix !== "CinemaCord") {
                fail(errors, `Invalid manifest.ipcPrefix: ${JSON.stringify(manifest.ipcPrefix)}`);
            }
            if (manifest.folderName !== "src/userplugins/cinemaCord") {
                fail(errors, `Invalid manifest.folderName: ${JSON.stringify(manifest.folderName)}`);
            }

            if (!manifest.entrypoints || typeof manifest.entrypoints !== "object" || Array.isArray(manifest.entrypoints)) {
                fail(errors, "manifest.entrypoints must be an object.");
            } else {
                for (const key of ["native", "renderer", "css", "preload"]) {
                    if (!(key in manifest.entrypoints)) {
                        fail(errors, `manifest.entrypoints.${key} must be explicitly declared (string or null).`);
                        continue;
                    }
                    const val = manifest.entrypoints[key];
                    if (val === null) continue;
                    if (!isSafeRelativePath(val)) {
                        fail(errors, `manifest.entrypoints.${key} is not a safe relative path: ${JSON.stringify(val)}`);
                        continue;
                    }
                    if (!files.has(val)) {
                        fail(errors, `Declared entrypoint entrypoints.${key} (${val}) does not exist inside the zip.`);
                    }
                }
            }

            if (manifest.bin !== null && manifest.bin !== undefined) {
                if (!isSafeRelativePath(manifest.bin)) {
                    fail(errors, `Invalid manifest.bin path: ${JSON.stringify(manifest.bin)}`);
                } else if (!dirs.has(manifest.bin)) {
                    fail(errors, `Declared manifest.bin directory (${manifest.bin}) does not exist in zip.`);
                }
            }

            if (manifest.sidecarBinary !== null && manifest.sidecarBinary !== undefined) {
                if (!isSafeRelativePath(manifest.sidecarBinary)) {
                    fail(errors, `Invalid manifest.sidecarBinary path: ${JSON.stringify(manifest.sidecarBinary)}`);
                } else if (!files.has(manifest.sidecarBinary)) {
                    fail(errors, `Declared manifest.sidecarBinary (${manifest.sidecarBinary}) does not exist in zip.`);
                }
            }

            if (!Array.isArray(manifest.platforms) || manifest.platforms.length === 0) {
                fail(errors, "manifest.platforms must be a non-empty array.");
            }

            if (!manifest.csp || typeof manifest.csp !== "object" || Array.isArray(manifest.csp)) {
                fail(errors, "manifest.csp must be an object.");
            }

            if (!Array.isArray(manifest.allowFrameEmbedding)) {
                fail(errors, "manifest.allowFrameEmbedding must be an array.");
            } else {
                for (const host of ["web.stremio.com", "app.strem.io"]) {
                    if (!manifest.allowFrameEmbedding.includes(host)) {
                        fail(errors, `manifest.allowFrameEmbedding must include ${JSON.stringify(host)}.`);
                    }
                }
            }

            if (!manifest.i18n || typeof manifest.i18n !== "object" || Array.isArray(manifest.i18n)) {
                fail(errors, "manifest.i18n must be an object with es, en, pt and fr translations.");
            } else {
                for (const locale of ["es", "en", "pt", "fr"]) {
                    const entry = manifest.i18n[locale];
                    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                        fail(errors, `manifest.i18n.${locale} must be an object.`);
                        continue;
                    }
                    if (typeof entry.short !== "string" || !entry.short.trim()) {
                        fail(errors, `manifest.i18n.${locale}.short must be a non-empty string.`);
                    }
                    if (typeof entry.summary !== "string" || !entry.summary.trim()) {
                        fail(errors, `manifest.i18n.${locale}.summary must be a non-empty string.`);
                    }
                    if (!Array.isArray(entry.advantages) || entry.advantages.length === 0 || !entry.advantages.every(item => typeof item === "string" && item.trim())) {
                        fail(errors, `manifest.i18n.${locale}.advantages must be a non-empty array of non-empty strings.`);
                    }
                    if (entry.disclaimer !== undefined && entry.disclaimer !== null && (typeof entry.disclaimer !== "string" || !entry.disclaimer.trim())) {
                        fail(errors, `manifest.i18n.${locale}.disclaimer must be a non-empty string when provided.`);
                    }
                }
            }

            if (expectPlatform) {
                if (!Array.isArray(manifest.platforms) || manifest.platforms.length !== 1 || manifest.platforms[0] !== expectPlatform) {
                    fail(errors, `manifest.platforms must be [${JSON.stringify(expectPlatform)}], got ${JSON.stringify(manifest.platforms)}`);
                }
                const expectedBin = expectPlatform.startsWith("win-")
                    ? "bin/cinemacord-daemon.exe"
                    : "bin/cinemacord-daemon";
                if (manifest.bin !== "bin") {
                    fail(errors, `Expected manifest.bin to be "bin" for ${expectPlatform}, got ${JSON.stringify(manifest.bin)}`);
                }
                if (manifest.sidecarBinary !== expectedBin) {
                    fail(errors, `Expected manifest.sidecarBinary to be ${JSON.stringify(expectedBin)} for ${expectPlatform}, got ${JSON.stringify(manifest.sidecarBinary)}`);
                }
                const binEntry = files.get(expectedBin);
                if (!binEntry) {
                    fail(errors, `Expected sidecar binary ${expectedBin} is missing from zip.`);
                } else if (!expectPlatform.startsWith("win-") && binEntry.creatorOs === 3 && (binEntry.unixMode & 0o111) === 0) {
                    fail(errors, `Sidecar binary ${expectedBin} must have executable bit set (0755) in zip.`);
                }
            }
        } else if (manifest !== null) {
            fail(errors, "manifest.json root must be a JSON object.");
        }
    }

    if (errors.length > 0) {
        console.error(`FAIL: ${baseName} (${errors.length} issue(s))`);
        for (const err of errors) {
            console.error(`  - ${err}`);
        }
        process.exit(1);
    }

    const parsedManifest = JSON.parse(manifestEntry.data.toString("utf8"));
    console.log(
        `PASS: ${baseName} | id=${parsedManifest.id} | version=${parsedManifest.version} | platforms=${parsedManifest.platforms.join(",")} | entries=${files.size} | size=${(buf.length / (1024 * 1024)).toFixed(2)} MB`
    );
}

main();
