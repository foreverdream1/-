//! 字幕文件读取与编码识别。
//! 只做文件读取和字节解码，SRT -> WebVTT 的格式转换在前端 subtitle.js 统一完成。

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use crate::scanner::clean_path_string;

const MAX_SUBTITLE_BYTES: u64 = 20 * 1024 * 1024; // 20 MB 上限，防止误选超大文件撑爆内存

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitlePayload {
    pub name: String,
    pub path: String,
    pub text: String,
    pub encoding: String,
}

fn is_supported_subtitle(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "srt" || lower == "vtt"
        })
        .unwrap_or(false)
}

/// 解码字幕字节：UTF-8（自动去 BOM，含 UTF-16 BOM 嗅探）优先，失败后回退 GB18030（兼容 GBK/ANSI）。
pub fn decode_subtitle_bytes(bytes: &[u8]) -> (String, String) {
    let (utf8_text, used_enc, had_errors) = encoding_rs::UTF_8.decode(bytes);
    if !had_errors {
        return (utf8_text.into_owned(), used_enc.name().to_string());
    }
    let (gb_text, _, _) = encoding_rs::GB18030.decode(bytes);
    (gb_text.into_owned(), "gb18030".to_string())
}

pub fn load_subtitle_from_path(raw_path: &str) -> Result<SubtitlePayload, String> {
    let input = PathBuf::from(raw_path.trim());
    if !is_supported_subtitle(&input) {
        return Err("仅支持加载 .srt 或 .vtt 字幕文件".to_string());
    }

    let canonical = fs::canonicalize(&input).map_err(|e| format!("字幕路径无效或文件不存在：{e}"))?;
    if !canonical.is_file() {
        return Err("所选字幕路径不是文件".to_string());
    }

    let meta = fs::metadata(&canonical).map_err(|e| format!("无法读取字幕属性：{e}"))?;
    if meta.len() > MAX_SUBTITLE_BYTES {
        return Err("字幕文件超过 20 MB 上限".to_string());
    }

    let bytes = fs::read(&canonical).map_err(|e| format!("读取字幕失败：{e}"))?;
    let (text, encoding) = decode_subtitle_bytes(&bytes);

    let clean_path = clean_path_string(&canonical);
    let name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| clean_path.clone());

    Ok(SubtitlePayload {
        name,
        path: clean_path,
        text,
        encoding,
    })
}

#[tauri::command]
pub fn read_subtitle(path: String) -> Result<SubtitlePayload, String> {
    load_subtitle_from_path(&path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_bom_and_gbk() {
        // "你好" 的 UTF-8 BOM 编码
        let mut utf8_bom = vec![0xEF, 0xBB, 0xBF];
        utf8_bom.extend_from_slice("你好".as_bytes());
        let (t1, e1) = decode_subtitle_bytes(&utf8_bom);
        assert_eq!(t1, "你好");
        assert_eq!(e1, "UTF-8");

        // "你好" 的 GBK 编码（C4 E3 BA C3）不是合法 UTF-8，应走 GB18030 回退
        let gbk = [0xC4, 0xE3, 0xBA, 0xC3];
        let (t2, e2) = decode_subtitle_bytes(&gbk);
        assert_eq!(t2, "你好");
        assert_eq!(e2, "gb18030");
    }
}
