//! 目录扫描、视频文件元数据整理、同名同目录字幕匹配。
//!
//! 安全原则：
//!  - 只处理前端通过原生对话框交给后端的路径；
//!  - 扫描目录时不跟随符号链接，不扫描隐藏子目录（.git 等），深度与数量双重封顶；
//!  - asset 协议默认 scope 为空，只有被确认是视频文件的路径才会调用 allow_file 加入运行时白名单，
//!    避免在配置里写 `**/*` 暴露整块硬盘。

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const VIDEO_EXTENSIONS: [&str; 19] = [
    "mp4", "m4v", "webm", "ogv", "ogg", "mov", "mkv", "avi", "flv", "wmv",
    "ts", "m2ts", "mts", "mpg", "mpeg", "3gp", "3g2", "vob", "f4v",
];

/// 递归扫描最大深度，防止极深目录树拖慢响应
const MAX_DEPTH: usize = 8;
/// 单次目录导入最多纳入的视频数量
const MAX_VIDEOS: usize = 5000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub dir: String,
    pub size: u64,
    pub subtitle_path: Option<String>,
    pub subtitle_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanDirectoryResult {
    pub videos: Vec<VideoEntry>,
    pub scanned_dirs: usize,
    pub truncated: bool,
}

struct DirListing {
    videos: Vec<PathBuf>,
    /// key: 文件名主干（不含扩展名）的小写形式；value: (优先级 0=vtt/1=srt, 路径)
    subtitles: HashMap<String, (u8, PathBuf)>,
}

/// 去掉 Windows 规范路径的 `\\?\` 前缀，保证路径展示与 convertFileSrc 一致
pub fn clean_path_string(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    raw.into_owned()
}

pub fn canonical_clean(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path).map(|p| PathBuf::from(clean_path_string(&p)))
}

/// 进度/列表去重使用的 key：Windows 路径大小写不敏感，统一转小写
pub fn path_key(path: &Path) -> String {
    let s = clean_path_string(path);
    #[cfg(windows)]
    {
        s.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        s
    }
}

pub fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            VIDEO_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

fn subtitle_priority(path: &Path) -> Option<u8> {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("vtt") => Some(0),
        Some("srt") => Some(1),
        _ => None,
    }
}

fn stem_lower(path: &Path) -> Option<String> {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
}

/// 从同一目录的字幕索引中找同名匹配字幕：严格同名主干（忽略大小写），优先 .vtt 其次 .srt。
pub fn match_subtitle<'a>(
    subtitles: &'a HashMap<String, (u8, PathBuf)>,
    video_path: &Path,
) -> Option<&'a PathBuf> {
    let key = stem_lower(video_path)?;
    subtitles.get(&key).map(|(_, p)| p)
}

/// 单次读取目录条目，同时收集普通视频文件（不跟随符号链接）与字幕索引
fn list_directory(dir: &Path) -> io::Result<DirListing> {
    let mut videos = Vec::new();
    let mut subtitles: HashMap<String, (u8, PathBuf)> = HashMap::new();

    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        // DirEntry::file_type 不跟随符号链接：仅处理真实普通文件
        if !ft.is_file() {
            continue;
        }
        let path = entry.path();

        if is_video_file(&path) {
            videos.push(path);
            continue;
        }

        if let Some(priority) = subtitle_priority(&path) {
            if let Some(key) = stem_lower(&path) {
                let replace = match subtitles.get(&key) {
                    Some((existing_priority, _)) => priority < *existing_priority,
                    None => true,
                };
                if replace {
                    subtitles.insert(key, (priority, path));
                }
            }
        }
    }

    Ok(DirListing { videos, subtitles })
}

fn build_video_entry(file_path: &Path, subtitles: &HashMap<String, (u8, PathBuf)>) -> io::Result<VideoEntry> {
    let clean = canonical_clean(file_path)?;
    let size = fs::metadata(&clean).map(|m| m.len()).unwrap_or(0);
    let name = clean
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| clean_path_string(&clean));
    let dir = clean
        .parent()
        .map(clean_path_string)
        .unwrap_or_default();

    let subtitle = match_subtitle(subtitles, &clean);
    let subtitle_path = subtitle.map(|p| clean_path_string(p));
    let subtitle_name = subtitle.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()));

    Ok(VideoEntry {
        id: path_key(&clean),
        name,
        path: clean_path_string(&clean),
        dir,
        size,
        subtitle_path,
        subtitle_name,
    })
}

