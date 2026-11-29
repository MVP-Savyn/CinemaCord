/**
 * Dev standalone runner for CinemaCord.
 * Usage:
 *   npm run dev:server -- "C:\path\to\movie.mkv"
 *   npm run dev:server -- "http://127.0.0.1:11470/<infoHash>/0"
 */
import { ensureCinemaHttpServer, roomManager, shutdownCinemaServer } from "../plugin/nativeServer.ts";

const sourceArg = process.argv[2];

async function main() {
    const { port } = await ensureCinemaHttpServer(4173);
    const room = roomManager.createOrGetActiveRoom("Host");

    console.log(`\n🎬 CinemaCord Dev Server listo en http://127.0.0.1:${port}`);
    console.log(`   Host URL : http://127.0.0.1:${port}/cinema/${room.token}?host=${room.hostSecret}`);
    console.log(`   Guest URL: http://127.0.0.1:${port}/cinema/${room.token}\n`);

    if (sourceArg) {
        console.log(`⏳ Iniciando pipeline HLS/fMP4 compartido para: ${sourceArg}`);
        const snap = await roomManager.startDirectSource(room, sourceArg.split(/[\\/]/).pop() || "CinemaCord Test", sourceArg);
        console.log(`✅ Pipeline listo! Modo=${snap.hls?.mode}, Encoder=${snap.hls?.encoder}, AudioTracks=${snap.hls?.audioTracks.length}, SubTracks=${snap.hls?.subtitleTracks.length}`);
    } else {
        console.log("ℹ️  Pasa una ruta de vídeo local o URL de Stremio como argumento para iniciar el stream HLS.");
    }
}

process.on("SIGINT", () => {
    shutdownCinemaServer();
    process.exit(0);
});

main().catch(err => {
    console.error("Error iniciando dev server:", err);
    process.exit(1);
});
