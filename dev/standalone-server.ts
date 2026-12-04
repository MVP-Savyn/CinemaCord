/**
 * Dev standalone runner for CinemaCord v0.3.0 (Rust sidecar).
 * Usage:
 *   npm run dev:server -- "C:\path\to\movie.mkv"
 */
import { spawn } from "node:child_process";
import * as path from "node:path";
import * as fs from "node:fs";

const sourceArg = process.argv[2];
const exe = process.platform === "win32" ? "cinemacord-daemon.exe" : "cinemacord-daemon";
const candidates = [
    path.resolve("release-out", "addon-dist", "bin", exe),
    path.resolve("daemon", "target", "release", exe),
    path.resolve("daemon", "target", "debug", exe)
];
const bin = candidates.find(p => fs.existsSync(p));
if (!bin) {
    console.error("cinemacord-daemon no compilado aún. Ejecuta primero: npm run build:daemon");
    process.exit(1);
}

const args = ["--port", "4173", "--control-port", "4174"];
if (sourceArg) args.push("--dev-media", sourceArg);

const child = spawn(bin, args, { stdio: "inherit" });
process.on("SIGINT", () => {
    try { child.kill("SIGTERM"); } catch {}
    process.exit(0);
});
child.on("exit", code => process.exit(code ?? 0));
