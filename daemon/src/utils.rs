use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use once_cell::sync::Lazy;
use rand::RngCore;
use regex::Regex;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::types::MediaType;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn get_data_dir() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .or_else(|| {
                directories::BaseDirs::new().map(|d| d.data_local_dir().to_path_buf())
            })
            .unwrap_or_else(|| PathBuf::from("."))
    } else if cfg!(target_os = "macos") {
        directories::BaseDirs::new()
            .map(|d| d.data_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                directories::BaseDirs::new().map(|d| d.data_dir().to_path_buf())
            })
            .unwrap_or_else(|| PathBuf::from("."))
    };
    let dir = base.join("CinemaCord");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn generate_token(bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn generate_room_code() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut buf = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut buf);
    let mut out = String::with_capacity(6);
    for b in buf {
        out.push(ALPHABET[(b as usize) % ALPHABET.len()] as char);
    }
    out
}

pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn resolve_language_name(code: Option<&str>, title: Option<&str>) -> String {
    if let Some(t) = title {
        let tl = t.to_lowercase();
        if tl.contains("latino") || tl.contains("latam") || tl.contains("es-419") {
            return "Español (Latino)".to_string();
        }
        if tl.contains("castellano") || tl.contains("español") || tl.contains("espanol") || tl.contains("spanish") {
            return "Español".to_string();
        }
        if tl.contains("inglés") || tl.contains("ingles") || tl.contains("english") {
            return "Inglés".to_string();
        }
        if tl.contains("japonés") || tl.contains("japones") || tl.contains("japanese") {
            return "Japonés".to_string();
        }
        if tl.contains("francés") || tl.contains("frances") || tl.contains("french") {
            return "Francés".to_string();
        }
    }
    let raw = code.unwrap_or("").trim().to_lowercase();
    match raw.as_str() {
        "es" | "spa" | "esp" | "spn" | "cas" => "Español".to_string(),
        "es-419" | "lat" | "spl" => "Español (Latino)".to_string(),
        "en" | "eng" => "Inglés".to_string(),
        "fr" | "fre" | "fra" => "Francés".to_string(),
        "ja" | "jpn" | "jap" => "Japonés".to_string(),
        "de" | "ger" | "deu" => "Alemán".to_string(),
        "it" | "ita" => "Italiano".to_string(),
        "pt" | "por" => "Portugués".to_string(),
        "pob" | "pt-br" => "Portugués (BR)".to_string(),
        "ru" | "rus" => "Ruso".to_string(),
        "ko" | "kor" => "Coreano".to_string(),
        "zh" | "chi" | "zho" => "Chino".to_string(),
        "zht" => "Chino (Tradicional)".to_string(),
        "ca" | "cat" => "Catalán".to_string(),
        "pl" | "pol" => "Polaco".to_string(),
        "nl" | "dut" | "nld" => "Neerlandés".to_string(),
        "ar" | "ara" => "Árabe".to_string(),
        "tr" | "tur" => "Turco".to_string(),
        "und" => "Original".to_string(),
        "" => "Desconocido".to_string(),
        other => other.to_uppercase(),
    }
}

