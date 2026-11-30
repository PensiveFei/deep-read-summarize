'use strict';

// Host-only planner. No remote tokenizer downloads and no model calls.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// A deliberately pessimistic proxy for byte-based tokenizers, not a promise
// about arbitrary providers. Count Unicode scalar values as UTF-8 bytes.
// Also embedded in the workflow sandbox (no Buffer or filesystem there).
function estimateTokens(value) {
  let n = 0;
  for (const ch of String(value)) {
    const cp = ch.codePointAt(0);
    n += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return n;
}

async function loadModule(name) {
  try { return require(name); }
  catch (error) {
    if (error.code !== 'ERR_REQUIRE_ESM') throw error;
    return import(pathToFileURL(require.resolve(name)).href);
  }
}

function readTokenizerJson(dir, filename) {
  const file = path.join(dir, filename);
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('invalid tokenizer asset');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// The explicit local tokenizer must correspond to the deployed model.
// OpenAI encodings are used only for an explicitly configured encoding or
// an OpenAI route with a recognized model; no guessed DeepSeek encoding.
async function createCounter(config, route, loader = loadModule) {
  try {
    if (config.tokenizerDir) {
      const { Tokenizer } = await loader('@huggingface/tokenizers');
      const tokenizer = new Tokenizer(
        readTokenizerJson(config.tokenizerDir, 'tokenizer.json'),
        readTokenizerJson(config.tokenizerDir, 'tokenizer_config.json')
      );
      const count = value => tokenizer.tokenize(String(value)).length;
      count('中 English 42');
      return { count, mode: 'model-tokenizer', backend: 'huggingface-local' };
    }
    if (config.encoding || (route && route.provider === 'openai' && route.model) || config.model && /^(?:gpt-|o[134](?:-|$))/.test(config.model)) {
      const tiktoken = await loader('js-tiktoken');
      const tokenizer = config.encoding ? tiktoken.getEncoding(config.encoding) : tiktoken.encodingForModel(config.model || route.model);
      // Treat special-token-looking sequences as arbitrary source text.
      const count = value => tokenizer.encode(String(value), [], []).length;
      count('中 English 42');
      return { count, mode: 'model-tokenizer', backend: 'tiktoken' };
    }
  } catch (_) {
    return { count: estimateTokens, mode: 'estimated-tokens', backend: 'utf8-bytes', reason: 'tokenizer_unavailable' };
  }
  return { count: estimateTokens, mode: 'estimated-tokens', backend: 'utf8-bytes', reason: 'no_matching_tokenizer' };
}

async function resolveBudget(option, agent, llm, signal) {
  if (option === false) return { mode: 'characters', reason: 'disabled' };
  const config = option && typeof option === 'object' ? option : {};
  let route, metadata;
  try {
    route = agent && agent.model && typeof agent.model.current === 'function' ? await agent.model.current() : null;
    if (route && route.provider && route.model && llm && typeof llm.resolveModelInfo === 'function') {
      metadata = await llm.resolveModelInfo(route.provider, route.model, signal);
    }
  } catch (_) { /* Optional on older hosts. Explicit settings still work. */ }
  if (signal && signal.aborted) throw new Error('deep_read_summarize cancelled');
  const discovered = metadata && (metadata.context && metadata.context.contextWindow || metadata.contextWindow);
  const window = config.contextWindow || discovered;
  if (!Number.isInteger(window) || window < 4096 || window > 10000000) {
    return { mode: 'characters', reason: 'model_capacity_unavailable' };
  }
  const counter = await createCounter(config, route);
  const outputCap = metadata && metadata.defaultMaxTokens;
  const outputReserve = config.outputReserve ?? (Number.isInteger(outputCap) && outputCap > 0
    ? Math.min(outputCap, Math.floor(window / 3)) : Math.min(8192, Math.floor(window / 4)));
  const systemReserve = config.systemReserve ?? Math.min(8192, Math.floor(window / 4));
  const toolReserve = config.toolReserve ?? Math.min(2048, Math.floor(window / 10));
  const safetyReserve = config.safetyReserve ?? Math.ceil(window * 0.05);
  const inputBudget = window - outputReserve - systemReserve - toolReserve - safetyReserve;
  // Reserve room for the final note in each independent source audit, plus
  // the Map/QC task prompt and source-window descriptors.
  const sourceBudget = inputBudget - Math.min(outputReserve, Math.floor(inputBudget / 3)) - Math.min(2048, Math.floor(inputBudget / 5));
  const profile = {
    mode: counter.mode, backend: counter.backend, reason: counter.reason || null,
    model: config.model || (route && route.model) || null,
    capacitySource: config.contextWindow ? 'explicit' : 'parent-model-metadata',
    contextWindow: window, outputReserve, systemReserve, toolReserve, safetyReserve,
    inputBudget, sourceBudget, targetTokens: config.targetTokens ?? 12000,
    readMaxBytes: config.readMaxBytes ?? 48 * 1024,
    readMaxLineChars: config.readMaxLineChars ?? 1900,
    readMaxLines: config.readMaxLines ?? 1000
  };
  return { profile, count: counter.count };
}

// Boundary priorities at the END of each source line. A protected region
// (fenced code, display math, multi-line table) is split only when necessary.
function boundaryScores(lines) {
  const scores = [];
  let fence = '', math = '';
  const heading = /^\s{0,3}(?:#{1,6}\s+|(?:Chapter|Section)\s+\d+\b|第[一二三四五六七八九十\d]+[章节]|\d+(?:\.\d+)+[.)]?\s+\S.{0,80}$)/i;
  const table = line => /^\s*\|.*\|\s*$/.test(line || '');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], next = lines[i + 1] || '';
    const marker = line.match(/^\s{0,3}(\x60{3,}|~{3,})/);
    if (marker && !math) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && line.trim() === marker[1]) fence = '';
    }
    if (!fence && !marker) {
      if (/^\s*\$\$\s*$/.test(line)) math = math === '$$' ? '' : '$$';
      else if (/^\s*\\\[\s*$/.test(line) && !math) math = 'bracket';
      else if (/^\s*\\\]\s*$/.test(line) && math === 'bracket') math = '';
    }
    if (fence || math || (table(line) && table(next))) scores.push(-1);
    else if (heading.test(next) || /^\s*(?:={3,}|-{3,})\s*$/.test(line) && i > 0 && lines[i - 1].trim()) scores.push(3);
    else if (!line.trim() || !next.trim()) scores.push(2);
    else if (/[。！？.!?；;]\s*$/.test(line)) scores.push(1);
    else scores.push(0);
  }
  if (scores.length) scores[scores.length - 1] = 3;
  return scores;
}