fn allow_asset_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| format!("授权视频文件播放失败 {}：{e}", clean_path_string(path)))
}

/// 对一批已确认存在且为视频的文件：按父目录批量刷新同名匹配字幕、加入 asset 运行时白名单并构造条目。
/// 保留调用方传入的文件相对顺序由调用方自行排序（分组遍历会打乱跨目录顺序）。
pub(crate) fn build_entries_for_files(clean_files: Vec<PathBuf>, app: &AppHandle) -> Result<Vec<VideoEntry>, String> {
    // 按父目录分组，避免同一目录多集视频重复扫描目录
    let mut by_parent: HashMap<PathBuf, Vec<PathBuf>> = HashMap::new();
    for file in clean_files {
        let parent = file.parent().map(Path::to_path_buf).unwrap_or_default();
        by_parent.entry(parent).or_default().push(file);
    }

    let mut results = Vec::new();
    for (dir, files) in by_parent {
        // 某目录读取失败（如权限变更）跳过该目录，不影响其余视频恢复/导入
        let Ok(listing) = list_directory(&dir) else {
            continue;
        };
        for file in files {
            allow_asset_path(app, &file)?;
            results.push(
                build_video_entry(&file, &listing.subtitles)
                    .map_err(|e| format!("整理视频信息失败：{e}"))?,
            );
        }
    }
    Ok(results)
}

/// 多选文件导入：只检查用户选中的路径，但其所在目录会读取一次用于匹配同名字幕
#[tauri::command(rename_all = "camelCase")]
pub fn inspect_video_paths(paths: Vec<String>, app: AppHandle) -> Result<Vec<VideoEntry>, String> {
    let mut seen_inputs = HashSet::new();
    let mut clean_files: Vec<PathBuf> = Vec::new();

    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() || !seen_inputs.insert(trimmed.to_string()) {
            continue;
        }
        let p = PathBuf::from(trimmed);
        if !p.is_file() || !is_video_file(&p) {
            continue;
        }
        let clean = canonical_clean(&p).map_err(|e| format!("路径无效 {trimmed}：{e}"))?;
        clean_files.push(clean);
    }

    let mut results = build_entries_for_files(clean_files, &app)?;
    results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(results)
}

/// 批量导入整个目录：只扫描用户传入的这一个目录（recursive=true 时含子目录，受深度与总数限制）
#[tauri::command(rename_all = "camelCase")]
pub fn scan_directory(
    dir_path: String,
    recursive: bool,
    app: AppHandle,
) -> Result<ScanDirectoryResult, String> {
    let root = canonical_clean(Path::new(dir_path.trim()))
        .map_err(|e| format!("目录不存在或无法访问：{e}"))?;
    if !root.is_dir() {
        return Err("所选路径不是目录".to_string());
    }

    let mut stack: Vec<(PathBuf, usize)> = vec![(root, 0)];
    let mut results: Vec<VideoEntry> = Vec::new();
    let mut scanned_dirs: usize = 0;
    let mut truncated = false;

    'walk: while let Some((dir, depth)) = stack.pop() {
        let listing = match list_directory(&dir) {
            Ok(l) => l,
            Err(e) => {
                // 根目录读取失败直接报错；子目录权限问题跳过并继续
                if depth == 0 {
                    return Err(format!("无法读取目录 {}：{e}", clean_path_string(&dir)));
                }
                continue;
            }
        };
        scanned_dirs += 1;

        for video_path in listing.videos {
            if results.len() >= MAX_VIDEOS {
                truncated = true;
                break 'walk;
            }
            let clean = match canonical_clean(&video_path) {
                Ok(p) if p.is_file() => p,
                _ => continue,
            };
            allow_asset_path(&app, &clean)?;
            if let Ok(entry) = build_video_entry(&clean, &listing.subtitles) {
                results.push(entry);
            }
        }

        if recursive && depth < MAX_DEPTH {
            if let Ok(sub_entries) = fs::read_dir(&dir) {
                for sub in sub_entries.flatten() {
                    let name = sub.file_name().to_string_lossy().into_owned();
                    if name.starts_with('.') {
                        continue; // 跳过 .git 等隐藏目录
                    }
                    if let Ok(ft) = sub.file_type() {
                        if ft.is_dir() && !ft.is_symlink() {
                            stack.push((sub.path(), depth + 1));
                        }
                    }
                }
            }
        }
    }

    results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(ScanDirectoryResult {
        videos: results,
        scanned_dirs,
        truncated,
    })
}