pub fn canonical_language_name(raw_lang: Option<&str>, raw_label: Option<&str>) -> String {
    let raw = format!(
        "{} {}",
        raw_lang.unwrap_or(""),
        raw_label.unwrap_or("")
    )
    .to_lowercase();
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "none" || trimmed == "off" || trimmed == "ninguno" {
        return String::new();
    }
    static RE_RULES: Lazy<Vec<(Regex, &'static str)>> = Lazy::new(|| {
        vec![
            (Regex::new(r"\b(es|spa|esp|spn|cas|lat|spl|es-419|es-es)\b|espa[ñn]ol|spanish|castellano|latino|latam").unwrap(), "Español"),
            (Regex::new(r"\b(en|eng|en-us|en-gb)\b|english|ingl[eé]s").unwrap(), "English"),
            (Regex::new(r"\b(ca|cat)\b|catal[aàá]n?").unwrap(), "Català"),
            (Regex::new(r"\b(eu|eus|baq)\b|euskara|basque|vasco").unwrap(), "Euskara"),
            (Regex::new(r"\b(gl|glg)\b|galego|gallego|galician").unwrap(), "Galego"),
            (Regex::new(r"\b(pt|por|pob|pt-br|pt-pt)\b|portugu[eêé]s|portuguese").unwrap(), "Português"),
            (Regex::new(r"\b(fr|fre|fra|fr-fr|fr-ca)\b|fran[cç]ais|franc[eé]s|french").unwrap(), "Français"),
            (Regex::new(r"\b(de|ger|deu)\b|deutsch|alem[aá]n|german").unwrap(), "Deutsch"),
            (Regex::new(r"\b(it|ita)\b|italiano|italian").unwrap(), "Italiano"),
            (Regex::new(r"\b(ja|jpn|jap)\b|japon[eé]s|japanese|日本語").unwrap(), "日本語"),
            (Regex::new(r"\b(ko|kor)\b|coreano|korean|한국어").unwrap(), "한국어"),
            (Regex::new(r"\b(zh|chi|zho|zht|zhs|cmn)\b|chino|chinese|中文").unwrap(), "中文"),
            (Regex::new(r"\b(ru|rus)\b|ruso|russian|русский").unwrap(), "Русский"),
            (Regex::new(r"\b(ar|ara)\b|[aá]rabe|arabic|العربية").unwrap(), "العربية"),
            (Regex::new(r"\b(nl|dut|nld)\b|nederlands|neerland[eé]s|dutch|holand[eé]s").unwrap(), "Nederlands"),
            (Regex::new(r"\b(pl|pol)\b|polski|polaco|polish").unwrap(), "Polski"),
            (Regex::new(r"\b(ro|rum|ron)\b|rom[aâ]n[aă]|rumano|romanian").unwrap(), "Română"),
            (Regex::new(r"\b(sv|swe)\b|svenska|sueco|swedish").unwrap(), "Svenska"),
            (Regex::new(r"\b(tr|tur)\b|t[uü]rk[cç]e|turco|turkish").unwrap(), "Türkçe"),
            (Regex::new(r"\b(uk|ukr)\b|українська|ucraniano|ukrainian").unwrap(), "Українська"),
            (Regex::new(r"\b(cs|cze|ces)\b|[cč]e[sš]tina|checo|czech").unwrap(), "Čeština"),
            (Regex::new(r"\b(da|dan)\b|dansk|dan[eé]s|danish").unwrap(), "Dansk"),
            (Regex::new(r"\b(el|gre|ell)\b|ελληνικά|griego|greek").unwrap(), "Ελληνικά"),
            (Regex::new(r"\b(fi|fin)\b|suomi|fin[eé]s|finnish").unwrap(), "Suomi"),
            (Regex::new(r"\b(he|heb)\b|עברית|hebreo|hebrew").unwrap(), "עברית"),
            (Regex::new(r"\b(hu|hun)\b|magyar|h[uú]ngaro|hungarian").unwrap(), "Magyar"),
            (Regex::new(r"\b(no|nor|nob|nno)\b|norsk|noruego|norwegian").unwrap(), "Norsk"),
            (Regex::new(r"\b(id|ind)\b|indonesia|indonesian").unwrap(), "Indonesia"),
            (Regex::new(r"\b(th|tha)\b|ไทย|tailand[eé]s|thai").unwrap(), "ไทย"),
            (Regex::new(r"\b(vi|vie)\b|ti[eế]ng vi[eệ]t|vietnamita|vietnamese").unwrap(), "Tiếng Việt"),
        ]
    });

    for (re, canon) in RE_RULES.iter() {
        if re.is_match(trimmed) {
            return (*canon).to_string();
        }
    }
    raw_label
        .or(raw_lang)
        .unwrap_or("")
        .trim()
        .to_string()
}

pub fn srt_to_vtt(srt: &str) -> String {
    static RE_COMMA: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(\d{2}:\d{2}:\d{2}),(\d{3})").unwrap());
    let cleaned = srt
        .trim_start_matches('\u{FEFF}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let dotted = RE_COMMA.replace_all(&cleaned, "$1.$2");
    if dotted.trim_start().starts_with("WEBVTT") {
        dotted.into_owned()
    } else {
        format!("WEBVTT\n\n{}\n", dotted.trim())
    }
}

pub fn shift_webvtt_timestamps(raw_vtt: &str, offset_sec: f64) -> String {
    if !offset_sec.is_finite() || offset_sec <= 0.05 {
        return raw_vtt.to_string();
    }
    static RE_CUE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})(\s*-->\s*)((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})")
            .unwrap()
    });

    fn parse_ts(ts: &str) -> Option<f64> {
        let norm = ts.trim().replace(',', ".");
        let parts: Vec<&str> = norm.split(':').collect();
        let (h, m, s_ms) = match parts.len() {
            3 => (
                parts[0].parse::<f64>().ok()?,
                parts[1].parse::<f64>().ok()?,
                parts[2],
            ),
            2 => (0.0, parts[0].parse::<f64>().ok()?, parts[1]),
            _ => return None,
        };
        let sec = s_ms.parse::<f64>().ok()?;
        Some(h * 3600.0 + m * 60.0 + sec)
    }

    fn fmt_ts(total: f64) -> String {
        let clamped = total.max(0.0);
        let total_ms = (clamped * 1000.0).round() as u64;
        let ms = total_ms % 1000;
        let total_s = total_ms / 1000;
        let s = total_s % 60;
        let m = (total_s / 60) % 60;
        let h = total_s / 3600;
        format!("{:02}:{:02}:{:02}.{:03}", h, m, s, ms)
    }

    RE_CUE
        .replace_all(raw_vtt, |caps: &regex::Captures| {
            let s = parse_ts(&caps[1]);
            let e = parse_ts(&caps[3]);
            match (s, e) {
                (Some(sv), Some(ev)) => {
                    format!("{}{}{}", fmt_ts(sv + offset_sec), &caps[2], fmt_ts(ev + offset_sec))
                }
                _ => caps[0].to_string(),
            }
        })
        .into_owned()
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedLocalMedia {
    pub clean_title: String,
    pub media_type: MediaType,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub year: Option<u32>,
    pub display_title: String,
    pub display_subtitle: Option<String>,
}

