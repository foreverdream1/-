<div align="center">

# 🎬 本地视频播放器

**一套前端代码，同时跑在浏览器与 Windows 桌面（Tauri 2 + Rust）**

基于 Web 原生 `<video>` 解码，原画输出、零转码、零联网、无构建步骤。

![Tauri](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-stable%20MSVC-000000?logo=rust&logoColor=white)
![Frontend](https://img.shields.io/badge/Frontend-Vanilla%20HTML%2FCSS%2FJS-F7DF1E?logo=javascript&logoColor=black)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D4?logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

[快速开始](#-快速开始) · [功能对比](#-双模式功能对比) · [快捷键](#-快捷键) · [格式支持](#-格式与字幕支持) · [进阶文档](#-进阶文档)

</div>

---

## ✨ 亮点特性

- **双模式复用**：`web/index.html` 双击即可在 Chrome / Edge 运行，也可作为 Tauri 界面打包为桌面程序。
- **原画播放**：原生 `<video>` 直接解码本地文件，不压缩分辨率、不重编码；asset 协议支持 Range 拖动。
- **播放列表记忆**：桌面端自动保存列表、手动字幕与最后播放项，重启秒级恢复；浏览器端提供一键重选恢复顺序。
- **智能字幕**：自动匹配同目录同名 `.vtt` / `.srt`，支持 GBK / UTF-8 / UTF-16 编码识别，SRT 自动转 WebVTT 原生渲染。
- **默认播放器**：NSIS 安装自动注册 19 种视频格式关联，支持双击视频直接播放，内置一键跳转系统默认设置。
- **安全克制**：只读取用户在对话框主动选择的文件/目录，绝不扫描全盘；`assetProtocol.scope` 默认 `[]`，按文件动态授权。

## ⚖️ 双模式功能对比

| 功能 | 浏览器模式 | Tauri 桌面模式 |
| :--- | :---: | :---: |
| 播放 / 暂停 / 上下集 / 全屏 / 进度拖动 | ✅ | ✅ |
| 音量调节、倍速 `0.5x ~ 3x`（步长 `0.25`） | ✅ | ✅ |
| 多选导入视频、列表筛选与去重、自然排序 | ✅ | ✅ |
| 手动加载 `.srt` / `.vtt` 字幕 | ✅ | ✅（原生对话框 + Rust 解码） |
| 进度持久化 | IndexedDB | 本地 JSON（原子写入 + 损坏备份） |
| 播放列表跨重启保存 | ⚠️ 记录清单，一键重选恢复顺序 | ✅ 全自动恢复列表/字幕/进度 |
| 目录批量导入（可选递归） | ❌ 沙箱限制 | ✅ |
| 自动匹配同名字幕 | ❌ 沙箱限制 | ✅ `.vtt` 优先于 `.srt` |
| 双击文件关联直接播放 | ❌ | ✅ |

> 数据存放位置（桌面端，不受清缓存影响）：
> `%APPDATA%\com.dapi.localplayer\playback_progress.json` 与 `playlist.json`

---

## 🚀 快速开始

### 1. 网页版（零依赖）

直接用现代浏览器打开：

```text
web/index.html
```

无需安装 Node 或 Rust。推荐最新版 Chrome / Edge。浏览器不支持的功能按钮会自动禁用并在右侧提示。

### 2. 桌面版（开发环境）

仅需准备三件套：

| 依赖 | 说明 |
| :--- | :--- |
| [Visual Studio 2022 Build Tools](https://visualstudio.microsoft.com/downloads/) | 勾选 **“使用 C++ 的桌面开发”**（含 MSVC v143 与 Windows SDK） |
| [Rustup](https://rustup.rs/) | 默认工具链选 `stable-x86_64-pc-windows-msvc` |
| [Node.js LTS](https://nodejs.org/) + WebView2 | Node ≥ 18；WebView2 Win11 已内置 |

```bash
npm install          # 安装 Tauri CLI（开发依赖）
npm run tauri dev    # 开发预览：改前端自动刷新，改 Rust 自动重编译
cargo test --manifest-path src-tauri/Cargo.toml   # 运行 Rust 单元测试
```

### 3. 打包 Windows 安装包

```bash
npm run tauri build
```

产物位置（首次打包会自动缓存 WiX/NSIS 工具到 `%LOCALAPPDATA%\tauri`）：

| 产物 | 路径 | 说明 |
| :--- | :--- | :--- |
| **NSIS 安装包（推荐）** | `src-tauri/target/release/bundle/nsis/本地视频播放器_0.1.0_x64-setup.exe` | 自动注册文件类型与默认应用列表 |
| 绿色单文件 | `src-tauri/target/release/local-video-player.exe` | 直接运行，不执行关联注册钩子 |

---

## 🖥️ 设为默认视频播放器

安装版已内置文件关联钩子（`src-tauri/windows/installer-hooks.nsh`），**无需手动改注册表**：

1. 打开播放器，点击右侧 **「设为默认视频播放器」** 按钮（或直接运行下面的命令）：
   ```powershell
   explorer.exe "ms-settings:defaultapps?registeredAppUser=LocalVideoPlayer"
   ```
2. 在打开的系统专属设置页点击 **「设置默认文件类型」**，即可一键接管支持的视频格式。

此后双击本地视频即可唤起本播放器：文件会自动并入已保存的列表并立即播放。

> **为什么不在安装时直接改默认项？**
> Windows 11 的默认应用关联受内核驱动 `UCPD.sys` 与 `UserChoiceLatest` 哈希轮换保护，任何应用静默改写都会被系统忽略或重置。由系统设置页确认是唯一官方可靠的方式。卸载本软件时，所有注册的 ProgID 与 Capabilities 会自动清理。

---

## ⌨️ 快捷键

| 按键 | 功能 | 按键 | 功能 |
| :--- | :--- | :--- | :--- |
| `Space` / 单击画面 | 播放 / 暂停 | `↑` / `↓` | 音量 ±5% |
| `←` / `→` | 快退 / 快进 5 秒 | `M` | 静音切换 |
| 双击画面 / `F` | 全屏切换 | `Esc` | 退出全屏 |

## 🎞️ 格式与字幕支持

**能导入列表 ≠ 一定能解码**——播放能力取决于系统 WebView2 / 浏览器内核，**原画直解、不做转码**。

| 格式 | 支持情况 |
| :--- | :--- |
| MP4 / M4V（H.264 + AAC） | ✅ **最推荐**，兼容性最好 |
| WebM（VP8 / VP9）、MOV（H.264） | ✅ 支持 |
| H.265 / HEVC | ⚠️ 取决于系统是否安装 HEVC 扩展 |
| MKV（H.264/AAC） | ⚠️ 部分可播，多音轨/特殊封装不稳定 |
| AVI / FLV / RMVB / WMV | ❌ 原生 `<video>` 不支持 |

**字幕规则**：
- 支持 `.vtt` 原生加载；`.srt` 在内存中转为 WebVTT 后仍由原生 `<track>` 渲染。
- 编码自动识别 UTF-8（含 BOM）、UTF-16、GB18030/GBK（ANSI 中文不乱码）。
- 自动匹配仅找**同目录、文件名主干严格相同**的 `.vtt`（优先）或 `.srt`；手动指定字幕优先。
- 不支持 ASS/SSA 特效字幕、PGS 图形字幕、容器内嵌软字幕轨、`Subs/` 子目录或 `name.zh.srt` 后缀匹配。

---

## 📂 项目结构

```text
├── package.json                  # npm 脚本与 @tauri-apps/cli
├── web/                          # 纯原生前端（无框架、无 ES Module、无 fetch，file:// 直开不被 CORS 拦截）
│   ├── index.html                # 页面结构
│   ├── styles.css                # 暗色简洁 UI，适配普通窗口与全屏
│   └── js/
│       ├── app.js                # 播放逻辑、列表、字幕挂载、进度保存、快捷键
│       ├── bridge.js             # isTauri 环境判断 + 唯一 IPC 入口
│       ├── storage.js            # IndexedDB / JSON 进度双实现
│       └── subtitle.js           # 字幕解码与 SRT -> WebVTT 转换
└── src-tauri/
    ├── tauri.conf.json           # 窗口、CSP、assetProtocol、NSIS installerHooks 配置
    ├── capabilities/default.json # 最小权限（core:default + dialog:allow-open）
    ├── windows/installer-hooks.nsh # NSIS 文件关联注册与卸载清理钩子
    └── src/
        ├── lib.rs                # 插件注册与 IPC 命令挂载
        ├── scanner.rs            # 目录扫描、字幕匹配、asset 按文件授权、启动参数解析
        ├── subtitle.rs           # 字幕读取与 GBK 编码回退
        ├── progress.rs           # 进度 JSON 原子读写（Mutex + rename）
        └── library.rs            # 播放列表 playlist.json 持久化与跨重启恢复
```

---

## 📚 进阶文档

<details>
<summary><b>展开：IPC 接口一览</b></summary>

前端所有桌面能力统一经 `web/js/bridge.js` 调用（非 Tauri 环境绝不触发 IPC）：

| 命令 | 作用 |
| :--- | :--- |
| `inspect_video_paths` | 检查多选视频路径、批量匹配字幕并授权 asset 播放 |
| `scan_directory` | 扫描指定目录（可选递归，深度 ≤8、上限 5000，跳过符号链接与隐藏目录） |
| `read_subtitle` | 读取 `.srt` / `.vtt`（≤20MB），UTF 失败后回退 GB18030 |
| `load_progress` / `save_progress` / `get_progress_info` | 进度 JSON 的读取、原子合并写入与文件信息查询 |
| `save_playlist` / `load_playlist` | 播放列表原子落盘与恢复（自动剔除已删除文件并重新授权 asset） |
| `get_startup_videos` | 解析双击文件关联传入的命令行视频参数 |
| `open_default_player_settings` | 跳转 Windows 默认应用专属设置页 |

</details>

<details>
<summary><b>展开：已知局限与扩展方向</b></summary>

- **局限**：不支持多音轨切换；文件移动/改名后旧进度 key 失效（桌面列表按绝对路径匹配）；异常强杀进程最多丢失最近 5 秒进度（平时每 5 秒节流保存，暂停/切集/关窗立即保存）。
- **扩展方向**：接入 libmpv/FFmpeg 解码内核以支持 MKV/ASS/多音轨；用 `tauri-plugin-store` 存用户偏好；支持 `Subs/` 子目录与语言后缀匹配、画中画与字幕样式自定义。

</details>

<details>
<summary><b>展开：二次开发与安全约定</b></summary>

- **新增视频扩展名**需同步修改 3 处：`web/js/bridge.js` 的 `VIDEO_EXTENSIONS`、`web/js/app.js` 的 `VIDEO_EXT_RE`、`src-tauri/src/scanner.rs` 的 `VIDEO_EXTENSIONS`（及 `web/index.html` 的 `accept`）。
- **新增 IPC**：Rust 写 `#[tauri::command]` 并在 `lib.rs` 的 `generate_handler!` 注册，前端只在 `bridge.js` 封装。
- **安全红线**：不要把 `assetProtocol.scope` 改为 `["**/*"]`；目录扫描必须基于用户对话框选择的路径；文件名一律用 `.textContent` 渲染防 XSS。
- **国内网络加速**：Cargo 可在 `~/.cargo/config.toml` 配置 `rsproxy` sparse 镜像；npm 可用 `--registry=https://registry.npmmirror.com`；代理导致 crates 超时时临时设置 `NO_PROXY=*`。

</details>

---

## 📄 License

本项目基于 [MIT License](LICENSE) 开源。
