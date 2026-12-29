# 本地视频播放器（Tauri 2 + Rust + 原生 HTML/CSS/JS）

一套代码同时支持两种运行方式：

- **浏览器模式**：直接双击 `web/index.html` 即可在现代浏览器运行，零构建、零 npm 运行时依赖。
- **Tauri 桌面模式**：同一套 `web/` 页面作为 WebView2 前端，通过 Tauri IPC 解锁目录扫描、同名自动字幕、JSON 文件进度持久化。

视频解码与字幕渲染统一使用 Web 原生 `<video>` 与 `<track>`：原画输出、不转码、不压缩分辨率、不联网。前端使用**经典 `<script src="...">` 而非 ES Module**，也没有 `fetch()` 请求，因此 `file://` 协议下不会被浏览器 CORS 拦截。

---

## 1. 目录结构与职责划分

```text
tauri-video-player/
├── package.json                     # npm 脚本（dev / build）与 @tauri-apps/cli 开发依赖
├── README.md                        # 本文档
├── web/                             # 前端目录（Tauri frontendDist 也指向这里）
│   ├── index.html                   # 页面结构：播放器、控制栏、环境提示、导入区、播放列表
│   ├── styles.css                   # 简洁暗色样式；普通窗口 / 窄屏 / :fullscreen 全屏适配
│   └── js/
│       ├── subtitle.js              # 字幕解码（UTF-8/UTF-16/GB18030）、SRT -> WebVTT 转换
│       ├── bridge.js                # 环境判断（isTauri）+ 唯一 Tauri IPC 入口 PlayerBridge
│       ├── storage.js               # ProgressStore：浏览器 IndexedDB / 桌面 IPC JSON 双实现
│       └── app.js                   # 播放逻辑、UI、播放列表、切集、字幕挂载、进度保存时机、快捷键
└── src-tauri/
    ├── Cargo.toml                   # tauri 2（protocol-asset）、dialog 插件、serde、encoding_rs
    ├── build.rs                     # tauri_build::build()
    ├── tauri.conf.json              # 窗口、frontendDist、withGlobalTauri、assetProtocol、CSP、打包图标
    ├── capabilities/
    │   └── default.json             # 最小权限：core:default + dialog:allow-open
    ├── icons/                       # icon.ico 与多尺寸 PNG（已生成，可直接打包）
    └── src/
        ├── main.rs                  # Windows GUI 入口（release 不弹控制台）
        ├── lib.rs                   # 注册 dialog 插件、初始化 ProgressState、挂载 IPC 命令
        ├── scanner.rs               # 目录扫描、视频元数据、同名同目录字幕匹配、asset 白名单授权
        ├── subtitle.rs              # 字幕文件读取（限 .srt/.vtt、20MB 上限、编码回退）
        ├── progress.rs              # 进度 JSON 读写（Mutex 串行化 + 临时文件 rename 原子替换 + 损坏备份）
        └── library.rs               # 播放列表 playlist.json 持久化与跨重启恢复（失效过滤、重新授权、刷新字幕）
```

**职责边界**

| 层 | 负责内容 | 明确不做的事 |
|---|---|---|
| 前端（`web/`） | `<video>` 播放/暂停/切集/全屏/倍速/音量/拖动、列表管理与筛选去重、字幕转 VTT 与 `<track>` 挂载、进度保存触发时机 | 桌面模式不直接用 `<input type=file>` 或 fs API 读写磁盘；非 Tauri 环境绝不调用 IPC |
| Rust（`src-tauri/src/`） | 原生文件对话框配套的路径检查、目录扫描、同名匹配字幕、字幕解码、JSON 进度落盘、asset 运行时授权 | 不做播放状态机、不主动扫全盘、不修改/删除用户的视频文件 |

---

## 2. 依赖安装步骤（Windows 10/11）

要跑 **Tauri 桌面模式** 需要以下三件套（仅浏览器模式什么都不用装）：

### 2.1 Microsoft Edge WebView2 Runtime

- Windows 11 默认已内置。没有的话安装 **Evergreen Standalone Installer**：
  微软官方页面 <https://developer.microsoft.com/microsoft-edge/webview2/>

