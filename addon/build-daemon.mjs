import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outBinDir = path.join(rootDir, "release-out", "addon-dist", "bin");
const exeName = process.platform === "win32" ? "cinemacord-daemon.exe" : "cinemacord-daemon";

function findCargoBinDir() {
    const candidates = [
        path.join(os.homedir(), ".cargo", "bin"),
        path.join(os.homedir(), "scoop", "persist", "rustup-gnu", ".cargo", "bin")
    ];
    for (const dir of candidates) {
        const exe = path.join(dir, process.platform === "win32" ? "cargo.exe" : "cargo");
        if (fs.existsSync(exe)) return dir;
    }
    return null;
}

// 1. Always refresh watch player assets before compiling Rust (embedded via include_bytes!)
const watchRes = spawnSync(process.execPath, [path.join(__dirname, "build-watch.mjs")], {
    cwd: rootDir,
    stdio: "inherit"
});
if (watchRes.status !== 0) process.exit(watchRes.status ?? 1);

// 2. Build Rust release binary
const cargoDir = findCargoBinDir();
const env = { ...process.env };
if (cargoDir) {
    env.PATH = `${cargoDir}${path.delimiter}${env.PATH || ""}`;
}
const cargoCmd = cargoDir
    ? path.join(cargoDir, process.platform === "win32" ? "cargo.exe" : "cargo")
    : "cargo";

const extraArgs = process.argv.slice(2);
const cargoArgs = ["build", "--release", "--manifest-path", path.join(rootDir, "daemon", "Cargo.toml"), ...extraArgs];
const res = spawnSync(cargoCmd, cargoArgs, {
    cwd: rootDir,
    env,
    stdio: "inherit"
});
if (res.status !== 0) process.exit(res.status ?? 1);

// 3. Copy release binary into release-out/addon-dist/bin/
const targetFlagIdx = extraArgs.indexOf("--target");
const targetTriple = targetFlagIdx >= 0 ? extraArgs[targetFlagIdx + 1] : null;
const builtBin = targetTriple
    ? path.join(rootDir, "daemon", "target", targetTriple, "release", exeName)
    : path.join(rootDir, "daemon", "target", "release", exeName);

if (!fs.existsSync(builtBin)) {
    console.error(`Error: expected Rust binary not found at ${builtBin}`);
    process.exit(1);
}

fs.mkdirSync(outBinDir, { recursive: true });
const destBin = path.join(outBinDir, exeName);
fs.copyFileSync(builtBin, destBin);
if (process.platform !== "win32") {
    try { fs.chmodSync(destBin, 0o755); } catch {}
}

const mb = (fs.statSync(destBin).size / (1024 * 1024)).toFixed(2);
console.log(`CINEMACORD DAEMON: ${destBin} (${mb} MB)`);