pub fn parse_local_media_filename(file_path: &str) -> ParsedLocalMedia {
    let base = std::path::Path::new(file_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Vídeo local");

    static RE_BRACKETS: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"\[[^\]]*\]|\((?:1080p|720p|2160p|4k|web|bluray|x264|x265|hevc|hdr)[^)]*\)").unwrap());
    static RE_SE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i)\bS(\d{1,2})[ ._-]*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b").unwrap());
    static RE_YEAR: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?:^|[ ._-])((?:19|20)\d{2})(?:$|[ ._-])").unwrap());
    static RE_TAGS: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i)\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby|atmos|bluray|bdrip|brrip|web-?dl|webrip|hdrip|dvdrip|remux|x264|x265|h\.?264|h\.?265|hevc|av1|aac|ac3|dts|ddp?\d\.?\d?|10bit|8bit|dual|multi|castellano|latino|spanish|english|subs?)\b.*$").unwrap()
    });

    let mut cleaned = RE_BRACKETS.replace_all(base, " ").into_owned();
    let mut season = None;
    let mut episode = None;
    let mut media_type = MediaType::Movie;

    if let Some(caps) = RE_SE.captures(&cleaned) {
        media_type = MediaType::Series;
        season = caps.get(1).or(caps.get(3)).and_then(|m| m.as_str().parse::<u32>().ok());
        episode = caps.get(2).or(caps.get(4)).and_then(|m| m.as_str().parse::<u32>().ok());
        if let Some(m) = caps.get(0) {
            cleaned = cleaned[..m.start()].to_string();
        }
    }

    let mut year = None;
    if let Some(caps) = RE_YEAR.captures(&cleaned) {
        year = caps.get(1).and_then(|m| m.as_str().parse::<u32>().ok());
        if let Some(m) = caps.get(0) {
            cleaned = cleaned[..m.start()].to_string();
        }
    }

    cleaned = RE_TAGS.replace(&cleaned, "").into_owned();
    cleaned = cleaned.replace(['.', '_', '-'], " ");
    let clean_title = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let final_title = if clean_title.is_empty() {
        base.to_string()
    } else {
        clean_title
    };

    let display_subtitle = match (season, episode) {
        (Some(s), Some(e)) => Some(format!("T{} · E{}", s, e)),
        _ => year.map(|y| y.to_string()),
    };

    ParsedLocalMedia {
        display_title: final_title.clone(),
        clean_title: final_title,
        media_type,
        season,
        episode,
        year,
        display_subtitle,
    }
}

pub fn sanitize_viewer_avatar(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() || s.len() > 260 {
        return None;
    }
    let lower = s.to_lowercase();
    if lower.starts_with("https://cdn.discordapp.com/avatars/")
        || lower.starts_with("https://cdn.discordapp.com/embed/avatars/")
    {
        Some(s.to_string())
    } else {
        None
    }
}

pub fn sanitize_viewer_name(raw: Option<&str>, fallback: &str) -> String {
    let s = raw
        .unwrap_or("")
        .replace(['\r', '\n', '\t'], " ")
        .trim()
        .chars()
        .take(42)
        .collect::<String>();
    if s.is_empty() {
        fallback.to_string()
    } else {
        s
    }
}

pub fn sanitize_id(raw: Option<&str>, max_len: usize) -> String {
    raw.unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(max_len)
        .collect()
}

pub fn cleanup_orphan_temp_dirs() {
    let tmp = std::env::temp_dir();
    let my_pid = std::process::id();
    let my_bt = format!("cinemacord-bt-{}", my_pid);
    if let Ok(entries) = std::fs::read_dir(&tmp) {
        for ent in entries.flatten() {
            let name = ent.file_name().to_string_lossy().to_string();
            let is_hls = name.starts_with("cinemacord-hls-");
            let is_bt = name.starts_with("cinemacord-bt-") && name != my_bt;
            if is_hls || is_bt {
                let _ = std::fs::remove_dir_all(ent.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_lang_matches() {
        assert_eq!(canonical_language_name(Some("spa"), None), "Español");
        assert_eq!(canonical_language_name(Some("eng"), None), "English");
        assert_eq!(canonical_language_name(Some("jpn"), None), "日本語");
        assert_eq!(canonical_language_name(Some("none"), None), "");
    }

    #[test]
    fn shift_vtt_works() {
        let raw = "WEBVTT\n\n00:00:01.500 --> 00:00:04.250\nHola\n";
        let shifted = shift_webvtt_timestamps(raw, 60.5);
        assert!(shifted.contains("00:01:02.000 --> 00:01:04.750"));
    }

    #[test]
    fn srt_converts_to_vtt() {
        let vtt = srt_to_vtt("1\r\n00:00:01,250 --> 00:00:02,500\r\nTest\r\n");
        assert!(vtt.starts_with("WEBVTT\n\n"));
        assert!(vtt.contains("00:00:01.250 --> 00:00:02.500"));
    }
}