function planChunks(lines, profile, count, maxChunks, preferredGroups = 1) {
  const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
  if (!Array.isArray(lines) || !lines.length) return fail('source_unavailable');
  if (profile.sourceBudget < 256 || profile.inputBudget < 512) return fail('insufficient_context_budget');
  const scores = boundaryScores(lines);
  const cumulative = [0], byteSums = [0];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Keep physical line numbers intact; offset/limit cannot recover a
    // truncated single line. Do not pretend it was fully read.
    const rendered = (i + 1) + ': ' + line + '\n';
    const bytes = estimateTokens(rendered);
    if (line.length > profile.readMaxLineChars || bytes > profile.readMaxBytes) return fail('unreadable_long_line', { line: i + 1 });
    const tokens = count(rendered);
    if (!Number.isInteger(tokens) || tokens < 0) return fail('invalid_tokenizer_count');
    cumulative.push(cumulative[i] + Math.max(1, tokens) + 1);
    byteSums.push(byteSums[i] + bytes);
  }
  const totalTokens = cumulative[lines.length];
  const hard = profile.sourceBudget;
  function pages(start, end, maxPages) {
    const windows = [];
    let first = start;
    while (first < end) {
      if (windows.length >= maxPages) return null;
      let last = Math.min(end, first + profile.readMaxLines);
      // Binary search for the largest page below the selected byte cap.
      let low = first + 1, high = last;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (byteSums[mid] - byteSums[first] <= profile.readMaxBytes) low = mid;
        else high = mid - 1;
      }
      last = low;
      windows.push({ startLine: first + 1, endLine: last });
      first = last;
    }
    return windows;
  }
  function measure(start, end, limit) {
    const base = cumulative[end] - cumulative[start];
    if (base + 64 > limit) return { estimatedTokens: Infinity };
    const windows = pages(start, end, Math.min(128, Math.floor((limit - base) / 64)));
    if (!windows) return { estimatedTokens: Infinity };
    const estimatedTokens = base + windows.length * 64;
    return { windows, estimatedTokens };
  }
  function build(limit, useStructure) {
    const chunks = [];
    for (let start = 0; start < lines.length;) {
      let low = start + 1, high = lines.length;
      if (measure(start, low, limit).estimatedTokens > limit) return null;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (measure(start, mid, limit).estimatedTokens <= limit) low = mid;
        else high = mid - 1;
      }
      let end = low;
      if (useStructure && end < lines.length) {
        // Favor nearby structure without forcing a tiny chunk or breaking a
        // hard context limit. Scan at most a bounded number of source lines.
        for (let i = low - 1; i > start && i >= low - 200; i--) {
          if (cumulative[i] - cumulative[start] < (cumulative[low] - cumulative[start]) * 0.82) break;
          if (scores[i - 1] > scores[end - 1]) end = i;
        }
      }
      const details = measure(start, end, limit);
      chunks.push({ startLine: start + 1, endLine: end, estimatedTokens: details.estimatedTokens, readWindows: details.windows,
        forcedBoundary: end < lines.length && scores[end - 1] < 0 });
      if (chunks.length > maxChunks) return null;
      start = end;
    }
    return chunks;
  }
  const desired = Math.min(maxChunks, Math.max(1, preferredGroups, Math.ceil(totalTokens / profile.targetTokens)));
  const target = Math.min(hard, Math.max(256, Math.ceil(totalTokens / desired * 1.08) + 64));
  const chunks = build(target, true) || build(hard, true) || build(hard, false);
  if (!chunks) return fail('chunk_limit_exceeded', { totalTokens, maxChunks, sourceBudget: hard });
  return { ok: true, chunks, totalTokens };
}

module.exports = { estimateTokens, createCounter, resolveBudget, boundaryScores, planChunks };
