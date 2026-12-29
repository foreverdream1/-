//! Tauri 后端入口。
//! 职责严格收敛为桌面增强能力：
//!  1. 用户指定文件的元数据检查 + asset 协议运行时授权
//!  2. 用户指定目录的扫描与同名同目录字幕匹配
//!  3. 字幕文件读取与编码识别（UTF-8 / UTF-16 / GB18030）
//!  4. 播放进度的本地 JSON 文件持久化
//!  5. 播放列表的本地 JSON 持久化与跨重启恢复（含 asset 重新授权、同名匹配字幕刷新）
//! 不包含任何播放逻辑，播放控制全部在前端完成。

mod library;
mod progress;
mod scanner;
mod subtitle;

use tauri::Manager;

/// 打开 Windows 11 设置 -> 应用 -> 默认应用中本播放器的专属页面（官方 ms-settings 深链接）。
/// 说明：Windows 11 的 UserChoice 受内核驱动 UCPD.sys 保护且带哈希校验，必须由用户在设置界面确认修改。
#[tauri::command]
fn open_default_player_settings() -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg("ms-settings:defaultapps?registeredAppUser=LocalVideoPlayer")
        .spawn()
        .map_err(|e| format!("无法打开系统默认应用设置：{e}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 应用专属数据目录（Windows 通常为 %APPDATA%\com.dapi.localplayer）
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法定位应用数据目录：{e}"))?;

            app.manage(progress::ProgressState::load(app_data_dir.clone()));
            app.manage(library::PlaylistState::load(app_data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scanner::inspect_video_paths,
            scanner::get_startup_videos,
            scanner::scan_directory,
            subtitle::read_subtitle,
            progress::load_progress,
            progress::save_progress,
            progress::get_progress_info,
            library::save_playlist,
            library::load_playlist,
            open_default_player_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
