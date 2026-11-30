'use strict';

/** Kept self-contained: the exact same validator is embedded in the workflow. */
function normalizeWorkflowOptions(raw, behavior) {
  const defaults = {
    lengthMode: 'standard', minWords: 2500, fastMode: false, maxChunks: 4, readConcurrency: 3, parallelQuality: false, transcribe: true,
    requireCitations: true, includeTimestamps: false, outputDir: './output',
    tempDir: './.tmp', whisperModel: 'small', language: 'zh', device: 'cpu',
    maxRetries: 0, frontmatter: 'obsidian', cpuThreads: 0, transcriptCache: true,
    readCache: false, readCacheIdentity: '', readRetries: 1, resumeReads: false, contextBudget: 'auto'
  };
  const settings = behavior || {};
  const tolerant = settings.mode === 'config';
  const warn = typeof settings.warn === 'function' ? settings.warn : function () {};
  const result = Object.assign({}, defaults);
  function invalid(key, reason) {
    if (!tolerant) throw new Error('[FATAL] options' + (key ? '.' + key : '') + ' 非法：' + reason);
    warn('[deep-read-summarize] ignoring config' + (key ? '.' + key : '') + ' — ' + reason);
  }
  if (raw === undefined) return result;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    invalid('', 'expected an options object');
    return result;
  }
  // Apply the preset before the individual fields so explicit settings win.
  if (Object.prototype.hasOwnProperty.call(raw, 'lengthMode') && typeof raw.lengthMode === 'string' &&
      !/[\u0000\r\n]/.test(raw.lengthMode) && raw.lengthMode.trim().toLowerCase() === 'concise') {
    result.minWords = 500;
    result.fastMode = true;
  }
  const keys = Object.keys(defaults);
  const unknown = Object.keys(raw).filter(function (key) { return keys.indexOf(key) < 0; });
  if (unknown.length) {
    if (!tolerant) throw new Error('[FATAL] options 未知配置键：' + unknown.join(', ') + '（allowed keys: ' + keys.join(', ') + '）');
    warn('[deep-read-summarize] ignoring unknown config key(s): ' + unknown.join(', '));
    warn('[deep-read-summarize] allowed keys: ' + keys.join(', '));
  }
  const models = [
    'tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en', 'medium', 'medium.en',
    'large', 'large-v1', 'large-v2', 'large-v3', 'large-v3-turbo', 'turbo',
    'distil-large-v2', 'distil-medium.en', 'distil-small.en', 'distil-large-v3'
  ];
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key) || raw[key] === undefined) continue;
    let value = raw[key];
    let reason = '';
    if (key === 'minWords' || key === 'maxChunks' || key === 'readConcurrency' || key === 'maxRetries' || key === 'readRetries' || key === 'cpuThreads') {
      const minimum = key === 'maxRetries' || key === 'readRetries' || key === 'cpuThreads' ? 0 : 1;
      const maximum = key === 'cpuThreads' ? 64 : key === 'minWords' ? 100000 : key === 'readConcurrency' ? 12 : (key === 'maxRetries' || key === 'readRetries' ? 3 : Infinity);
      if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < minimum || value > maximum) {
        reason = 'expected a finite integer in ' + minimum + '..' + (maximum === Infinity ? '12 (larger values are capped)' : maximum);
      } else if (key === 'maxChunks' && value > 12) {
        if (tolerant) warn('[deep-read-summarize] config.maxChunks capped at 12 (received ' + value + ')');
        value = 12;
      }
    } else if (key === 'contextBudget') {
      if (value !== false && value !== 'auto') {
        if (!value || typeof value !== 'object' || Array.isArray(value)) reason = 'expected false, auto, or a budget object';
        else {
          const normalized = {};
          const ranges = { contextWindow: [4096, 10000000], outputReserve: [256, 1000000], systemReserve: [0, 1000000], toolReserve: [0, 1000000], safetyReserve: [0, 1000000], targetTokens: [256, 1000000], readMaxBytes: [1024, 1048576], readMaxLineChars: [128, 100000], readMaxLines: [1, 10000] };
          for (const field of Object.keys(value)) {
            const entry = value[field];
            if (Object.prototype.hasOwnProperty.call(ranges, field)) {
              const range = ranges[field];
              if (!Number.isInteger(entry) || entry < range[0] || entry > range[1]) { reason = 'invalid contextBudget.' + field; break; }
            } else if (field === 'model' || field === 'tokenizerDir' || field === 'encoding') {
              if (typeof entry !== 'string' || !entry.trim() || entry.length > 4096 || /[\u0000\r\n]/.test(entry)) { reason = 'invalid contextBudget.' + field; break; }
            } else { reason = 'unknown contextBudget.' + field; break; }
            normalized[field] = entry;
          }
          value = normalized;
        }
      }
    } else if (typeof defaults[key] === 'boolean') {
      if (typeof value !== 'boolean') reason = 'expected boolean';
    } else if (key === 'readCacheIdentity') {
      if (typeof value !== 'string' || value.length > 512 || /[\u0000\r\n]/.test(value)) reason = 'expected a string up to 512 characters without NUL or line breaks';
      else value = value.trim();
    } else if (typeof value !== 'string' || !value.trim() || /[\u0000\r\n]/.test(value)) {
      reason = 'expected a non-empty string without NUL or line breaks';
    } else if (key !== 'outputDir' && key !== 'tempDir') {
      value = value.trim().toLowerCase();
      if (key === 'lengthMode' && ['standard', 'concise'].indexOf(value) < 0) reason = 'expected standard|concise';
      if (key === 'frontmatter' && ['obsidian', 'generic', 'minimal'].indexOf(value) < 0) reason = 'expected obsidian|generic|minimal';
      if (key === 'device' && ['cpu', 'auto', 'cuda'].indexOf(value) < 0) reason = 'expected cpu|auto|cuda';
      if (key === 'whisperModel' && models.indexOf(value) < 0) reason = 'unsupported Whisper model';
      if (key === 'language' && !/^[a-z]{2,3}$/.test(value)) reason = 'expected a two- or three-letter language code';
    }
    if (reason) invalid(key, reason);
    else result[key] = value;
  }
  if ((result.readCache || result.resumeReads) && !result.readCacheIdentity) {
    invalid('readCacheIdentity', 'required when readCache or resumeReads is true; include provider, immutable model version and generation settings');
    result.readCache = false;
    result.resumeReads = false;
  }
  return result;
}

module.exports = { normalizeWorkflowOptions, DEFAULT_OPTIONS: normalizeWorkflowOptions() };
