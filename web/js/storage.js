/**
 * storage.js — 播放进度持久化抽象
 *
 *  - 浏览器模式：IndexedDB（库名 local-video-player-db，表 progress，主键 key）。
 *    若浏览器隐私策略禁用 IndexedDB，降级为内存存储并在界面如实提示（刷新即丢）。
 *  - Tauri 桌面模式：通过 IPC 调用 Rust，读写应用数据目录下的 playback_progress.json。
 *
 * 记录结构：{ key, position, duration, updatedAt }（Tauri 侧 JSON 中也保存同名字段）。
 */
(function (global) {
  'use strict';

  const DB_NAME = 'local-video-player-db';
  const DB_VERSION = 1;
  const STORE_NAME = 'progress';

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in global) || !global.indexedDB) {
        reject(new Error('当前浏览器环境不支持 IndexedDB'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('打开 IndexedDB 失败'));
      req.onblocked = () => reject(new Error('IndexedDB 被其他页面占用，无法升级'));
    });
  }

  function idbGetAll(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error('读取 IndexedDB 失败'));
    });
  }

  function idbPut(db, record) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('写入 IndexedDB 失败'));
      tx.onabort = () => reject(tx.error || new Error('写入 IndexedDB 被中止'));
    });
  }

  class ProgressStore {
    constructor(bridge) {
      this.bridge = bridge;
      this.isTauri = bridge.isTauri;
      this.cache = new Map(); // 内存索引，保证切集时同步查到进度
      this.db = null;
      this.degraded = false;
      this.warning = '';
      this.infoText = '';
      this.filePath = '';
      this.writeChain = Promise.resolve(); // 串行化写入，避免乱序覆盖
      this.lastWriteAt = 0;
    }

    async init() {
      if (this.isTauri) {
        try {
          const rows = await this.bridge.invoke('load_progress');
          // Rust 返回 HashMap 序列化后的 { [key]: { position, duration, updatedAt } }
          Object.keys(rows || {}).forEach((key) => {
            const r = rows[key];
            if (r && typeof r.position === 'number') {
              this.cache.set(key, {
                key: key,
                position: r.position,
                duration: r.duration || 0,
                updatedAt: r.updatedAt || 0
              });
            }
          });
          const info = await this.bridge.invoke('get_progress_info');
          this.filePath = info.path;
          this.infoText = '进度存储：本地 JSON';
        } catch (err) {
          this.degraded = true;
          this.warning = '读取本地 JSON 进度失败：' + String(err);
          this.infoText = '进度存储：本地 JSON（读取异常）';
        }
        return this;
      }

      try {
        this.db = await openDatabase();
        const records = await idbGetAll(this.db);
        records.forEach((r) => this.cache.set(r.key, r));
        this.infoText = '进度存储：IndexedDB';
      } catch (err) {
        this.degraded = true;
        this.warning = 'IndexedDB 不可用（' + String(err && err.message ? err.message : err) + '），本次进度仅保存在内存，刷新后会丢失';
        this.infoText = '进度存储：内存（降级）';
      }
      return this;
    }

    /** 同步读取某视频的进度记录 */
    get(key) {
      return this.cache.get(key) || null;
    }

    /** 立即持久化一条进度（串行执行，失败抛出供调用方记录日志） */
    saveNow(key, position, duration) {
      if (!key || !Number.isFinite(position) || position < 0) return Promise.resolve();
      const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
      const record = { key: key, position: position, duration: safeDuration, updatedAt: Date.now() };
      this.cache.set(key, record);
      this.lastWriteAt = Date.now();

      this.writeChain = this.writeChain.then(() => {
        if (this.isTauri) {
          return this.bridge.invoke('save_progress', {
            key: key,
            position: position,
            duration: safeDuration
          }).catch((err) => {
            console.error('保存桌面进度失败：', err);
          });
        }
        if (this.db && !this.degraded) {
          return idbPut(this.db, record).catch((err) => {
            console.error('写入 IndexedDB 失败：', err);
          });
        }
        return Promise.resolve();
      });
      return this.writeChain;
    }

    /** 播放中节流保存（默认每 5 秒最多一次） */
    saveThrottled(key, position, duration, intervalMs) {
      const interval = intervalMs || 5000;
      if (Date.now() - this.lastWriteAt >= interval) {
        return this.saveNow(key, position, duration);
      }
      return Promise.resolve();
    }
  }

  global.ProgressStore = ProgressStore;
})(window);