/// 从命令行参数（不含 argv[0]）中筛选存在的本地视频文件路径：支持文件关联双击传入 "%1"
pub(crate) fn collect_startup_video_paths<I: IntoIterator<Item = String>>(args: I) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for raw in args {
        let trimmed = raw.trim().trim_matches('"').trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let p = PathBuf::from(trimmed);
        if !p.is_file() || !is_video_file(&p) {
            continue;
        }
        if let Ok(clean) = canonical_clean(&p) {
            let key = path_key(&clean);
            if seen.insert(key) {
                result.push(clean);
            }
        }
    }
    result
}

/// 桌面：获取随程序启动命令行传入的视频文件（双击关联文件 / “打开方式”场景）
#[tauri::command]
pub fn get_startup_videos(app: AppHandle) -> Vec<VideoEntry> {
    let files = collect_startup_video_paths(std::env::args().skip(1));
    if files.is_empty() {
        return Vec::new();
    }
    let order: HashMap<String, usize> = files
        .iter()
        .enumerate()
        .map(|(i, f)| (path_key(f), i))
        .collect();
    let mut entries = build_entries_for_files(files, &app).unwrap_or_default();
    entries.sort_by_key(|e| order.get(&e.id).copied().unwrap_or(usize::MAX));
    entries
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn collects_startup_video_paths_filters_and_order() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let base = std::env::temp_dir().join(format!("lvp-argv-test-{}-{unique}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let v1 = base.join("a.mp4");
        let v2 = base.join("b.webm");
        let txt = base.join("c.txt");
        fs::write(&v1, b"x").unwrap();
        fs::write(&v2, b"x").unwrap();
        fs::write(&txt, b"x").unwrap();

        let got = collect_startup_video_paths(vec![
            "--no-sandbox".to_string(),
            v2.to_string_lossy().into_owned(),
            txt.to_string_lossy().into_owned(),
            v1.to_string_lossy().into_owned(),
            v1.to_string_lossy().into_owned(), // 重复去重
            base.join("missing.mp4").to_string_lossy().into_owned(), // 不存在过滤
        ]);
        assert_eq!(got, vec![canonical_clean(&v2).unwrap(), canonical_clean(&v1).unwrap()]);

        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn scan_and_match_subtitles_priority_and_non_recursive() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let base = std::env::temp_dir().join(format!("lvp-test-{}-{unique}", std::process::id()));
        let sub = base.join("sub");
        fs::create_dir_all(&sub).unwrap();

        fs::write(base.join("ep1.mp4"), b"fake").unwrap();
        fs::write(base.join("ep1.srt"), b"1\n00:00:01,000 --> 00:00:02,000\nhi\n").unwrap();
        fs::write(base.join("ep1.vtt"), b"WEBVTT\n").unwrap(); // vtt 优先级应高于 srt
        fs::write(base.join("notes.txt"), b"ignore").unwrap();
        fs::write(sub.join("ep2.mkv"), b"fake").unwrap();
        fs::write(sub.join("other.srt"), b"srt").unwrap(); // 不同名不应匹配

        let listing_root = list_directory(&base).unwrap();
        assert_eq!(listing_root.videos.len(), 1);
        let matched1 = match_subtitle(&listing_root.subtitles, &base.join("ep1.mp4")).unwrap();
        assert_eq!(matched1.extension().unwrap().to_str().unwrap(), "vtt");

        let listing_sub = list_directory(&sub).unwrap();
        assert_eq!(listing_sub.videos.len(), 1);
        assert!(match_subtitle(&listing_sub.subtitles, &sub.join("ep2.mkv")).is_none());

        fs::remove_dir_all(&base).unwrap();
    }
}
