//! 播放列表持久化到本地 JSON 文件（与播放进度分离，独立存储于 playlist.json）。
//!
//! 保存内容：视频绝对路径、该视频手动指定过的字幕路径（可选）、最后播放的视频路径。
//! 恢复内容：只返回磁盘上仍然存在且扩展名合法的视频，自动过滤已移动/删除的文件（missingCount 提示），
//!          并为每个恢复的视频重新加入 asset 协议白名单与刷新同名匹配字幕。

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use crate::scanner::{canonical_clean, clean_path_string, is_video_file, path_key, VideoEntry};

const MAX_PLAYLIST_ITEMS: usize = 5000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistItemRecord {
    pub path: String,
    #[serde(default)]
    pub manual_subtitle_path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistFile {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    items: Vec<PlaylistItemRecord>,
    #[serde(default, alias = "last_played_path")]
    last_played_path: Option<String>,
}

fn default_version() -> u32 {
    1
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistRestore {
    pub videos: Vec<VideoEntry>,
    /// video.id -> 手动字幕绝对路径（仅保留磁盘上仍存在的字幕）
    pub manual_subtitles: HashMap<String, String>,
    pub last_played_id: Option<String>,
    pub missing_count: usize,
    pub file_path: String,
}

pub struct PlaylistState {
    file_path: PathBuf,
    data: Mutex<PlaylistFile>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl PlaylistState {
    pub fn load(app_data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&app_data_dir);
        let file_path = app_data_dir.join("playlist.json");
        let mut data = PlaylistFile {
            version: default_version(),
            items: Vec::new(),
            last_played_path: None,
        };

        if file_path.is_file() {
            match fs::read_to_string(&file_path) {
                Ok(raw) => match serde_json::from_str::<PlaylistFile>(&raw) {
                    Ok(parsed) => data = parsed,
                    Err(e) => {
                        let backup = app_data_dir.join(format!(
                            "playlist.corrupt-{}.json.bak",
                            now_secs()
                        ));
                        eprintln!("[playlist] JSON 解析失败({e})，备份到 {}", backup.display());
                        let _ = fs::rename(&file_path, &backup);
                    }
                },
                Err(e) => eprintln!("[playlist] 读取 playlist.json 失败：{e}"),
            }
        }

        Self {
            file_path,
            data: Mutex::new(data),
        }
    }

    /// 临时文件 + rename 原子替换写入
    fn persist_locked(&self, file: &PlaylistFile) -> Result<(), String> {
        if let Some(parent) = self.file_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建播放列表目录失败：{e}"))?;
        }
        let json = serde_json::to_string_pretty(file).map_err(|e| format!("序列化播放列表失败：{e}"))?;
        let tmp = self.file_path.with_file_name("playlist.json.tmp");
        {
            let mut f = fs::File::create(&tmp).map_err(|e| format!("创建临时列表文件失败：{e}"))?;
            f.write_all(json.as_bytes()).map_err(|e| format!("写入列表文件失败：{e}"))?;
            f.sync_all().map_err(|e| format!("同步列表文件失败：{e}"))?;
        }
        if let Err(rename_err) = fs::rename(&tmp, &self.file_path) {
            fs::write(&self.file_path, json.as_bytes())
                .map_err(|e| format!("更新列表文件失败（rename: {rename_err}，write: {e}）"))?;
            let _ = fs::remove_file(&tmp);
        }
        Ok(())
    }
}

fn normalize_existing_file(raw_path: &str) -> Option<String> {
    let p = PathBuf::from(raw_path.trim());
    if !p.is_file() {
        return None;
    }
    let clean = canonical_clean(&p).unwrap_or(p);
    Some(clean_path_string(&clean))
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_playlist(
    items: Vec<PlaylistItemRecord>,
    last_played_path: Option<String>,
    state: tauri::State<'_, PlaylistState>,
) -> Result<(), String> {
    if items.len() > MAX_PLAYLIST_ITEMS {
        return Err(format!("播放列表超过 {MAX_PLAYLIST_ITEMS} 项上限"));
    }

    let mut seen = HashSet::new();
    let mut clean_items: Vec<PlaylistItemRecord> = Vec::new();
    for item in items {
        if item.path.trim().is_empty() || item.path.len() > 4096 {
            continue;
        }
        // 存在文件规范化为绝对路径，暂时离线的保留原路径待下次恢复时检查
        let normalized = normalize_existing_file(&item.path)
            .unwrap_or_else(|| clean_path_string(Path::new(item.path.trim())));
        let key = path_key(Path::new(&normalized));
        if !seen.insert(key) {
            continue;
        }
        let manual_sub = item
            .manual_subtitle_path
            .as_deref()
            .and_then(normalize_existing_file);
        clean_items.push(PlaylistItemRecord {
            path: normalized,
            manual_subtitle_path: manual_sub,
        });
    }

    let clean_last = last_played_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| normalize_existing_file(s).unwrap_or_else(|| clean_path_string(Path::new(s))));

    let file = PlaylistFile {
        version: default_version(),
        items: clean_items,
        last_played_path: clean_last,
    };

    let mut guard = state.data.lock().map_err(|_| "播放列表锁已损坏".to_string())?;
    *guard = PlaylistFile {
        version: file.version,
        items: file.items.clone(),
        last_played_path: file.last_played_path.clone(),
    };
    state.persist_locked(&guard)
}

#[tauri::command]
pub fn load_playlist(app: AppHandle, state: tauri::State<'_, PlaylistState>) -> Result<PlaylistRestore, String> {
    let snapshot = {
        let guard = state.data.lock().map_err(|_| "播放列表锁已损坏".to_string())?;
        PlaylistFile {
            version: guard.version,
            items: guard.items.clone(),
            last_played_path: guard.last_played_path.clone(),
        }
    };

    let mut seen = HashSet::new();
    let mut missing_count = 0usize;
    let mut surviving_records: Vec<PlaylistItemRecord> = Vec::new();
    let mut clean_files: Vec<PathBuf> = Vec::new();
    let mut ordered_ids: Vec<String> = Vec::new();

    for rec in &snapshot.items {
        // 路径不存在、非视频文件或重复项都不恢复（非重复且失效的计入 missingCount）
        let Some(clean_str) = normalize_existing_file(&rec.path) else {
            missing_count += 1;
            continue;
        };
        let clean_path = PathBuf::from(&clean_str);
        if !is_video_file(&clean_path) {
            missing_count += 1;
            continue;
        }
        let key = path_key(&clean_path);
        if !seen.insert(key.clone()) {
            continue;
        }

        let manual = rec.manual_subtitle_path.as_deref().and_then(normalize_existing_file);
        surviving_records.push(PlaylistItemRecord {
            path: clean_str,
            manual_subtitle_path: manual.clone(),
        });
        clean_files.push(clean_path);
        ordered_ids.push(key);
    }

    // 重新构造视频信息（刷新同名匹配字幕 + 加入 asset 运行时授权），并恢复保存时的列表顺序
    let mut videos = crate::scanner::build_entries_for_files(clean_files, &app)?;
    let order_map: HashMap<&str, usize> = ordered_ids
        .iter()
        .enumerate()
        .map(|(idx, k)| (k.as_str(), idx))
        .collect();
    videos.sort_by_key(|v| order_map.get(v.id.as_str()).copied().unwrap_or(usize::MAX));

    let valid_ids: HashSet<&str> = videos.iter().map(|v| v.id.as_str()).collect();
    let mut manual_subtitles: HashMap<String, String> = HashMap::new();
    for (idx, rec) in surviving_records.iter().enumerate() {
        let vid = ordered_ids[idx].as_str();
        if !valid_ids.contains(vid) {
            continue;
        }
        if let Some(mp) = &rec.manual_subtitle_path {
            manual_subtitles.insert(vid.to_string(), mp.clone());
        }
    }

    let last_played_id = snapshot
        .last_played_path
        .as_deref()
        .map(Path::new)
        .map(path_key)
        .filter(|id| valid_ids.contains(id.as_str()));

    // 把已清理失效文件后的列表写回 JSON，下次启动不会重复提示同一批丢失文件
    let cleaned_file = PlaylistFile {
        version: default_version(),
        items: surviving_records,
        last_played_path: snapshot.last_played_path.clone(),
    };
    if let Ok(mut guard) = state.data.lock() {
        let changed = guard.items.len() != cleaned_file.items.len();
        *guard = PlaylistFile {
            version: cleaned_file.version,
            items: cleaned_file.items,
            last_played_path: cleaned_file.last_played_path,
        };
        if changed {
            let _ = state.persist_locked(&guard);
        }
    }

    Ok(PlaylistRestore {
        videos,
        manual_subtitles,
        last_played_id,
        missing_count,
        file_path: state.file_path.to_string_lossy().into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_and_recovers_playlist_with_corrupt_backup() {
        let dir = std::env::temp_dir().join(format!("lvp-playlist-test-{}-{}", std::process::id(), now_secs()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("playlist.json");

        {
            let st = PlaylistState {
                file_path: path.clone(),
                data: Mutex::new(PlaylistFile {
                    version: 1,
                    items: vec![
                        PlaylistItemRecord { path: r"D:\videos\ep2.mp4".into(), manual_subtitle_path: Some(r"D:\videos\sub.srt".into()) },
                        PlaylistItemRecord { path: r"D:\videos\ep10.mp4".into(), manual_subtitle_path: None },
                    ],
                    last_played_path: Some(r"D:\videos\ep10.mp4".into()),
                }),
            };
            let guard = st.data.lock().unwrap();
            st.persist_locked(&guard).unwrap();
        }

        let raw_json = fs::read_to_string(&path).unwrap();
        assert!(raw_json.contains("\"manualSubtitlePath\""));
        assert!(raw_json.contains("\"lastPlayedPath\""));

        let loaded = PlaylistState::load(dir.clone());
        let g = loaded.data.lock().unwrap();
        assert_eq!(g.items.len(), 2);
        assert_eq!(g.items[0].path, r"D:\videos\ep2.mp4");
        assert_eq!(g.items[0].manual_subtitle_path.as_deref(), Some(r"D:\videos\sub.srt"));
        assert_eq!(g.last_played_path.as_deref(), Some(r"D:\videos\ep10.mp4"));
        drop(g);

        // 损坏文件 -> 备份并重建为空，不直接丢文件
        fs::write(&path, b"{ broken json").unwrap();
        let recovered = PlaylistState::load(dir.clone());
        assert_eq!(recovered.data.lock().unwrap().items.len(), 0);
        assert!(!path.exists());
        assert!(fs::read_dir(&dir).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .contains("playlist.corrupt-")));

        fs::remove_dir_all(&dir).unwrap();
    }
}
