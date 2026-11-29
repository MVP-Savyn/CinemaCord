#!/usr/bin/env bash
set -euo pipefail

# CinemaCord — Instalador Universal Linux (todas las distros + Flatpak)
REPO="MVP-Savyn/CinemaCord"
BUNDLE_URL="https://github.com/$REPO/releases/latest/download/CinemaCord-Addon.zip"
XDG_DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
XDG_CFG="${XDG_CONFIG_HOME:-$HOME/.config}"
DATA_DIR="$XDG_DATA/CinemaCord"
BUNDLE_DIR="$DATA_DIR/addon-dist"
TARGET_JSON="$DATA_DIR/addon-target.json"
CHAIN_LOADER="$BUNDLE_DIR/chain-loader.js"
SYSTEM_BUNDLE="/usr/share/cinemacord/addon-dist"

log()  { printf "\033[1;35m[CinemaCord]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[Error]\033[0m %s\n" "$*" >&2; }

run_as_needed() {
    local target_dir="$1"; shift
    if [ -w "$target_dir" ] || { [ ! -e "$target_dir" ] && [ -w "$(dirname "$target_dir")" ]; }; then
        "$@"
    elif command -v sudo >/dev/null 2>&1; then
        sudo "$@"
    else
        err "Permisos insuficientes en $target_dir"
        return 1
    fi
}

find_discord_resources() {
    local candidates=(
        "/usr/share/discord/resources"
        "/usr/share/discord-ptb/resources"
        "/usr/share/discord-canary/resources"
        "/opt/discord/resources"
        "/opt/Discord/resources"
        "/usr/lib64/discord/resources"
        "/usr/lib/discord/resources"
        "$HOME/.local/share/discord/resources"
        "$HOME/.local/share/flatpak/app/com.discordapp.Discord/current/active/files/discord/resources"
        "/var/lib/flatpak/app/com.discordapp.Discord/current/active/files/discord/resources"
    )
    for d in "${candidates[@]}"; do
        if [ -d "$d" ] && { [ -f "$d/app.asar" ] || [ -f "$d/_app.asar" ] || [ -d "$d/app" ]; }; then
            echo "$d"
        fi
    done
}

detect_patcher() {
    local app_index="$1"
    if [ -f "$app_index" ]; then
        local existing
        existing="$(grep -oE 'require\("[^"]+"\)' "$app_index" 2>/dev/null | head -n1 | sed -E 's/^require\("([^"]+)"\)$/\1/' || true)"
        if [ -n "$existing" ] && [[ "$existing" != *"CinemaCord"* ]] && [ -f "$existing" ]; then
            echo "$existing"; return 0
        fi
    fi
    for p in \
        "$XDG_DATA/DiscordP2P/bundles/addon-dist/chain-loader.js" \
        "$XDG_CFG/Equicord/dist/desktop/patcher.js" \
        "$XDG_CFG/Equicord/dist/patcher.js" \
        "$XDG_CFG/Vencord/dist/patcher.js" \
        "$XDG_CFG/Vencord/dist/desktop/patcher.js"; do
        [ -f "$p" ] && { echo "$p"; return 0; }
    done
    return 1
}

if [ "${1:-}" = "--uninstall" ]; then
    log "Desinstalando CinemaCord..."
    orig_patcher=""
    [ -f "$TARGET_JSON" ] && orig_patcher="$(grep -oE '"targetPatcher"[[:space:]]*:[[:space:]]*"[^"]+"' "$TARGET_JSON" | sed -E 's/.*"([^"]+)"$/\1/' || true)"
    while IFS= read -r res_dir; do
        [ -n "$res_dir" ] || continue
        if [ -f "$res_dir/app/index.js" ] && grep -q "CinemaCord" "$res_dir/app/index.js" 2>/dev/null; then
            if [ -n "$orig_patcher" ] && [ -f "$orig_patcher" ]; then
                run_as_needed "$res_dir/app" bash -c 'printf '\''require("%s");\n'\'' "$1" > "$2/app/index.js"' _ "$orig_patcher" "$res_dir"
            elif [ -f "$res_dir/_app.asar" ]; then
                run_as_needed "$res_dir" rm -rf "$res_dir/app"
                run_as_needed "$res_dir" mv "$res_dir/_app.asar" "$res_dir/app.asar"
            fi
        fi
    done < <(find_discord_resources)
    rm -rf "$BUNDLE_DIR" "$TARGET_JSON"
    log "CinemaCord desinstalado."
    exit 0
fi

mkdir -p "$BUNDLE_DIR"
if [ -f "$SYSTEM_BUNDLE/addon-native.cjs" ]; then
    cp -f "$SYSTEM_BUNDLE/"* "$BUNDLE_DIR/"
else
    TMP_ZIP="$(mktemp /tmp/cinemacord-XXXXXX.zip)"
    trap 'rm -f "$TMP_ZIP"' EXIT
    curl -fsSL -o "$TMP_ZIP" "$BUNDLE_URL"
    unzip -oq "$TMP_ZIP" -d "$BUNDLE_DIR"
fi

PATCHER_PATH=""
while IFS= read -r res_dir; do
    [ -n "$res_dir" ] || continue
    if PATCHER_PATH="$(detect_patcher "$res_dir/app/index.js")"; then break; fi
done < <(find_discord_resources)

if [ -n "$PATCHER_PATH" ]; then
    printf '{"targetPatcher":"%s"}\n' "$PATCHER_PATH" > "$TARGET_JSON"
fi

while IFS= read -r res_dir; do
    [ -n "$res_dir" ] || continue
    if [ -f "$res_dir/app.asar" ] && [ ! -f "$res_dir/_app.asar" ] && [ ! -d "$res_dir/app" ]; then
        run_as_needed "$res_dir" mv "$res_dir/app.asar" "$res_dir/_app.asar"
    fi
    run_as_needed "$res_dir" mkdir -p "$res_dir/app"
    run_as_needed "$res_dir/app" bash -c 'printf '\''{"name":"discord","main":"index.js"}\n'\'' > "$1/app/package.json"' _ "$res_dir"
    run_as_needed "$res_dir/app" bash -c 'printf '\''require("%s");\n'\'' "$1" > "$2/app/index.js"' _ "$CHAIN_LOADER" "$res_dir"
    log "Encadenado en $res_dir"
done < <(find_discord_resources)

log "CinemaCord instalado. Reinicia Discord para activarlo."
