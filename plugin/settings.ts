import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";
import { React, useEffect, useState } from "@webpack/common";

import { getInitialPluginLang, normalizePluginLang, PLUGIN_STRINGS, type PluginLang, savePluginLang, SETTINGS_I18N } from "./i18n";
import type { FirewallStatus } from "./types";

function FirewallSettingControl() {
    const [status, setStatus] = useState<FirewallStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const lang = getPluginLang();
    const s = PLUGIN_STRINGS[lang];
    const native = (window as any)?.VencordNative?.pluginHelpers?.CinemaCord;

    useEffect(() => {
        let alive = true;
        if (!native?.checkFirewallStatus) {
            setStatus({ supported: false, allowed: true });
            return;
        }
        native.checkFirewallStatus()
            .then((res: FirewallStatus) => { if (alive) setStatus(res); })
            .catch(() => { if (alive) setStatus({ supported: false, allowed: true }); });
        return () => { alive = false; };
    }, []);

    if (status && !status.supported) return null;

    const handleAllow = async () => {
        if (!native?.allowInFirewall || busy) return;
        setBusy(true);
        try {
            const next: FirewallStatus = await native.allowInFirewall();
            setStatus(next);
        } catch {
            // Leave current status visible so the user can retry
        } finally {
            setBusy(false);
        }
    };

    const allowed = Boolean(status?.allowed);
    const statusText = status === null
        ? s.firewallCheckingLabel
        : allowed
            ? s.firewallAllowedLabel
            : s.firewallBannerTitle;

    return React.createElement(
        "div",
        { className: "cc-fw-settings-row" },
        React.createElement(
            "span",
            { className: `cc-fw-settings-status ${status === null ? "" : allowed ? "allowed" : "blocked"}` },
            statusText
        ),
        React.createElement(
            "button",
            {
                type: "button",
                className: "cc-fw-btn",
                disabled: busy || status === null,
                onClick: handleAllow
            },
            busy ? s.firewallWaitingUac : s.firewallAllowBtn
        )
    );
}

export const LANGUAGE_CHOICES = [
    { label: "Español", value: "Español" },
    { label: "English", value: "English" },
    { label: "Català", value: "Català" },
    { label: "Euskara", value: "Euskara" },
    { label: "Galego", value: "Galego" },
    { label: "Português", value: "Português" },
    { label: "Français", value: "Français" },
    { label: "Deutsch", value: "Deutsch" },
    { label: "Italiano", value: "Italiano" },
    { label: "日本語", value: "日本語" },
    { label: "한국어", value: "한국어" },
    { label: "中文", value: "中文" },
    { label: "Русский", value: "Русский" },
    { label: "العربية", value: "العربية" },
    { label: "Nederlands", value: "Nederlands" },
    { label: "Polski", value: "Polski" },
    { label: "Română", value: "Română" },
    { label: "Svenska", value: "Svenska" },
    { label: "Türkçe", value: "Türkçe" },
    { label: "Українська", value: "Українська" },
    { label: "Čeština", value: "Čeština" },
    { label: "Dansk", value: "Dansk" },
    { label: "Ελληνικά", value: "Ελληνικά" },
    { label: "Suomi", value: "Suomi" },
    { label: "עברית", value: "עברית" },
    { label: "Magyar", value: "Magyar" },
    { label: "Norsk", value: "Norsk" },
    { label: "Indonesia", value: "Indonesia" },
    { label: "ไทย", value: "ไทย" },
    { label: "Tiếng Việt", value: "Tiếng Việt" }
] as const;

const initLang = getInitialPluginLang();
const initCopy = SETTINGS_I18N[initLang];

const langChangeListeners = new Set<(lang: PluginLang) => void>();

export function onPluginLanguageChange(listener: (lang: PluginLang) => void): () => void {
    langChangeListeners.add(listener);
    return () => langChangeListeners.delete(listener);
}

