/**
 * bridge.js — 运行环境判断 + Tauri IPC 唯一入口
 *
 * 前端所有代码都通过 PlayerBridge 判断/调用桌面能力：
 *  - isTauri === false（浏览器）：绝不调用任何 Rust IPC，只用 Web API。
 *  - isTauri === true（桌面）：文件对话框、目录扫描、字幕读取、JSON 进度读写全部走 IPC。
 *
 * 依赖 tauri.conf.json 中 `app.withGlobalTauri: true`，因此无需打包器、无需 npm 前端运行时依赖。
 */
(function (global) {
  'use strict';

  const VIDEO_EXTENSIONS = [
    'mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov', 'mkv', 'avi', 'flv', 'wmv',
    'ts', 'm2ts', 'mts', 'mpg', 'mpeg', '3gp', '3g2', 'vob', 'f4v'
  ];

  const tauriGlobal = global.__TAURI__ || null;
  const tauriInternals = global.__TAURI_INTERNALS__ || null;

  const isTauri = Boolean(
    (tauriInternals && typeof tauriInternals.invoke === 'function') ||
    (tauriGlobal && tauriGlobal.core && typeof tauriGlobal.core.invoke === 'function')
  );

  function assertTauri() {
    if (!isTauri) throw new Error('当前不是 Tauri 环境，禁止调用桌面 IPC');
  }

  /** 统一 invoke：优先 window.__TAURI__.core.invoke，回退底层 internals */
  function invoke(cmd, args) {
    assertTauri();
    if (tauriGlobal && tauriGlobal.core && typeof tauriGlobal.core.invoke === 'function') {
      return tauriGlobal.core.invoke(cmd, args || {});
    }
    return tauriInternals.invoke(cmd, args || {});
  }

  /** 原生文件/目录选择框：优先插件全局 API，回退原始 plugin:dialog|open 命令 */
  async function openDialog(options) {
    assertTauri();
    if (tauriGlobal && tauriGlobal.dialog && typeof tauriGlobal.dialog.open === 'function') {
      return tauriGlobal.dialog.open(options);
    }
    return invoke('plugin:dialog|open', { options: options });
  }

  /** 本地绝对路径 -> WebView 可播放的 asset URL（支持 HTTP Range 分段读取，适合大视频拖动） */
  function toAssetUrl(filePath) {
    assertTauri();
    if (tauriGlobal && tauriGlobal.core && typeof tauriGlobal.core.convertFileSrc === 'function') {
      return tauriGlobal.core.convertFileSrc(filePath);
    }
    if (typeof tauriInternals.convertFileSrc === 'function') {
      return tauriInternals.convertFileSrc(filePath);
    }
    throw new Error('当前 Tauri 环境缺少 convertFileSrc（请确认 withGlobalTauri 已开启）');
  }

  /** 把 dialog 返回值统一成数组（用户取消返回 []） */
  function normalizePaths(selected) {
    if (!selected) return [];
    return Array.isArray(selected) ? selected.filter(Boolean) : [selected];
  }

  /** 桌面：多选视频文件并由 Rust 检查扩展名、补全同名匹配字幕 */
  async function pickVideosDesktop() {
    const selected = await openDialog({
      multiple: true,
      directory: false,
      title: '选择本地视频（可多选）',
      filters: [{ name: '视频文件', extensions: VIDEO_EXTENSIONS }]
    });
    const paths = normalizePaths(selected);
    if (paths.length === 0) return [];
    return invoke('inspect_video_paths', { paths: paths });
  }

  /** 桌面：选择目录，Rust 负责扫描目录内视频并匹配同名字幕 */
  async function pickAndScanDirectoryDesktop(recursive) {
    const selected = await openDialog({
      multiple: false,
      directory: true,
      title: '选择要导入的视频目录'
    });
    const dirs = normalizePaths(selected);
    if (dirs.length === 0) return null;
    return invoke('scan_directory', { dirPath: dirs[0], recursive: Boolean(recursive) });
  }

  /** 桌面：读取字幕文本（Rust 侧完成 UTF-8 / GB18030 解码与扩展名/大小校验） */
  async function readSubtitleDesktop(subtitlePath) {
    return invoke('read_subtitle', { path: subtitlePath });
  }

  /** 桌面：读取上次持久化的播放列表（Rust 自动过滤失效文件、刷新字幕与授权） */
  async function loadPlaylistDesktop() {
    return invoke('load_playlist');
  }

  /** 桌面：立即持久化播放列表到最后写入的本地 playlist.json */
  async function savePlaylistDesktop(records, lastPlayedPath) {
    return invoke('save_playlist', { items: records || [], lastPlayedPath: lastPlayedPath || null });
  }

  /** 桌面：调用官方 ms-settings 深链接打开本播放器的默认应用设置页 */
  async function openDefaultPlayerSettingsDesktop() {
    return invoke('open_default_player_settings');
  }

  /** 桌面：获取启动命令行传入的视频文件（用于文件关联双击直接播放） */
  async function getStartupVideosDesktop() {
    return invoke('get_startup_videos');
  }

  /** 桌面：手动选择字幕文件并读取 */
  async function pickSubtitleDesktop() {
    const selected = await openDialog({
      multiple: false,
      directory: false,
      title: '选择字幕文件',
      filters: [{ name: 'WebVTT / SRT 字幕', extensions: ['vtt', 'srt'] }]
    });
    const paths = normalizePaths(selected);
    if (paths.length === 0) return null;
    return readSubtitleDesktop(paths[0]);
  }

  global.PlayerBridge = {
    isTauri: isTauri,
    VIDEO_EXTENSIONS: VIDEO_EXTENSIONS,
    invoke: invoke,
    toAssetUrl: toAssetUrl,
    pickVideosDesktop: pickVideosDesktop,
    pickAndScanDirectoryDesktop: pickAndScanDirectoryDesktop,
    readSubtitleDesktop: readSubtitleDesktop,
    pickSubtitleDesktop: pickSubtitleDesktop,
    loadPlaylistDesktop: loadPlaylistDesktop,
    savePlaylistDesktop: savePlaylistDesktop,
    getStartupVideosDesktop: getStartupVideosDesktop,
    openDefaultPlayerSettingsDesktop: openDefaultPlayerSettingsDesktop
  };
})(window);
