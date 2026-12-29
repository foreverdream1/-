// 发布为 Windows GUI 程序时不弹出额外黑色控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    local_video_player_lib::run();
}
