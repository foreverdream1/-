//! 播放进度持久化到本地 JSON 文件（不依赖 WebView 的 localStorage / IndexedDB）。
//!
//! 可靠性设计：
//!  - 内存 HashMap/BTreeMap + Mutex，写入先在锁内合并再落盘，杜绝并发写覆盖丢记录；
//!  - 先写临时文件并 sync_all，再 rename 替换目标文件（Rust std 在 Windows 使用 MoveFileEx 替换语义）；
//!  - 若原 JSON 损坏，启动时自动备份为 .corrupt-*.bak 后重建，不直接静默删除用户数据。

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEntry {
    pub position: f64,
    pub duration: f64,
    pub updated_at: i64,
}

#[derive(Debug, Default, Deserialize)]
struct ProgressFile {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    items: BTreeMap<String, ProgressEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressFileRef<'a> {
    version: u32,
    items: &'a BTreeMap<String, ProgressEntry>,
}

fn default_version() -> u32 {
    1
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressInfo {
    pub path: String,
    pub count: usize,
}

pub struct ProgressState {
    file_path: PathBuf,
    entries: Mutex<BTreeMap<String, ProgressEntry>>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl ProgressState {
    pub fn load(app_data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&app_data_dir);
        let file_path = app_data_dir.join("playback_progress.json");

        let mut items = BTreeMap::new();
        if file_path.is_file() {
            match fs::read_to_string(&file_path) {
                Ok(content) => match serde_json::from_str::<ProgressFile>(&content) {
                    Ok(parsed) => {
                        let _ = parsed.version;
                        items = parsed.items;
                    }
                    Err(e) => {
                        // 备份损坏文件再重建，方便人工找回
                        let backup = app_data_dir.join(format!(
                            "playback_progress.corrupt-{}.json.bak",
                            SystemTime::now()
                                .duration_since(UNIX_EPOCH)
                                .map(|d| d.as_secs())
                                .unwrap_or(0)
                        ));
                        eprintln!("[progress] JSON 解析失败({e})，原文件备份到 {}", backup.display());
                        let _ = fs::rename(&file_path, &backup);
                    }
                },
                Err(e) => eprintln!("[progress] 读取进度文件失败：{e}"),
            }
        }

        Self {
            file_path,
            entries: Mutex::new(items),
        }
    }

    fn persist_locked(&self, map: &BTreeMap<String, ProgressEntry>) -> Result<(), String> {
        if let Some(parent) = self.file_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建进度目录失败：{e}"))?;
        }

        let json = serde_json::to_string_pretty(&ProgressFileRef {
            version: default_version(),
            items: map,
        })
        .map_err(|e| format!("序列化进度失败：{e}"))?;

        let tmp_path = self.file_path.with_file_name("playback_progress.json.tmp");
        {
            let mut file = fs::File::create(&tmp_path).map_err(|e| format!("创建临时进度文件失败：{e}"))?;
            file.write_all(json.as_bytes()).map_err(|e| format!("写入进度文件失败：{e}"))?;
            file.sync_all().map_err(|e| format!("同步进度文件失败：{e}"))?;
        }

        if let Err(rename_err) = fs::rename(&tmp_path, &self.file_path) {
            // 极端文件系统不支持替换重命名时兜底直接覆写
            fs::write(&self.file_path, json.as_bytes())
                .map_err(|e| format!("更新进度文件失败（rename: {rename_err}，write: {e}）"))?;
            let _ = fs::remove_file(&tmp_path);
        }
        Ok(())
    }
}

/// 启动时前端一次性拉取全部进度：返回 { [videoKey]: { position, duration, updatedAt } }
#[tauri::command]
pub fn load_progress(
    state: tauri::State<'_, ProgressState>,
) -> Result<BTreeMap<String, ProgressEntry>, String> {
    let guard = state.entries.lock().map_err(|_| "进度锁已损坏".to_string())?;
    Ok(guard.clone())
}

/// 保存单条进度（前端节流 + 暂停/切集时调用）
#[tauri::command(rename_all = "camelCase")]
pub fn save_progress(
    key: String,
    position: f64,
    duration: f64,
    state: tauri::State<'_, ProgressState>,
) -> Result<(), String> {
    if key.is_empty() || key.len() > 4096 {
        return Err("非法的进度 key".to_string());
    }
    if !position.is_finite() || position < 0.0 || !duration.is_finite() || duration < 0.0 {
        return Err("非法的播放位置参数".to_string());
    }

    let mut guard = state.entries.lock().map_err(|_| "进度锁已损坏".to_string())?;
    guard.insert(
        key,
        ProgressEntry {
            position,
            duration,
            updated_at: now_millis(),
        },
    );
    state.persist_locked(&guard)
}

#[tauri::command]
pub fn get_progress_info(state: tauri::State<'_, ProgressState>) -> ProgressInfo {
    let count = state.entries.lock().map(|m| m.len()).unwrap_or(0);
    ProgressInfo {
        path: state.file_path.to_string_lossy().into_owned(),
        count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_and_reloads_json() {
        let dir = std::env::temp_dir().join(format!(
            "lvp-progress-test-{}-{}",
            std::process::id(),
            now_millis()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("playback_progress.json");

        {
            let st = ProgressState::load(dir.clone());
            st.entries.lock().unwrap().insert(
                "test-key".to_string(),
                ProgressEntry { position: 42.5, duration: 100.0, updated_at: 1 },
            );
            st.persist_locked(&st.entries.lock().unwrap()).unwrap();
        }

        let raw = fs::read_to_string(&path).unwrap();
        let parsed: ProgressFile = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.items.get("test-key").unwrap().position, 42.5);

        fs::remove_dir_all(&dir).unwrap();
    }
}
