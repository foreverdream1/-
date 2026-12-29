/**
 * app.js — 播放器主控制器
 *
 * 职责：播放逻辑、播放列表、UI 状态、字幕挂载、进度保存时机、快捷键。
 * 不直接碰磁盘文件 API：浏览器用 <input type="file"> + File/Blob，桌面端一律走 PlayerBridge (IPC)。
 */
(function (global) {
  'use strict';

  const bridge = global.PlayerBridge;
  const SubUtil = global.SubtitleUtil;
  const $ = (id) => document.getElementById(id);

  const dom = {
    modeBadge: $('modeBadge'),
    storageBadge: $('storageBadge'),
    modeNotice: $('modeNotice'),
    playerShell: $('playerShell'),
    video: $('video'),
    emptyOverlay: $('emptyOverlay'),
    emptyImportBtn: $('emptyImportBtn'),
    seekSlider: $('seekSlider'),
    prevBtn: $('prevBtn'),
    playBtn: $('playBtn'),
    nextBtn: $('nextBtn'),
    currentTime: $('currentTime'),
    duration: $('duration'),
    subtitleToggleBtn: $('subtitleToggleBtn'),
    volumeMuteBtn: $('volumeMuteBtn'),
    volumeSlider: $('volumeSlider'),
    volumeText: $('volumeText'),
    rateSlider: $('rateSlider'),
    rateText: $('rateText'),
    fullscreenBtn: $('fullscreenBtn'),
    statusBar: $('statusBar'),
    importFilesBtn: $('importFilesBtn'),
    loadSubtitleBtn: $('loadSubtitleBtn'),
    importDirBtn: $('importDirBtn'),
    setDefaultAppBtn: $('setDefaultAppBtn'),
    recursiveLabel: $('recursiveLabel'),
    recursiveCheck: $('recursiveCheck'),
    autoSubtitleCheck: $('autoSubtitleCheck'),
    subtitleInfo: $('subtitleInfo'),
    playlistCount: $('playlistCount'),
    clearListBtn: $('clearListBtn'),
    filterInput: $('filterInput'),
    playlist: $('playlist'),
    playlistEmpty: $('playlistEmpty'),
    videoFileInput: $('videoFileInput'),
    subtitleFileInput: $('subtitleFileInput')
  };

  const VIDEO_EXT_RE = /\.(mp4|m4v|webm|ogv|ogg|mov|mkv|avi|flv|wmv|ts|m2ts|mts|mpg|mpeg|3gp|3g2|vob|f4v)$/i;
  const SAVE_INTERVAL_MS = 5000; // 播放中每 5 秒落盘/入库一次，暂停、切集、拖动进度时立即保存

  const state = {
    playlist: [],
    currentIndex: -1,
    progressStore: null,
    isSeeking: false,
    isSwitching: false,
    lastProgressSaveWall: 0,
    trackUrl: null,
    trackLabel: '',
    trackEnabled: false,
    subtitleToken: 0,   // 防止慢速字幕读取覆盖用户后来切换的新视频
    lastVolume: 1,
    filter: '',
    playlistPersistTimer: null,
    restoringPlaylist: false,
    restoreStatusTimer: null,
    browserRestoreOrder: null,
    browserRestoreBtn: null
  };

  // ---------- 通用工具 ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function naturalCompare(a, b) {
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  }

  function isVideoFile(file) {
    return VIDEO_EXT_RE.test(file.name) || (file.type && file.type.indexOf('video/') === 0);
  }

  let statusTimer = null;
  function setStatus(message, isError) {
    // 有更新的状态消息时，取消尚未显示的“已恢复列表”延迟提示，避免覆盖最新提示
    if (state.restoreStatusTimer) {
      clearTimeout(state.restoreStatusTimer);
      state.restoreStatusTimer = null;
    }
    dom.statusBar.textContent = message;
    dom.statusBar.classList.toggle('error', Boolean(isError));
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusTimer = null; }, 100);
  }

  function currentItem() {
    return state.currentIndex >= 0 ? state.playlist[state.currentIndex] || null : null;
  }

  // ---------- 环境与界面初始化 ----------

  function renderModeNotice() {
    dom.modeNotice.textContent = '';
    const box = el('div', 'notice-box' + (bridge.isTauri ? ' ok' : ''));
    const title = el('strong', '', bridge.isTauri ? 'Tauri 桌面模式（全部增强已解锁）' : '浏览器模式（受沙箱限制）');
    const list = el('ul');

    const addItem = (text, isUnavailable) => {
      const li = el('li');
      if (isUnavailable) {
        li.appendChild(el('span', 'tag-off', '不可用：'));
        li.appendChild(document.createTextNode(text));
      } else {
        li.textContent = text;
      }
      list.appendChild(li);
    };

    if (bridge.isTauri) {
      addItem('支持批量导入目录，自动匹配同名 .vtt / .srt 字幕');
      addItem('进度持久化到本地 JSON，清理 WebView 缓存不丢失');
      addItem('手动多选视频、手动加载字幕与全部播放控件可用');
      addItem('安全边界：仅扫描你在系统对话框中主动选择的目录，绝不全盘扫描');
      dom.modeBadge.textContent = 'Tauri 桌面模式';
      dom.modeBadge.classList.remove('badge-browser');
      dom.recursiveCheck.disabled = false;
      dom.recursiveLabel.classList.remove('disabled');
    } else {
      addItem('可用：手动多选视频、手动加载字幕、全部播放控制、IndexedDB 进度记忆');
      addItem('自动扫描文件夹 / 批量导入整个目录（需 Tauri 桌面版）', true);
      addItem('自动匹配同名同目录字幕（浏览器无法读取任意本地目录路径）', true);
      addItem('提示：清理浏览器站点缓存或隐私数据会清除 IndexedDB 进度');
      addItem('列表记忆：重启后浏览器不能直接重开本地文件，但会记住文件名清单，支持一键重选恢复顺序');
      dom.modeBadge.textContent = '浏览器模式';
      dom.modeBadge.classList.add('badge-browser');

      // 明确禁用桌面专属入口
      dom.importDirBtn.disabled = true;
      dom.importDirBtn.title = '浏览器安全沙箱不支持自动扫描目录，请使用 Tauri 桌面模式';
      dom.setDefaultAppBtn.disabled = true;
      dom.setDefaultAppBtn.title = '设置系统默认播放器为桌面模式专属功能，请使用 Tauri 桌面版';
      dom.recursiveCheck.disabled = true;
      dom.recursiveLabel.classList.add('disabled');
      dom.autoSubtitleCheck.checked = false;
      dom.autoSubtitleCheck.disabled = true;
      dom.autoSubtitleCheck.parentElement.classList.add('disabled');
      dom.autoSubtitleCheck.parentElement.title = '自动匹配字幕为 Tauri 桌面模式专属功能';
    }
    box.appendChild(title);
    box.appendChild(list);
    dom.modeNotice.appendChild(box);
  }

  // ---------- 播放列表管理 ----------

  /** 浏览器端文件指纹：文件名 + 大小 + 最后修改时间，重新选择同一文件即可命中进度 */
  function makeBrowserId(file) {
    return `browser:${file.name}|${file.size}|${file.lastModified}`;
  }

  function renderPlaylist() {
    const keyword = state.filter.trim().toLowerCase();
    const prevScrollTop = dom.playlist.scrollTop;
    dom.playlist.textContent = '';

    let visibleCount = 0;
    state.playlist.forEach((item, index) => {
      if (keyword && item.name.toLowerCase().indexOf(keyword) === -1) return;
      visibleCount += 1;

      const li = el('li', 'playlist-item' + (index === state.currentIndex ? ' active' : ''));
      li.dataset.index = String(index);
      li.title = item.path || item.name;

      const main = el('div', 'playlist-item-main');
      main.appendChild(el('div', 'playlist-item-name', item.name));

      const meta = el('div', 'playlist-item-meta');
      const metaParts = [];
      if (formatSize(item.size)) metaParts.push(formatSize(item.size));
      const saved = state.progressStore && state.progressStore.get(item.id);
      if (saved && item.id && saved.position > 5) metaParts.push('上次看到 ' + formatTime(saved.position));
      metaParts.forEach((t) => meta.appendChild(el('span', '', t)));
      if (item.subtitleName || item.manualSubtitleName) {
        meta.appendChild(el('span', 'sub-tag', '字幕: ' + (item.manualSubtitleName || item.subtitleName)));
      }
      main.appendChild(meta);
      li.appendChild(main);

      const removeBtn = el('button', 'item-remove', '×');
      removeBtn.type = 'button';
      removeBtn.title = '从列表移除（不会删除磁盘文件）';
      removeBtn.setAttribute('aria-label', '移除 ' + item.name);
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeItemAt(index);
      });
      li.appendChild(removeBtn);

      li.addEventListener('click', () => {
        if (index !== state.currentIndex) loadVideoAt(index, true);
      });
      dom.playlist.appendChild(li);
    });

    dom.playlistCount.textContent = String(state.playlist.length);
    dom.playlistEmpty.classList.toggle('hidden', visibleCount > 0);
    dom.playlistEmpty.textContent = state.playlist.length === 0 ? '列表为空，请导入本地视频' : '没有匹配筛选条件的视频';
    dom.clearListBtn.disabled = state.playlist.length === 0;
    dom.playlist.scrollTop = prevScrollTop;
    updateNavButtons();
  }

  function updateNavButtons() {
    const hasVideo = state.currentIndex >= 0;
    dom.prevBtn.disabled = !hasVideo || state.currentIndex <= 0;
    dom.nextBtn.disabled = !hasVideo || state.currentIndex >= state.playlist.length - 1;
    dom.seekSlider.disabled = !hasVideo;
    dom.playBtn.disabled = !hasVideo;
    dom.loadSubtitleBtn.disabled = !hasVideo;
    dom.subtitleToggleBtn.disabled = !state.trackUrl;
  }

  // ---------- 播放列表持久化（桌面 JSON / 浏览器元数据清单） ----------

  const BROWSER_META_KEY = 'lvp.browserPlaylistMeta.v1';

  function persistPlaylistDesktop() {
    if (!bridge.isTauri || state.restoringPlaylist) return Promise.resolve();
    const records = state.playlist
      .filter((i) => Boolean(i.path))
      .map((i) => ({ path: i.path, manualSubtitlePath: i.manualSubtitlePath || null }));
    const last = currentItem();
    return bridge.savePlaylistDesktop(records, last && last.path ? last.path : null).catch((err) => {
      console.error('保存播放列表到 playlist.json 失败：', err);
    });
  }

  function schedulePersistPlaylistDesktop() {
    if (!bridge.isTauri || state.restoringPlaylist) return;
    if (state.playlistPersistTimer) clearTimeout(state.playlistPersistTimer);
    state.playlistPersistTimer = setTimeout(() => {
      state.playlistPersistTimer = null;
      persistPlaylistDesktop();
    }, 300);
  }

  function readBrowserPlaylistMeta() {
    try {
      const raw = localStorage.getItem(BROWSER_META_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter((m) => m && m.key && m.name) : [];
    } catch (_) {
      return [];
    }
  }

  function saveBrowserPlaylistMeta() {
    if (bridge.isTauri) return;
    try {
      const meta = state.playlist.map((i) => ({ key: i.id, name: i.name }));
      localStorage.setItem(BROWSER_META_KEY, JSON.stringify(meta));
    } catch (err) {
      console.warn('写入浏览器列表元数据失败：', err);
    }
  }

  function updateBrowserRestoreButton() {
    if (bridge.isTauri) return;
    const meta = readBrowserPlaylistMeta();
    const shouldShow = state.playlist.length === 0 && meta.length > 0 && Boolean(state.browserRestoreBtn);
    if (state.browserRestoreBtn) {
      state.browserRestoreBtn.classList.toggle('hidden', !shouldShow);
      state.browserRestoreBtn.textContent = `恢复上次列表（${meta.length} 个文件，需重新选择）`;
    }
  }

  function initBrowserRestoreButton() {
    if (bridge.isTauri) return;
    const btn = el('button', 'btn', '恢复上次列表（需重新选择文件）');
    btn.id = 'restoreBrowserPlaylistBtn';
    btn.type = 'button';
    btn.title = '浏览器安全沙箱不允许网页在重启后直接读取本地文件路径。点击后重新选择这些视频，将按上次顺序恢复。';
    btn.classList.add('hidden');
    btn.style.marginTop = '4px';
    btn.addEventListener('click', () => {
      const meta = readBrowserPlaylistMeta();
      state.browserRestoreOrder = meta.map((m) => m.key);
      dom.videoFileInput.click();
    });
    dom.emptyOverlay.appendChild(btn);
    state.browserRestoreBtn = btn;
    updateBrowserRestoreButton();
  }

  /** 启动时桌面端自动恢复整个列表（顺序、手动字幕、上次选中项与进度），已失效文件被过滤 */
  async function restorePlaylistOnStartup() {
    if (!bridge.isTauri) {
      initBrowserRestoreButton();
      return;
    }
    state.restoringPlaylist = true;
    try {
      const restored = await bridge.loadPlaylistDesktop();
      const vids = (restored && restored.videos) || [];
      const missing = (restored && restored.missingCount) || 0;
      if (vids.length > 0) {
        state.playlist = vids.map((v) => {
          const mPath = (restored.manualSubtitles && restored.manualSubtitles[v.id]) || null;
          return {
            id: v.id,
            name: v.name,
            path: v.path,
            size: v.size,
            src: null,
            subtitlePath: v.subtitlePath || null,
            subtitleName: v.subtitleName || null,
            manualSubtitlePath: mPath,
            manualSubtitleName: mPath ? mPath.split(/[\\/]/).pop() : null,
            manualSubtitleFile: null
          };
        });
        const foundIdx = restored.lastPlayedId
          ? state.playlist.findIndex((i) => i.id === restored.lastPlayedId)
          : 0;
        const targetIdx = foundIdx >= 0 ? foundIdx : 0;
        renderPlaylist();
        // autoplay=false：恢复后停在原进度处，用户点击播放/空格继续，避免开软件突然外放
        await loadVideoAt(targetIdx, false);
        const msg = `已恢复上次播放列表（${state.playlist.length} 个视频），停在「${state.playlist[targetIdx].name}」原进度处`
          + (missing > 0 ? `；另有 ${missing} 个文件已移动/删除未恢复` : '');
        state.restoreStatusTimer = setTimeout(() => {
          state.restoreStatusTimer = null;
          setStatus(msg);
        }, 600);
      } else if (missing > 0) {
        setStatus(`上次列表中的 ${missing} 个文件已移动或删除，本次未恢复`);
      }
    } catch (err) {
      setStatus('恢复上次播放列表失败：' + String(err), true);
    } finally {
      state.restoringPlaylist = false;
    }
    // 把过滤失效项后的干净列表写回 playlist.json（即使为空也写，保证清空后不残留）
    await persistPlaylistDesktop();
  }

  /** 通过文件关联 / “打开方式”启动时：把命令行视频并入列表并立即播放第一个请求文件 */
  async function handleStartupArgVideos() {
    if (!bridge.isTauri) return;
    try {
      const list = await bridge.getStartupVideosDesktop();
      if (!list || list.length === 0) return;
      const items = list.map((v) => ({
        id: v.id,
        name: v.name,
        path: v.path,
        size: v.size,
        src: null,
        subtitlePath: v.subtitlePath || null,
        subtitleName: v.subtitleName || null,
        manualSubtitlePath: null,
        manualSubtitleName: null,
        manualSubtitleFile: null
      }));
      const firstId = items[0].id;
      await addItems(items, '（文件关联打开）');
      const idx = state.playlist.findIndex((i) => i.id === firstId);
      if (idx >= 0) {
        if (idx !== state.currentIndex) {
          await loadVideoAt(idx, true);
        } else if (dom.video.paused) {
          try { await dom.video.play(); } catch (_) {}
        }
        setStatus('已通过文件关联打开并播放：' + state.playlist[idx].name);
      }
    } catch (err) {
      console.error('读取启动参数视频失败：', err);
      setStatus('打开传入的视频文件失败：' + String(err), true);
    }
  }

  /** 合并导入项：按 id 去重，默认批次内自然排序（传 customOrder 时按给定 key 顺序排） */
  async function addItems(rawItems, sourceLabel, customOrder) {
    const existingIds = new Set(state.playlist.map((i) => i.id));
    const seenBatch = new Set();
    const fresh = [];
    let skipped = 0;

    rawItems.forEach((item) => {
      if (existingIds.has(item.id) || seenBatch.has(item.id)) {
        skipped += 1;
        return;
      }
      seenBatch.add(item.id);
      fresh.push(item);
    });

    if (Array.isArray(customOrder) && customOrder.length > 0) {
      const pos = new Map(customOrder.map((k, idx) => [k, idx]));
      fresh.sort((a, b) => {
        const pa = pos.has(a.id) ? pos.get(a.id) : Number.MAX_SAFE_INTEGER;
        const pb = pos.has(b.id) ? pos.get(b.id) : Number.MAX_SAFE_INTEGER;
        return pa !== pb ? pa - pb : naturalCompare(a, b);
      });
    } else {
      fresh.sort(naturalCompare);
    }
    state.playlist.push.apply(state.playlist, fresh);

    const parts = [`已添加 ${fresh.length} 个视频`];
    if (skipped > 0) parts.push(`跳过 ${skipped} 个重复项`);
    if (sourceLabel) parts.push(sourceLabel);
    setStatus(parts.join('，'));

    renderPlaylist();
    saveBrowserPlaylistMeta();
    updateBrowserRestoreButton();

    // 当前没有在播视频时自动载入第一个新加入的视频；否则保持当前播放不中断
    if (fresh.length > 0 && state.currentIndex === -1) {
      const firstIdx = state.playlist.indexOf(fresh[0]);
      await loadVideoAt(firstIdx >= 0 ? firstIdx : 0, true);
    }
    // 列表结构变化立即落盘，不等防抖，关闭进程也不丢
    persistPlaylistDesktop();
  }

  async function removeItemAt(index) {
    const item = state.playlist[index];
    if (!item) return;
    const wasCurrent = index === state.currentIndex;
    if (wasCurrent) await saveCurrentProgress();

    state.playlist.splice(index, 1);
    if (item.src && item.src.indexOf('blob:') === 0) URL.revokeObjectURL(item.src);

    if (wasCurrent) {
      state.currentIndex = -1;
      stopPlaybackAndClearTracks();
      renderPlaylist();
      if (state.playlist.length > 0) {
        await loadVideoAt(Math.min(index, state.playlist.length - 1), true);
      }
      saveBrowserPlaylistMeta();
      updateBrowserRestoreButton();
      persistPlaylistDesktop();
      return;
    }
    if (index < state.currentIndex) state.currentIndex -= 1;
    renderPlaylist();
    saveBrowserPlaylistMeta();
    updateBrowserRestoreButton();
    persistPlaylistDesktop();
  }

  async function clearPlaylist() {
    await saveCurrentProgress();
    stopPlaybackAndClearTracks();
    state.playlist.forEach((item) => {
      if (item.src && item.src.indexOf('blob:') === 0) URL.revokeObjectURL(item.src);
    });
    state.playlist = [];
    state.currentIndex = -1;
    dom.currentTime.textContent = '00:00';
    dom.duration.textContent = '00:00';
    dom.seekSlider.value = '0';
    dom.playBtn.textContent = '播放';
    renderPlaylist();
    saveBrowserPlaylistMeta();
    updateBrowserRestoreButton();
    persistPlaylistDesktop();
    setStatus('播放列表已清空（磁盘文件未受影响，重启也不会再恢复）');
  }

  function stopPlaybackAndClearTracks() {
    state.isSwitching = true;
    state.subtitleToken += 1;
    dom.video.pause();
    clearTracks();
    dom.video.removeAttribute('src');
    dom.video.load();
    state.isSwitching = false;
    dom.emptyOverlay.classList.remove('hidden');
    dom.subtitleInfo.textContent = '当前字幕：无';
    dom.subtitleToggleBtn.textContent = '字幕：关';
    updateNavButtons();
  }

  // ---------- 视频加载与进度恢复 ----------

  async function loadVideoAt(index, autoplay) {
    if (index < 0 || index >= state.playlist.length) return;

    if (state.currentIndex >= 0 && state.currentIndex !== index) {
      await saveCurrentProgress();
    }

    const item = state.playlist[index];
    state.isSwitching = true;
    state.currentIndex = index;
    state.subtitleToken += 1; // 使上一次未完成的字幕加载失效

    // 清理旧字幕轨道，但保留进度条/时间更新由新视频事件驱动
    clearTracks();
    dom.subtitleInfo.textContent = '当前字幕：无';
    dom.subtitleToggleBtn.textContent = '字幕：关';

    // 浏览器模式懒创建/复用 Blob URL；Tauri 模式通过 convertFileSrc 映射 asset 协议
    if (!item.src) {
      item.src = bridge.isTauri ? bridge.toAssetUrl(item.path) : URL.createObjectURL(item.file);
    }

    dom.emptyOverlay.classList.add('hidden');
    dom.currentTime.textContent = '00:00';
    dom.duration.textContent = '00:00';
    dom.seekSlider.value = '0';

    try {
      dom.video.src = item.src;
      dom.video.load();
    } finally {
      // pause 等卸载事件在 load() 内同步派发，这里保持标志位到微任务结束
      Promise.resolve().then(() => { state.isSwitching = false; });
    }

    renderPlaylist();
    updateNavButtons();
    schedulePersistPlaylistDesktop(); // 记录最后播放项
    setStatus('正在加载：' + item.name);

    // 字幕与视频并行加载，互不影响播放启动
    loadSubtitleForItem(item).catch((err) => {
      console.error(err);
      setStatus('字幕加载失败：' + (err && err.message ? err.message : String(err)), true);
    });

    if (autoplay) {
      try {
        await dom.video.play();
      } catch (err) {
        // 浏览器自动播放策略拦截属于正常现象，用户点击播放按钮即可继续
        console.info('自动播放未立即执行：', err && err.message ? err.message : err);
      }
    }
  }

  /** loadedmetadata 后只恢复一次进度；距离片尾不足 3% 视为已看完，从头播放 */
  function restoreProgressIfNeeded() {
    const item = currentItem();
    if (!item || !state.progressStore) return;
    const saved = state.progressStore.get(item.id);
    if (!saved || !Number.isFinite(saved.position) || saved.position < 2) return;

    const dur = dom.video.duration;
    if (Number.isFinite(dur) && dur > 0 && saved.position >= dur * 0.97) {
      setStatus('上次已接近片尾，本次从头播放：' + item.name);
      return;
    }
    try {
      dom.video.currentTime = saved.position;
      setStatus(`已恢复上次进度 ${formatTime(saved.position)}：${item.name}`);
    } catch (err) {
      console.warn('进度恢复失败：', err);
    }
  }

  async function saveCurrentProgress(overridePosition) {
    const item = currentItem();
    if (!item || !state.progressStore) return;
    const pos = overridePosition !== undefined ? overridePosition : dom.video.currentTime;
    if (!Number.isFinite(pos) || pos < 0) return;
    // readyState 为 0 且未指定 override 时说明还没元数据，不写入，防止把旧记录清零
    if (overridePosition === undefined && dom.video.readyState < 1) return;
    await state.progressStore.saveNow(item.id, pos, dom.video.duration);
  }

  // ---------- 字幕挂载（统一使用原生 <track>） ----------

  function clearTracks() {
    dom.video.querySelectorAll('track').forEach((trackEl) => {
      if (trackEl.track) trackEl.track.mode = 'disabled';
      trackEl.remove();
    });
    if (state.trackUrl) {
      URL.revokeObjectURL(state.trackUrl);
      state.trackUrl = null;
    }
    state.trackLabel = '';
    state.trackEnabled = false;
    dom.subtitleToggleBtn.textContent = '字幕：关';
    dom.subtitleToggleBtn.disabled = true;
  }

  function attachSubtitleVtt(vttText, label) {
    clearTracks();
    const blob = new Blob([vttText], { type: 'text/vtt' });
    const url = URL.createObjectURL(blob);
    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = label || '字幕';
    trackEl.srclang = 'zh';
    trackEl.src = url;
    trackEl.default = true;
    dom.video.appendChild(trackEl);
    if (trackEl.track) trackEl.track.mode = 'showing';

    state.trackUrl = url;
    state.trackLabel = label || '字幕';
    state.trackEnabled = true;
    dom.subtitleToggleBtn.textContent = '字幕：开';
    dom.subtitleToggleBtn.disabled = false;
    dom.subtitleInfo.textContent = '当前字幕：' + state.trackLabel;
    dom.subtitleInfo.title = label || '';
  }

  function toggleSubtitle() {
    if (!state.trackUrl) return;
    state.trackEnabled = !state.trackEnabled;
    for (let i = 0; i < dom.video.textTracks.length; i += 1) {
      dom.video.textTracks[i].mode = state.trackEnabled ? 'showing' : 'disabled';
    }
    dom.subtitleToggleBtn.textContent = state.trackEnabled ? '字幕：开' : '字幕：关';
  }

  async function loadSubtitleForItem(item) {
    const token = ++state.subtitleToken;

    // 1) 当前视频曾手动指定过字幕 -> 优先恢复手动选择
    if (bridge.isTauri && item.manualSubtitlePath) {
      const payload = await bridge.readSubtitleDesktop(item.manualSubtitlePath);
      if (token !== state.subtitleToken || item !== currentItem()) return;
      attachSubtitleVtt(SubUtil.toWebVtt(payload.text, payload.name), payload.name);
      return;
    }
    if (!bridge.isTauri && item.manualSubtitleFile) {
      const buf = await item.manualSubtitleFile.arrayBuffer();
      if (token !== state.subtitleToken || item !== currentItem()) return;
      const decoded = SubUtil.decodeSubtitleBytes(buf);
      attachSubtitleVtt(SubUtil.toWebVtt(decoded.text, item.manualSubtitleFile.name), item.manualSubtitleFile.name);
      return;
    }

    // 2) 桌面模式自动匹配同名同目录字幕（浏览器模式不进入此分支）
    if (bridge.isTauri && dom.autoSubtitleCheck.checked && item.subtitlePath) {
      const payload = await bridge.readSubtitleDesktop(item.subtitlePath);
      if (token !== state.subtitleToken || item !== currentItem()) return;
      attachSubtitleVtt(SubUtil.toWebVtt(payload.text, payload.name), payload.name);
    }
  }

  async function handleManualSubtitleBrowser(file) {
    const item = currentItem();
    if (!item || !file) return;
    try {
      const buf = await file.arrayBuffer();
      const decoded = SubUtil.decodeSubtitleBytes(buf);
      const vtt = SubUtil.toWebVtt(decoded.text, file.name);
      item.manualSubtitleFile = file;
      item.manualSubtitleName = file.name;
      attachSubtitleVtt(vtt, file.name);
      renderPlaylist();
      setStatus(`已加载字幕 ${file.name}（编码 ${decoded.encoding}）`);
    } catch (err) {
      setStatus('字幕加载失败：' + (err.message || err), true);
    }
  }

  async function handleManualSubtitleDesktop() {
    const item = currentItem();
    if (!item || !bridge.isTauri) return;
    try {
      const payload = await bridge.pickSubtitleDesktop();
      if (!payload || item !== currentItem()) return; // 取消选择或期间切了视频
      const vtt = SubUtil.toWebVtt(payload.text, payload.name);
      item.manualSubtitlePath = payload.path;
      item.manualSubtitleName = payload.name;
      attachSubtitleVtt(vtt, payload.name);
      renderPlaylist();
      persistPlaylistDesktop(); // 手动字幕绑定也随列表持久化
      setStatus(`已加载字幕 ${payload.name}（编码 ${payload.encoding}）`);
    } catch (err) {
      setStatus('字幕加载失败：' + String(err), true);
    }
  }

  // ---------- 导入入口（严格区分浏览器 / Tauri） ----------

  async function triggerImportVideos() {
    if (bridge.isTauri) {
      try {
        setStatus('等待选择文件…');
        const list = await bridge.pickVideosDesktop();
        if (list.length === 0) {
          setStatus('未选择文件或所选文件不含支持扩展名的视频');
          return;
        }
        const items = list.map((v) => ({
          id: v.id,
          name: v.name,
          path: v.path,
          size: v.size,
          src: null,
          subtitlePath: v.subtitlePath || null,
          subtitleName: v.subtitleName || null,
          manualSubtitlePath: null,
          manualSubtitleName: null,
          manualSubtitleFile: null
        }));
        await addItems(items, '已自动匹配同名同目录字幕');
      } catch (err) {
        setStatus('导入视频失败：' + String(err), true);
      }
      return;
    }
    dom.videoFileInput.click();
  }

  async function triggerImportDirectory() {
    if (!bridge.isTauri) {
      setStatus('浏览器模式不支持自动扫描目录，请使用多选文件导入，或运行 Tauri 桌面版', true);
      return;
    }
    try {
      setStatus('正在扫描所选目录…');
      const result = await bridge.pickAndScanDirectoryDesktop(dom.recursiveCheck.checked);
      if (!result) {
        setStatus('已取消目录选择');
        return;
      }
      const list = result.videos || [];
      if (list.length === 0) {
        setStatus('所选目录内未发现支持扩展名的视频文件');
        return;
      }
      const items = list.map((v) => ({
        id: v.id,
        name: v.name,
        path: v.path,
        size: v.size,
        src: null,
        subtitlePath: v.subtitlePath || null,
        subtitleName: v.subtitleName || null,
        manualSubtitlePath: null,
        manualSubtitleName: null,
        manualSubtitleFile: null
      }));
      const extra = result.truncated ? '（结果达到数量上限，已截断）' : '';
      await addItems(items, `扫描目录：匹配到 ${list.filter((v) => v.subtitlePath).length} 个字幕${extra}`);
    } catch (err) {
      setStatus('目录扫描失败：' + String(err), true);
    }
  }

  // ---------- 播放控制、全屏与快捷键 ----------

  async function togglePlay() {
    if (!currentItem()) return;
    try {
      if (dom.video.paused) await dom.video.play();
      else dom.video.pause();
    } catch (err) {
      setStatus('播放失败：' + (err.message || String(err)), true);
    }
  }

  function stepVolume(delta) {
    dom.video.muted = false;
    dom.video.volume = Math.min(1, Math.max(0, Number((dom.video.volume + delta).toFixed(2))));
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await dom.playerShell.requestFullscreen();
      }
    } catch (err) {
      setStatus('当前环境不支持全屏 API：' + (err.message || String(err)), true);
    }
  }

  function bindVideoEvents() {
    const v = dom.video;

    v.addEventListener('loadedmetadata', () => {
      dom.duration.textContent = formatTime(v.duration);
      // 切集后显式保留用户当前设定的倍速与音量（部分内核切 src 会重置 playbackRate）
      v.defaultPlaybackRate = Number(dom.rateSlider.value);
      v.playbackRate = Number(dom.rateSlider.value);
      v.volume = Number(dom.volumeSlider.value);
      restoreProgressIfNeeded();
      renderPlaylist(); // 刷新列表项“上次看到”提示
      if (v.paused && state.currentIndex >= 0) setStatus('已加载：' + currentItem().name);
    });

    v.addEventListener('timeupdate', () => {
      if (!state.isSeeking && Number.isFinite(v.duration) && v.duration > 0) {
        dom.seekSlider.value = String(Math.round((v.currentTime / v.duration) * 1000));
        dom.currentTime.textContent = formatTime(v.currentTime);
      }
      if (state.currentIndex >= 0 && !state.isSwitching && v.readyState >= 2 && !v.paused) {
        state.progressStore.saveThrottled(currentItem().id, v.currentTime, v.duration, SAVE_INTERVAL_MS);
      }
    });

    v.addEventListener('play', () => { dom.playBtn.textContent = '暂停'; });
    v.addEventListener('pause', () => {
      dom.playBtn.textContent = '播放';
      if (!state.isSwitching) saveCurrentProgress().catch(() => {});
    });
    v.addEventListener('seeked', () => {
      if (!state.isSwitching) saveCurrentProgress().catch(() => {});
    });
    v.addEventListener('ended', async () => {
      dom.playBtn.textContent = '播放';
      await saveCurrentProgress(0); // 看完后重置为 0，下次重看从头开始
      if (state.currentIndex >= 0 && state.currentIndex < state.playlist.length - 1) {
        loadVideoAt(state.currentIndex + 1, true);
      }
    });
    v.addEventListener('volumechange', () => {
      dom.volumeSlider.value = String(v.volume);
      const pct = Math.round((v.muted ? 0 : v.volume) * 100);
      dom.volumeText.textContent = pct + '%';
      dom.volumeMuteBtn.textContent = v.muted || v.volume === 0 ? '已静音' : '静音';
    });
    v.addEventListener('error', () => {
      if (state.isSwitching || !v.currentSrc) return;
      const code = v.error ? v.error.code : 0;
      const reasons = {
        1: '播放被中止',
        2: '读取文件出错（文件被移动/删除或无权限）',
        3: '解码失败（编码不受支持或文件损坏）',
        4: '当前播放内核不支持该容器或编码格式（如部分 MKV/AVI/H.265/RMVB）'
      };
      setStatus(`无法播放「${currentItem() ? currentItem().name : ''}」：${reasons[code] || '未知媒体错误'}`, true);
    });

    // 点击画面切换播放/暂停，双击全屏
    v.addEventListener('click', () => { if (currentItem()) togglePlay(); });
    v.addEventListener('dblclick', () => { toggleFullscreen(); });
  }

  function bindUiEvents() {
    dom.playBtn.addEventListener('click', togglePlay);
    dom.prevBtn.addEventListener('click', () => loadVideoAt(state.currentIndex - 1, true));
    dom.nextBtn.addEventListener('click', () => loadVideoAt(state.currentIndex + 1, true));
    dom.fullscreenBtn.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', () => {
      dom.fullscreenBtn.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
    });

    dom.seekSlider.addEventListener('pointerdown', () => { state.isSeeking = true; });
    dom.seekSlider.addEventListener('input', () => {
      if (!Number.isFinite(dom.video.duration)) return;
      dom.currentTime.textContent = formatTime((Number(dom.seekSlider.value) / 1000) * dom.video.duration);
    });
    dom.seekSlider.addEventListener('change', () => {
      if (Number.isFinite(dom.video.duration)) {
        dom.video.currentTime = (Number(dom.seekSlider.value) / 1000) * dom.video.duration;
      }
      state.isSeeking = false;
      dom.seekSlider.blur();
    });
    window.addEventListener('pointerup', () => { state.isSeeking = false; });

    dom.volumeSlider.addEventListener('input', () => {
      dom.video.muted = false;
      dom.video.volume = Number(dom.volumeSlider.value);
    });
    dom.volumeSlider.addEventListener('change', () => dom.volumeSlider.blur());
    dom.volumeMuteBtn.addEventListener('click', () => {
      dom.video.muted = !dom.video.muted;
      dom.volumeMuteBtn.blur();
    });

    dom.rateSlider.addEventListener('input', () => {
      const rate = Number(dom.rateSlider.value); // 滑块已约束 0.5 ~ 3、步长 0.25
      dom.video.defaultPlaybackRate = rate;
      dom.video.playbackRate = rate;
      dom.rateText.textContent = rate.toFixed(2) + 'x';
    });
    dom.rateSlider.addEventListener('change', () => dom.rateSlider.blur());

    dom.subtitleToggleBtn.addEventListener('click', toggleSubtitle);
    dom.importFilesBtn.addEventListener('click', triggerImportVideos);
    dom.emptyImportBtn.addEventListener('click', triggerImportVideos);
    dom.importDirBtn.addEventListener('click', triggerImportDirectory);
    dom.setDefaultAppBtn.addEventListener('click', async () => {
      if (!bridge.isTauri) return;
      try {
        await bridge.openDefaultPlayerSettingsDesktop();
        setStatus('已打开系统设置：在页面里点击“设置默认文件类型”或逐个把格式设为本地视频播放器');
      } catch (err) {
        setStatus('打开默认应用设置失败：' + String(err), true);
      }
    });
    dom.loadSubtitleBtn.addEventListener('click', () => {
      if (bridge.isTauri) handleManualSubtitleDesktop();
      else dom.subtitleFileInput.click();
    });

    // 文件选择框 value 清空，确保连续两次选择同一批文件仍能触发 change
    dom.videoFileInput.addEventListener('change', async () => {
      const files = Array.from(dom.videoFileInput.files || []);
      dom.videoFileInput.value = '';
      const videoFiles = files.filter(isVideoFile);
      const skippedNonVideo = files.length - videoFiles.length;
      if (videoFiles.length === 0) {
        setStatus('未选择视频文件', skippedNonVideo > 0);
        return;
      }
      const items = videoFiles.map((file) => ({
        id: makeBrowserId(file),
        name: file.name,
        path: null,
        size: file.size,
        src: URL.createObjectURL(file),
        subtitlePath: null,
        subtitleName: null,
        manualSubtitlePath: null,
        manualSubtitleName: null,
        manualSubtitleFile: null
      }));
      const order = state.browserRestoreOrder;
      state.browserRestoreOrder = null;
      await addItems(items, skippedNonVideo > 0 ? `（已忽略 ${skippedNonVideo} 个非视频文件）` : '', order);
    });

    dom.subtitleFileInput.addEventListener('change', () => {
      const file = (dom.subtitleFileInput.files && dom.subtitleFileInput.files[0]) || null;
      dom.subtitleFileInput.value = '';
      if (file) handleManualSubtitleBrowser(file);
    });

    dom.filterInput.addEventListener('input', () => {
      state.filter = dom.filterInput.value;
      renderPlaylist();
    });
    dom.clearListBtn.addEventListener('click', clearPlaylist);

    dom.autoSubtitleCheck.addEventListener('change', () => {
      if (bridge.isTauri && currentItem()) loadSubtitleForItem(currentItem()).catch(() => {});
    });

    // 离开页面 / 切后台时尽力保存一次
    window.addEventListener('pagehide', () => { saveCurrentProgress(); persistPlaylistDesktop(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveCurrentProgress();
    });

    // 快捷键：空格 播放/暂停，←/→ ±5 秒，↑/↓ 音量，F 全屏，M 静音（输入控件聚焦时不抢按键）
    document.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); dom.video.currentTime = Math.max(0, dom.video.currentTime - 5); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); dom.video.currentTime = Math.min(dom.video.duration || Infinity, dom.video.currentTime + 5); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); stepVolume(0.05); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); stepVolume(-0.05); }
      else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
      else if (e.key === 'm' || e.key === 'M') { dom.video.muted = !dom.video.muted; }
    });
  }

  // ---------- 启动 ----------

  async function bootstrap() {
    renderModeNotice();
    bindVideoEvents();
    bindUiEvents();

    const progressStore = new global.ProgressStore(bridge);
    await progressStore.init();
    state.progressStore = progressStore;

    dom.storageBadge.textContent = progressStore.infoText;
    dom.storageBadge.title = progressStore.filePath || progressStore.infoText;
    if (progressStore.warning) setStatus(progressStore.warning, true);
    else setStatus('就绪：当前为' + (bridge.isTauri ? ' Tauri 桌面模式' : ' 浏览器模式（沙箱受限）'));

    // 恢复上次播放列表（桌面自动恢复；浏览器提供一键重选恢复顺序）
    await restorePlaylistOnStartup();
    // 若本次是由文件关联/双击文件启动（命令行带了视频路径），优先播放用户双击的那个文件
    await handleStartupArgVideos();

    // 暴露只读诊断信息，便于排查与自动化检查
    global.playerDebug = {
      getState: () => ({
        isTauri: bridge.isTauri,
        currentIndex: state.currentIndex,
        playlistLength: state.playlist.length,
        playlist: state.playlist.map((i) => ({ id: i.id, name: i.name, path: i.path || null, subtitleName: i.manualSubtitleName || i.subtitleName })),
        trackLabel: state.trackLabel,
        degraded: progressStore.degraded,
        infoText: progressStore.infoText
      })
    };
  }

  bootstrap();
})(window);
