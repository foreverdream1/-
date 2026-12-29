/**
 * subtitle.js — 字幕解码与格式规整（纯前端，不依赖任何后端）
 *
 * Web 原生 <track> 只识别 WebVTT（.vtt）。
 * 为了让常见的 .srt 字幕也能直接用原生 <track> 渲染，这里把 SRT 在内存中转成标准 WebVTT 文本，
 * 再由调用方创建 Blob URL 挂到 <track src="..."> 上。ASS/SSA/PGS 等格式不支持。
 */
(function (global) {
  'use strict';

  /** 去掉文本开头的 BOM 字符 */
  function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  /**
   * 解码字幕字节：优先 UTF-8（含 BOM 检测），失败回退 GB18030（兼容国内常见 ANSI/GBK 字幕）。
   * 浏览器直接 File.arrayBuffer() 后传入 ArrayBuffer。
   */
  function decodeSubtitleBytes(buffer) {
    const bytes = new Uint8Array(buffer);

    // UTF-16 BOM（Windows 记事本“Unicode”保存格式）
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { text: stripBom(new TextDecoder('utf-16le').decode(bytes)), encoding: 'utf-16le' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { text: stripBom(new TextDecoder('utf-16be').decode(bytes)), encoding: 'utf-16be' };
    }

    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text: stripBom(text), encoding: 'utf-8' };
    } catch (_err) {
      const text = new TextDecoder('gb18030').decode(bytes);
      return { text: stripBom(text), encoding: 'gb18030' };
    }
  }

  /** 把 SRT 时间 `HH:MM:SS,mmm` 或 `MM:SS,mmm` 转成 WebVTT 的 `HH:MM:SS.mmm` */
  function convertTimestamp(raw) {
    const m = raw.trim().match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
    if (!m) return null;
    const hasHours = m[1] !== undefined;
    const hours = hasHours ? Number(m[1]) : 0;
    // 无论有无小时段，捕获组 2 都是分钟、捕获组 3 都是秒
    const minutes = Number(m[2]);
    const seconds = Number(m[3]);
    const millis = m[4].padEnd(3, '0').slice(0, 3);
    if (minutes >= 60 || seconds >= 60) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${millis}`;
  }

  /** 清理 SRT 中 WebVTT 不识别的样式标签（如 {\an8}、<font color=...>），保留 <i><b><u> */
  function cleanCueText(text) {
    return text
      .replace(/\{[^}]*\}/g, '')
      .replace(/<\/?font[^>]*>/gi, '')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  }

  /** SRT 文本 -> WebVTT 文本 */
  function srtToVtt(rawText) {
    const normalized = stripBom(rawText).replace(/\r\n?/g, '\n').trim();
    const blocks = normalized.split(/\n{2,}/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.split('\n');
      // 在块内定位时间轴行：兼容标准 SRT（序号+时间+正文）和省略序号的情况
      const timeIdx = lines.findIndex((line) => line.includes('-->'));
      if (timeIdx === -1) continue;

      const arrowParts = lines[timeIdx].split('-->');
      if (arrowParts.length !== 2) continue;

      const leftTokens = arrowParts[0].trim().split(/\s+/);
      const rightTokens = arrowParts[1].trim().split(/\s+/);
      const start = convertTimestamp(leftTokens[0]);
      const end = convertTimestamp(rightTokens[0]);
      if (!start || !end) continue;

      // 时间戳后若带定位参数（少数增强 SRT）原样透传给 WebVTT
      const settings = rightTokens.slice(1).join(' ');
      const body = cleanCueText(lines.slice(timeIdx + 1).join('\n'));
      if (!body) continue;

      cues.push(`${start} --> ${end}${settings ? ' ' + settings : ''}\n${body}`);
    }

    if (cues.length === 0) {
      throw new Error('未从字幕文件中解析到有效条目，请确认文件是有效的 SRT / VTT 字幕');
    }
    return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
  }

  /**
   * 统一入口：根据文件名/内容返回合法 WebVTT 文本。
   * @param {string} rawText 已解码的字幕文本
   * @param {string} fileName 用于判断扩展名
   */
  function toWebVtt(rawText, fileName) {
    const text = stripBom(String(rawText || '')).replace(/\r\n?/g, '\n');
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const trimmed = text.trim();

    if (ext === 'vtt' || trimmed.startsWith('WEBVTT')) {
      if (!trimmed.startsWith('WEBVTT')) {
        // 扩展名为 .vtt 但漏写了文件头时补全，保证原生解析器接受
        return 'WEBVTT\n\n' + trimmed + '\n';
      }
      return trimmed + '\n';
    }
    return srtToVtt(text);
  }

  global.SubtitleUtil = { decodeSubtitleBytes, toWebVtt, srtToVtt };
})(window);