export function applySettingsLocale(lang: PluginLang) {
    const copy = SETTINGS_I18N[lang];
    const def = (settings as unknown as { def?: Record<string, any>; })?.def;
    if (def && typeof def === "object") {
        for (const [key, desc] of Object.entries(copy.descriptions)) {
            if (def[key]) def[key].description = desc;
        }
        const subDefOpts = def.defaultSubtitleLanguage?.options;
        if (Array.isArray(subDefOpts)) {
            for (const o of subDefOpts) {
                if (o.value === "off") o.label = copy.subDefaultOff;
                else if (o.value === "priority") o.label = copy.subDefaultPriority;
                else if (o.value === "container") o.label = copy.subDefaultContainer;
            }
        }
        for (const key of ["languagePriority1", "languagePriority2"] as const) {
            const opts = def[key]?.options;
            if (Array.isArray(opts)) {
                const noneOpt = opts.find((o: any) => o.value === "none");
                if (noneOpt) noneOpt.label = copy.langNone;
            }
        }
    }
    try {
        const vcPlugin = (window as any)?.Vencord?.Plugins?.plugins?.CinemaCord;
        if (vcPlugin) vcPlugin.description = copy.pluginDescription;
    } catch {}
}

export const settings = definePluginSettings({
    pluginLanguage: {
        type: OptionType.SELECT,
        description: initCopy.descriptions.pluginLanguage,
        options: [
            { label: "Español", value: "es", default: true },
            { label: "English", value: "en" }
        ],
        onChange(val: string) {
            const next = normalizePluginLang(val);
            savePluginLang(next);
            applySettingsLocale(next);
            for (const fn of langChangeListeners) {
                try { fn(next); } catch {}
            }
        }
    },
    stremioServerUrl: {
        type: OptionType.STRING,
        description: initCopy.descriptions.stremioServerUrl,
        default: ""
    },
    autoShareLinkInChat: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.autoShareLinkInChat,
        default: true
    },
    enableP2pSwarm: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.enableP2pSwarm,
        default: true
    },
    enableRichPresence: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.enableRichPresence,
        default: true
    },
    showNetworkHud: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.showNetworkHud,
        default: false
    },
    defaultSubtitleLanguage: {
        type: OptionType.SELECT,
        description: initCopy.descriptions.defaultSubtitleLanguage,
        options: [
            { label: initCopy.subDefaultOff, value: "off", default: true },
            { label: initCopy.subDefaultPriority, value: "priority" },
            { label: initCopy.subDefaultContainer, value: "container" },
            ...LANGUAGE_CHOICES.map(o => ({ label: o.label, value: o.value }))
        ]
    },
    languagePriority1: {
        type: OptionType.SELECT,
        description: initCopy.descriptions.languagePriority1,
        options: [
            { label: initCopy.langNone, value: "none" },
            ...LANGUAGE_CHOICES.map(o => ({
                label: o.label,
                value: o.value,
                ...(o.value === "Español" ? { default: true } : {})
            }))
        ]
    },
    languagePriority2: {
        type: OptionType.SELECT,
        description: initCopy.descriptions.languagePriority2,
        options: [
            { label: initCopy.langNone, value: "none" },
            ...LANGUAGE_CHOICES.map(o => ({
                label: o.label,
                value: o.value,
                ...(o.value === "English" ? { default: true } : {})
            }))
        ]
    },
    disableSubsIfPriority1Audio: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.disableSubsIfPriority1Audio,
        default: true
    },
    turnServerUrl: {
        type: OptionType.STRING,
        description: initCopy.descriptions.turnServerUrl,
        default: ""
    },
    turnUsername: {
        type: OptionType.STRING,
        description: initCopy.descriptions.turnUsername,
        default: ""
    },
    turnCredential: {
        type: OptionType.STRING,
        description: initCopy.descriptions.turnCredential,
        default: ""
    },
    allowHevcPassthrough: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.allowHevcPassthrough,
        default: true
    },
    safeHttpsOnly: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.safeHttpsOnly,
        default: false
    },
    vpnGuardTorrents: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.vpnGuardTorrents,
        default: false
    },
    hideStremioLegalNotice: {
        type: OptionType.BOOLEAN,
        description: initCopy.descriptions.hideStremioLegalNotice,
        default: false
    },
    windowsFirewall: {
        type: OptionType.COMPONENT,
        description: initCopy.descriptions.windowsFirewall,
        component: FirewallSettingControl
    }
});

export function getPluginLang(): PluginLang {
    const storeVal = (settings.store as { pluginLanguage?: string; })?.pluginLanguage;
    if (storeVal === "en" || storeVal === "es") return storeVal;
    return getInitialPluginLang();
}