### 2.2 Visual Studio 2022 Build Tools（MSVC C++ 编译环境）

Rust MSVC 工具链编译 Tauri/Wry 必须要有 MSVC 链接器与 Windows SDK（仅有 MinGW gcc 不够）：

1. 安装 [Visual Studio 2022 Build Tools](https://visualstudio.microsoft.com/zh-hans/downloads/)（或完整 VS2022 Community）。
2. 在安装器中勾选工作负载：**“使用 C++ 的桌面开发”**，确保包含：
   - MSVC v143 C++ x64/x86 生成工具
   - Windows 10 SDK（或 Windows 11 SDK）
3. 也可用 winget 安装：
   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools
   ```
   安装后打开 Visual Studio Installer → 修改 → 勾选“使用 C++ 的桌面开发”。

### 2.3 Rust（stable MSVC 工具链）

任选一种安装方式：

```powershell
# 方式 A：rustup 官方安装器
winget install Rustlang.Rustup

# 方式 B：官网 rustup-init.exe
# https://rustup.rs/
```

安装后**重开终端**（刷新 PATH），确认默认工具链为 MSVC：

```powershell
rustc --version
cargo --version
rustup default stable-x86_64-pc-windows-msvc
```

### 2.4 Node.js 与项目依赖

- 安装 Node.js LTS（推荐 20 或 22，`node -v` >= 18 即可）。
- 进入项目根目录安装 Tauri CLI（这是纯开发依赖，前端网页本身不依赖任何 npm 包）：

```powershell
cd tauri-video-player
npm install
```

> 首次执行 `tauri dev` / `tauri build` 时 Cargo 会从 crates.io 下载依赖、npm/CLI 也会准备打包工具，请保持网络畅通。
>
> **国内网络加速提示（本机已配置好 Cargo 镜像）**：
> - 本机 Cargo 已在 `C:\Users\16380\.cargo\config.toml` 配置了字节跳动 `rsproxy` sparse 镜像（加速 crate 索引与包下载）。
> - 若本机存在 `127.0.0.1` 形式的系统/HTTP 代理导致 Cargo 连接镜像超时，执行命令前临时加 `NO_PROXY=*`（PowerShell: `$env:NO_PROXY="*"`）让 Cargo 对镜像直连，**不影响你的全局代理设置**。
> - npm 下载慢时可用：`npm install --registry=https://registry.npmmirror.com`。
> - `tauri build` 下载 GitHub 上的 WiX/NSIS 很慢时，支持环境变量 `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` 指定镜像地址；本机已经缓存好工具包，重新打包不需要再下载。

---

## 3. 运行、调试与打包命令

### 3.1 直接在浏览器打开网页版

直接双击：

```text
tauri-video-player/web/index.html
```

推荐浏览器：最新版 Chrome、Edge（内核新、WebVTT 与编码兼容性最好）。

> 可选方式（非必需）：若某些浏览器对 `file://` 下的 IndexedDB 有额外隐私限制（如极严格的隐私模式），可在 `web/` 目录起一个静态服务器后访问 `http://localhost:8000`，此时仍是同一个浏览器模式：
> ```powershell
> npx --yes serve web -l 8080
> # 或已装 Python 时：python -m http.server 8080 -d web
> ```

浏览器模式边界（页面右上角与右侧提示卡也会显示）：

- 可用：多选导入本地视频、手动加载字幕、播放/暂停/上下集/全屏、音量、倍速、IndexedDB 记忆进度。
- 不可用（按钮已禁用/灰显）：自动扫描文件夹、批量导入整个目录、自动匹配同名同目录字幕、JSON 文件持久化。

### 3.2 启动 Tauri 开发预览

在项目根目录执行：

```powershell
npm run tauri dev
# 等价：npm run dev
```

说明：

- `tauri.conf.json` 里**没有配置 `devUrl` 和 `beforeDevCommand`**，Tauri CLI 会直接以内置静态服务器加载 `web/`。
- 修改 `web/` 下的 HTML/CSS/JS 后页面自动刷新；修改 Rust 代码会自动重编译并重启桌面窗口。
- 也可在 `src-tauri/` 下直接跑 Rust 单元测试（测试字幕 GBK 解码、目录/字幕优先级匹配、JSON 落盘回读）：
  ```powershell
  cd src-tauri
  cargo test
  ```

### 3.3 打包 Windows 程序

在项目根目录执行：

```powershell
npm run tauri build
# 等价：npm run build
```

打包产物位置：

| 产物 | 路径 | 用途 |
|---|---|---|
| NSIS 安装包（推荐，默认唯一打包目标 `targets: ["nsis"]`） | `src-tauri/target/release/bundle/nsis/本地视频播放器_0.1.0_x64-setup.exe` | 含完整文件关联与默认应用注册钩子（`windows/installer-hooks.nsh`） |
| 单文件绿色可执行文件 | `src-tauri/target/release/local-video-player.exe` | 直接运行（注意：绿色版不执行 NSIS 钩子，因此不会自动注册默认播放器列表；需要双击/默认关联请用 NSIS 安装） |

> MSI 与文件关联说明：默认打包目标设为 NSIS 是因为本项目的 ProgID / Capabilities 注册通过 NSIS `installerHooks` 钩子实现，旧 MSI 不执行该钩子。若执行 `npx tauri build --bundles msi` 额外生成 MSI，MSI 不含这套钩子，默认应用列表里可能找不到本播放器。

只想要 NSIS 跳过 WiX 下载，可以执行：

```powershell
npx tauri build --bundles nsis
```

> 实测踩坑说明：MSI 默认语言 `en-US` 使用代码页 1252，遇到中文 `productName` 会报 WiX `LGHT0311` 错误。本项目的 `tauri.conf.json` 已设置 `bundle.windows.wix.language: "zh-CN"`（代码页 936），因此中文名 MSI 可直接打包通过。WiX / NSIS 工具首次打包会下载到 `%LOCALAPPDATA%\tauri` 缓存，之后再次打包不再联网下载。

### 3.4 设为默认视频播放器与文件关联打开

- **安装即注册文件类型（NSIS）**：`bundle.windows.nsis.installerHooks` 指向 `src-tauri/windows/installer-hooks.nsh`，安装时会在 `SHCTX`（当前用户安装为 `HKCU`）写入：
  - 19 个 `LocalVideoPlayer.<ext>` ProgID 及 `shell\open\command = "<exe>" "%1"`；
  - 各扩展名 `OpenWithProgids`（右键“打开方式”列表里出现本播放器）；
  - `Software\LocalVideoPlayer\Capabilities` + `Software\RegisteredApplications`（Windows 11 设置“默认应用”列表中可见并可一键设置）；
  - 卸载时自动清理上述全部注册项，不影响其他播放器的 `ProgId`。
- **双击视频直接播放**：新增 IPC `get_startup_videos`，程序启动时解析命令行参数里的本地视频路径（过滤非视频/不存在/重复），自动并入列表（已在列表则去重）并立即播放第一个双击的文件，同时保留原有的 13 个或其他已持久化视频列表。从普通快捷方式启动不带参数时仍恢复上次列表并暂停在原进度。
- **如何设为默认（Windows 11 限制说明）**：
  - Windows 11 的 `UserChoice` 键受**内核驱动 `UCPD.sys`** 保护，且 Win11 新版本开启了 **`AppDefaultHashRotation`（`UserChoiceLatest`）哈希轮换保护**。手写注册表会被系统忽略，免费版 `SetUserFTA 1.8.4` 也明确不支持该特性。
  - 因此使用**官方深链接**跳转设置页：点击播放器右侧的 **“设为默认视频播放器”** 按钮（或执行 `explorer.exe "ms-settings:defaultapps?registeredAppUser=LocalVideoPlayer"`），在打开的“本地视频播放器”默认应用专属页里点击 **“设置默认文件类型”** 按钮（或逐个把 `.mp4` 等格式选为本播放器）即可，由 Windows 原生写入合法哈希。
  - 排查提示：在开启了 `UserChoiceLatest` 的 Windows 11（如 26200 构建）上，当前生效的默认项存放在 `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\<ext>\UserChoiceLatest\ProgId` 下的 `ProgId` 值中，**旧的 `...\UserChoice` 键只是历史残留**，查看默认归属时不要只看旧键。本机已在真实环境验证：点击“设置默认文件类型”后 Shell 默认打开 `.mp4` 会唤起本播放器并解码播放。

---

## 4. 桌面增强实现要点与 IPC 接口

### 4.1 本地视频如何被 `<video>` 播放（asset 协议最小授权）

- `tauri.conf.json` 开启 `app.security.assetProtocol.enable: true`，但静态 `scope` 设为 `[]`（默认不允许任何路径）。
- 前端拿到用户选择/目录扫描返回的视频绝对路径后，用 `window.__TAURI__.core.convertFileSrc(path)` 转成 WebView 可加载的 URL。
- Rust 在 `inspect_video_paths` 与 `scan_directory` 中，**只对确认扩展名为视频、且真实存在的文件**调用 `app.asset_protocol_scope().allow_file(path)` 加入运行时白名单。
- 这样避免了在配置中写 `"**/*"` 放开整块磁盘，同时 Tauri 自带 asset 协议支持 HTTP Range 分段请求（大视频拖动进度条无需整文件下载进内存）。
- 授权随进程重启重置：重启后重新导入文件/目录会再次授权（不在后台偷偷持久化扫描历史目录）。

### 4.2 自定义 IPC 命令（Rust → 前端 `invoke`）

| 命令 | 参数（JS camelCase） | 返回 | 说明 |
|---|---|---|---|
| `inspect_video_paths` | `{ paths: string[] }` | `VideoEntry[]` | 过滤视频扩展名与存在的文件，按父目录批量匹配同名字幕并授权播放 |
| `scan_directory` | `{ dirPath: string, recursive: boolean }` | `{ videos: VideoEntry[], scannedDirs, truncated }` | 只扫描指定目录（可选递归，最大深度 8、上限 5000 个，跳过符号链接与隐藏子目录） |
| `read_subtitle` | `{ path: string }` | `{ name, path, text, encoding }` | 限 `.srt/.vtt`、≤20MB；UTF-8（含 BOM/UTF-16 嗅探）失败回退 GB18030 |
| `load_progress` | 无 | `{ [key]: { position, duration, updatedAt } }` | 启动时一次性读出全部 JSON 进度供前端建立索引 |
| `save_progress` | `{ key: string, position: number, duration: number }` | `null` | 在 Mutex 内合并后原子写 JSON 文件 |
| `get_progress_info` | 无 | `{ path: string, count: number }` | 返回进度 JSON 的完整路径与记录条数，显示在界面徽标提示中 |
| `save_playlist` | `{ items: [{ path, manualSubtitlePath }], lastPlayedPath }` | `null` | 原子写入 `playlist.json`（路径规范化、去重、上限 5000 条） |
| `load_playlist` | 无 | `{ videos, manualSubtitles, lastPlayedId, missingCount, filePath }` | 恢复时过滤不存在/非视频文件并写回清理后的列表，按原顺序重新授权 asset 播放与刷新同名匹配字幕 |
| `get_startup_videos` | 无 | `VideoEntry[]` | 读取程序启动命令行参数（双击文件关联传入的 `"%1"`）中的本地视频并授权 |
| `open_default_player_settings` | 无 | `null` | 通过 `explorer.exe` 打开官方深链接 `ms-settings:defaultapps?registeredAppUser=LocalVideoPlayer` |

对话框与字幕匹配规则：

- 对话框调用官方插件 `tauri-plugin-dialog`（全局 `window.__TAURI__.dialog.open`，capabilities 仅授予 `dialog:allow-open`）。
- 同名匹配：严格按**文件名主干（不含扩展名）忽略大小写相等**，与视频在同一目录；`movie.mp4` 只匹配 `movie.vtt` 或 `movie.srt`，**不会**自动匹配 `movie.zh-CN.srt`，也不去 `Subs/` 子目录找；同主干同时存在时优先 `.vtt` 再 `.srt`。
- 手动指定过的字幕优先于自动匹配字幕（当前会话内对应该视频记忆）。

### 4.3 进度持久化对比

| 项目 | 浏览器模式 | Tauri 桌面模式 |
|---|---|---|
| 存储介质 | IndexedDB（库 `local-video-player-db` / 表 `progress`） | 本地 JSON 文件 `%APPDATA%\com.dapi.localplayer\playback_progress.json` |
| 记录 key | `browser:<文件名>\|<字节大小>\|<lastModified>` | 规范化后的完整文件路径（Windows 下小写比较） |
| 保存时机 | 播放中每 5 秒节流保存；暂停、拖动进度、切集、切后台立即保存 | 同左，每次写入用临时文件 + `rename` 替换并 `sync_all`；损坏时自动改名备份为 `.corrupt-*.bak` |
| 恢复方式 | 重选同名同大小同修改时间的文件后自动恢复 | 重新导入/扫描到同路径视频后自动恢复 |
| 特殊情况 | 浏览器禁用 IndexedDB 时降级内存保存并在状态栏警告；清理浏览器数据会丢进度 | 播到 ≥97% 视为已看完从头播；看完触发 `ended` 时把记录归零 |

### 4.4 播放列表跨重启保存与恢复

- **Tauri 桌面模式（全自动）**：
  - 存储文件：`%APPDATA%\com.dapi.localplayer\playlist.json`（与进度 JSON 分开，清理 WebView 缓存不影响）。
  - 保存时机：导入新增、移除单条、清空列表、手动指定字幕时**立即写入**；切换播放项时防抖 300ms 写入 `lastPlayedPath`。页面 `pagehide` 再尽力补写一次，进程被强杀也不丢已保存的列表结构。
  - 恢复内容：下次启动自动恢复**整个列表及顺序**、每项手动指定过的字幕绑定、以及上次选中的视频；同时对选中视频执行原有的进度恢复（从 `playback_progress.json` 读到上次看到的位置）。
  - 启动默认**暂停**在原进度处，不自动外放，点击播放/空格继续。
  - 失效文件处理：若某个文件被移动或删除，恢复时自动跳过并在状态栏提示 `另有 N 个文件已移动/删除未恢复`，同时写回清理后的 `playlist.json`。其余仍存在的视频会在恢复时自动重新加入 `asset` 协议运行时白名单，因此无需重新弹框选文件就能直接播放。
  - 手动点“清空列表”后 `playlist.json` 会写成空数组，重启不会“诈尸”恢复。
- **浏览器模式（受沙箱限制）**：
  - 浏览器的安全策略禁止网页在下次打开时凭本地路径重新读取文件（`<input type="file">` 的 `File` 对象不能跨会话凭空重建），因此列表不会静默自动重开。
  - 前端会在 `localStorage` 保存文件名/指纹清单，下次打开时若列表为空，空白画面中央会出现 **“恢复上次列表（N 个文件，需重新选择）”** 按钮；点击后重新选择这些文件（可以只选回其中一部分、乱序选择），会自动按上次列表的顺序排好并导入。
  - 点“清空列表”会同步清掉这份元数据，不会再提示恢复。

---

## 5. 快捷键

在页面非输入框聚焦时生效：

| 按键 | 功能 |
|---|---|
| `Space` | 播放 / 暂停 |
| `←` / `→` | 快退 / 快进 5 秒 |
| `↑` / `↓` | 音量 +5% / -5% |
| `F` | 全屏切换（播放器容器全屏，自定义控制栏仍可见） |
| `M` | 静音切换 |

其他交互：单击视频画面播放/暂停，双击视频画面全屏切换；列表支持文件名筛选、单条 `×` 移除（不删磁盘文件）、一键清空列表。

---

## 6. 支持格式与已知局限（重要）

### 6.1 视频/容器格式

**能加入列表 ≠ 一定能解码播放**。后端和文件框允许选择的扩展名只是“容器文件类型白名单”，最终能不能播放取决于**当前内核 `<video>` 的解码器**：

| 容器/格式 | 浏览器（Chrome / Edge 新版） | Tauri（WebView2） | 说明 |
|---|---|---|---|
| MP4 / M4V（H.264 + AAC/MP3） | 支持（推荐） | 支持（推荐） | 兼容性最好的组合，进度拖动正常 |
| WebM（VP8 / VP9 / AV1） | 支持 | 支持（AV1 取决于 WebView2 版本/系统解码器） | 推荐 WebM 测试源 |
| MOV（H.264 编码） | 多数支持 | 多数支持 | 若是 ProRes 等特殊编码则无法解码 |
| H.265 / HEVC | 看系统 HEVC 扩展与硬件 | 看系统 HEVC 扩展与硬件 | Windows 需安装 HEVC Video Extensions 或 OEM 预置支持 |
| MKV（内为 H.264/AAC） | 部分可播，兼容性不稳定 | 同浏览器内核 | 内嵌多音轨、特殊封装、字幕轨容易失败 |
| AVI / FLV / WMV / RMVB / 老 MPEG | 基本不支持 | 基本不支持 | `<video>` 原生不支持这些封装，会提示媒体错误 |
| TS / M2TS / MTS | 支持有限 | 支持有限 | 蓝光原盘封装通常不可直接播 |

画质与播放机制：

- `<video>` **直接解码本地原始文件，没有任何转码、重编码、分辨率压缩**；CSS `object-fit: contain` 只改变显示窗口中的缩放比例，不改变输出源画质（点击全屏也是原码流全屏解码）。
- 不支持倍速自定义音频处理算法，变速变调由浏览器默认策略处理（默认保持音调）。

### 6.2 字幕格式

- `<track>` 原生只接受 **WebVTT（`.vtt`）**。本项目为了可用性，对 `.srt` 做了**内存文本转换**后仍以 `<track>` 原生渲染：
  - 支持 `HH:MM:SS,mmm` 与简写 `MM:SS,mmm`，支持省略序号行。
  - 支持编码：UTF-8（含 BOM）、UTF-16LE/BE（BOM）、GB18030/GBK 回退（国内常见 ANSI 字幕不会乱码）。
  - 会剔除 SRT 定位标签 `{\an8}` 与 `<font ...>` 颜色标签，保留 `<i>` `<b>` `<u>`。
- **不支持**：
  - ASS / SSA 特效字幕（字体、特效、精确位置标签无法用 `<track>` 还原，故不开放导入）。
  - PGS / VobSub 等图形位图字幕。
  - **MKV/MP4 内嵌软字幕轨**：原生 `<video>` 不会把封装内嵌的文本轨完整暴露给外挂 `<track>` 管理，需外挂同名 `.vtt/.srt`。
- 自动匹配只看视频同级目录的严格同名 `.vtt/.srt`，不匹配 `Subs/字幕/` 子目录或 `name.zh.srt` 多语言命名。

### 6.3 其他已知局限

1. **播放列表持久化的边界**：桌面端已支持自动恢复列表；但浏览器端因安全沙箱仍需点“恢复上次列表”并重新选一次文件。桌面端按绝对路径识别，若把磁盘上的视频移动/改名了，该条会被视为失效文件跳过（不自动跟踪重命名）。
2. **多音轨选择**不支持：HTML `<video>` 的音频轨 API 兼容性差，默认播放容器首条音轨。
3. **异常强杀进程**：播放中靠 5 秒节流落盘，若直接任务管理器强杀，最多丢失最近约 5 秒进度；正常暂停/切集/关窗前会立即保存。
4. **文件重命名/移动/修改后**：浏览器指纹（含大小与修改时间）和桌面 key（含路径）都会变化，旧进度不会自动迁移到新 key。

### 6.4 后续扩展方向

- **更强的解码内核**：接入 libmpv（`tauri-plugin-libmpv` 思路或自写 FFI）/ FFmpeg 解码 + OpenGL/D3D 渲染，支持 MKV、RMVB、HEVC 硬解、内嵌音轨/字幕轨选择、ASS 特效字幕。届时 UI 仍可复用，把播放控制抽象成 Player 驱动接口即可。
- **持久化播放列表与应用配置**：用 `tauri-plugin-store` 保存上次导入的目录列表、倍速/音量偏好、自动匹配语言后缀规则。
- **更宽松的同名匹配策略**：支持 `name.zh-Hans.srt`、`name.chs.srt` 等语言后缀优先匹配，以及扫描 `Subs/`、`字幕/` 子目录（均可做成设置开关）。
- **更多播放器体验**：画中画（`requestPictureInPicture`）、外挂字幕样式设置（字号/颜色/位置）、章节预览缩略图、自定义快捷键映射。

---

## 7. 二次修改指引

- **新增/修改可导入的视频扩展名**：
  1. 前端 `web/js/bridge.js` 的 `VIDEO_EXTENSIONS` 和 `web/index.html` 里 `#videoFileInput` 的 `accept`（仅浏览器用）。
  2. 前端 `web/js/app.js` 的 `VIDEO_EXT_RE`。
  3. Rust `src-tauri/src/scanner.rs` 的 `VIDEO_EXTENSIONS` 数组（注意同步修改数组长度字面量）。
- **新增一个 Rust IPC 命令**：
  1. 在 `src-tauri/src/` 对应模块写 `#[tauri::command] pub fn xxx(...)`。
  2. 在 `lib.rs` 的 `tauri::generate_handler![...]` 列表里登记。
  3. 前端只在 `bridge.js` 封装函数，并在调用前走 `PlayerBridge` 的 `isTauri` 分支；不要直接绕过 `bridge.js` 写散落各处的 `invoke`。
- **安全红线保持项**：
  - 不要把 `assetProtocol.scope` 改成 `["**/*"]`；保持运行时按文件 `allow_file` 授权。
  - 不要在 Rust 中新增无参数/任意路径全盘扫描命令；`scan_directory` 的路径必须来自用户在原生对话框中的选择。
  - 列表文件名继续用 `.textContent` 渲染，不要用 `innerHTML` 拼接，防止恶意文件名造成 XSS。

---

## 8. 本仓库交付时的验证状态（全部实测通过）

本项目已在本机（Windows 11）配齐全部工具链，并完成了 **Rust 编译、单元测试、Windows 安装包打包、以及真实 Tauri 桌面进程内的 IPC/播放端到端验证**。

### 8.1 本机工具链最终状态

| 工具 | 版本与路径 | 来源 |
|---|---|---|
| Visual Studio Build Tools 2022 | `17.14.47`（`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools`） | 本次新装 |
| MSVC C++ 编译器与链接器 | `14.44.35207`（`cl.exe` / `link.exe`）+ 捆绑 CMake | 随 VCTools 工作负载安装 |
| Windows SDK | `10.0.22621.0` 与 `10.0.26100.0` | 随安装附带 |
| Rustup / Rust / Cargo | `rustc 1.101.0` / `cargo 1.101.0`（`C:\Users\16380\.cargo\bin`），默认工具链 `stable-x86_64-pc-windows-msvc` | 本次新装（USTC 镜像），`~/.cargo/bin` 已写入用户持久 `PATH` |
| Node.js + npm | 复用 `C:\Program Files\nodejs`：`v24.13.1` + `npm 11.8.0`（另有 WorkBuddy `22.23.4` LTS） | 已有，直接使用 |
| WebView2 Runtime | `159.0.4402.78` | 已有，直接使用 |

### 8.2 Rust 编译与单测结果

- `cargo test`：5 个测试全部通过（新增 `collects_startup_video_paths_filters_and_order` 命令行文件参数解析单测，其余为字幕 GBK、进度 JSON、目录字幕优先级、列表持久化），0 警告。
- 项目已生成 `src-tauri/Cargo.lock` 与根目录 `package-lock.json` 并保留在源码包内，便于锁定依赖版本复现构建。

### 8.3 Windows 打包结果（标准 `npm run tauri build` 零特殊变量复跑通过）

- `src-tauri/target/release/local-video-player.exe`（单文件 release 程序）
- `src-tauri/target/release/bundle/nsis/本地视频播放器_0.1.0_x64-setup.exe`（1.72 MiB，NSIS 安装包）
- `src-tauri/target/release/bundle/msi/本地视频播放器_0.1.0_x64_zh-CN.msi`（2.50 MiB，WiX 中文 MSI）
- WiX 与 NSIS 工具已缓存至 `C:\Users\16380\AppData\Local\tauri`，再次打包无需联网下载。

### 8.4 浏览器模式实测（真实 Chrome，`file://` 直开，无特权放宽参数）

- 模式识别与浏览器沙箱限制提示展示、目录导入/自动字幕按钮禁用；
- 多选导入、`ep2` 在 `ep10` 前自然排序、重复导入去重、原画尺寸输出（960×540）；
- 播放/暂停、上下集边界禁用、列表点击切集、全屏进出；
- 0.5~3x（步长 0.25）倍速与音量滑块；
- 手动 SRT 转 WebVTT 后原生 `<track>` 解析 2 条 cue 并在画面可见渲染；
- 进度写入 IndexedDB，刷新页面重选同一文件自动恢复到 ~4.2s；全程 0 报错。
- 期间修复了测试发现的 2 个前端 bug（SRT `MM:SS` 简写时间戳组索引错误、Tauri 模式下“包含子目录”复选框初始 disabled 未解除）。

### 8.5 真实 Tauri 桌面进程实测（非 mock，直接连编译后的 WebView2 测真实 Rust 后端）

通过 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 开启调试端口并用原生 CDP 连接 `http://tauri.localhost/` 页面，对真实 `local-video-player.exe` 验证全部通过：

1. 页面从 Tauri 生产源加载成功，识别为 Tauri 模式、解锁目录导入与自动字幕按钮，无 CSP 拦截。
2. `get_progress_info` 返回真实路径 `C:\Users\16380\AppData\Roaming\com.dapi.localplayer\playback_progress.json`。
3. `scan_directory` 非递归返回 2 个视频、`ep1` 匹配 `ep1.srt`、`ep2` 不误配；递归扫描找到子目录 `ep3.mp4` 并匹配其目录内的 `ep3.srt`。
4. `read_subtitle` 读取真实 GBK 编码磁盘 SRT，由 Rust `encoding_rs` 回退解码为正确中文（`encoding="gb18030"`）。
5. `inspect_video_paths` 正确过滤非视频与不存在文件。
6. `convertFileSrc` + Rust 动态 `allow_file` 白名单真实播放本地视频成功（960×540），Range 拖动到 `3.5s` 触发 `seeked` 成功（`http://asset.localhost/...`）。
7. `save_progress` 写入后读取 Windows 磁盘上的 `playback_progress.json` 确认包含 `position: 3.5`；刷新页面后 `load_progress` 再次读回该记录。

### 8.6 播放列表持久化专项测试（已通过）

- 浏览器模式 Chrome 实测：导入 3 个视频后刷新 -> 出现“恢复上次列表（3 个文件）”按钮 -> 乱序只选回其中 2 个 -> 按上次顺序恢复为正确序列 -> 清空列表后刷新不再出现恢复按钮。
- 真实 Tauri 进程跨重启测试（进程间 `taskkill` 强杀模拟异常退出）：
  - 第 1 进程：通过真实点击界面导入按钮分两批导入 3 个视频（验证批次追加顺序 `[b, c, a]` 不被重排打乱），手动指定字幕到 `b`，切到 `c` 并记录进度 `3.2s`，确认磁盘 `playlist.json` 已含全部数据；
  - 强杀进程后第 2 进程冷启动：自动恢复 `[b, c, a]` 顺序、自动选中 `c.mp4`、进度停在 `3.20s` 且处于暂停不自动出声，点击播放后正常解码推进到 `3.84s`（asset 授权生效）；切回 `b` 自动挂载之前手动指定的 `custom_manual.srt`；
  - 第 3 进程：把 `a.mp4` 移走后重启，列表只恢复 `[b, c]`，`playlist.json` 同步剔除失效项，且第 2 进程最后一次切集选中项记忆准确。
  - 专项测试中发现并修复：补充通用 `.hidden` 样式（之前只有特定元素有 `.hidden`，按钮加了类不隐藏）、统一 `playlist.json` 字段为 camelCase（并保留旧键别名兼容）。
  - 测试期间对原 AppData 中的用户数据先备份、测试后原样恢复。

> 测试环境备注：自动化测试是在非交互会话（Session 62）中运行的，WebView2 在该特殊会话下需给测试进程加 `--disable-gpu --no-sandbox` 才不会让渲染进程崩溃；这是测试运行环境的限制，**项目默认配置没有关闭沙箱**，你在自己桌面双击运行或 `npm run tauri dev` 时无需添加这些参数。
