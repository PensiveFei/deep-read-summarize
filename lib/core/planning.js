'use strict';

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

/**
 * Compute reserves from explicit settings or injected ModelProfile capacity.
 * Host discovery and tokenizer loading happen before calling this function.
 * @param {false | 'auto' | {contextWindow?: number, outputReserve?: number, systemReserve?: number,
 *   toolReserve?: number, safetyReserve?: number, targetTokens?: number}} option
 * @param {Partial<Pick<import('./contracts').ModelProfile, 'contextWindow' | 'maxOutputTokens'>>} [capacity]
 */
function resolveContextBudget(option, capacity) {
  if (option === false) return { mode: 'characters', reason: 'disabled' };
  const config = option && typeof option === 'object' ? option : {};
  const contextWindow = config.contextWindow || capacity?.contextWindow;
  if (!Number.isInteger(contextWindow) || contextWindow < 4096 || contextWindow > 10000000) {
    return { mode: 'characters', reason: 'model_capacity_unavailable' };
  }
  const outputCap = capacity?.maxOutputTokens;
  const outputReserve = config.outputReserve ?? (Number.isInteger(outputCap) && outputCap > 0
    ? Math.min(outputCap, Math.floor(contextWindow / 3)) : Math.min(8192, Math.floor(contextWindow / 4)));
  const systemReserve = config.systemReserve ?? Math.min(8192, Math.floor(contextWindow / 4));
  const toolReserve = config.toolReserve ?? Math.min(2048, Math.floor(contextWindow / 10));
  const safetyReserve = config.safetyReserve ?? Math.ceil(contextWindow * 0.05);
  const inputBudget = contextWindow - outputReserve - systemReserve - toolReserve - safetyReserve;
  // Make room for the final note and source-window descriptors in each audit.
  const sourceBudget = inputBudget - Math.min(outputReserve, Math.floor(inputBudget / 3)) -
    Math.min(2048, Math.floor(inputBudget / 5));
  return { profile: {
    contextWindow, outputReserve, systemReserve, toolReserve, safetyReserve,
    inputBudget, sourceBudget, targetTokens: config.targetTokens ?? 12000
  } };
}

// Boundary priorities at the END of each source line. A protected region
// (heading with body, fenced code, display math, multi-line table) is kept together where feasible.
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
    if (fence || math || heading.test(line) || (table(line) && table(next))) scores.push(-1);
    else if (heading.test(next) || /^\s*(?:={3,}|-{3,})\s*$/.test(line) && i > 0 && lines[i - 1].trim()) scores.push(3);
    else if (!line.trim() || !next.trim()) scores.push(2);
    else if (/[。！？.!?；;]\s*$/.test(line)) scores.push(1);
    else scores.push(0);
  }
  if (scores.length) scores[scores.length - 1] = 3;
  return scores;
}

/**
 * Plan 1-based inclusive ranges on complete physical lines. Read byte limits
 * use the UTF-8 text joined with LF by default, as in the v1 local SourcePort.
 * Adapters can supply the byte length of each rendered read row and separator.
 * The model counter receives a numbered line and its 1-based line number.
 * Supply precomputed counts by line number for an asynchronous tokenizer.
 * An omitted counter uses the UTF-8 byte estimate.
 * @param {readonly string[]} lines
 * @param {{budget: {inputBudget: number, sourceBudget: number, targetTokens: number},
 *   readLimits: import('./contracts').HostPorts['readLimits'], maxChunks: number, preferredGroups?: number,
 *   countTokens?: (text: string, lineNumber: number) => number,
 *   readLineBytes?: (line: string, lineNumber: number) => number, readSeparatorBytes?: number}} options
 * @returns {{ok: true, chunks: (import('./contracts').LineRange & {estimatedTokens: number,
 *   readWindows: import('./contracts').LineRange[], forcedBoundary: boolean})[], totalTokens: number} |
 *   {ok: false, reason: string, line?: number, totalTokens?: number, maxChunks?: number, sourceBudget?: number}}
 */
function planChunks(lines, {
  budget, readLimits, maxChunks, preferredGroups = 1,
  countTokens = estimateTokens, readLineBytes = estimateTokens, readSeparatorBytes = 1
}) {
  const fail = (reason, extra = {}) => ({ ok: /** @type {const} */ (false), reason, ...extra });
  if (!Array.isArray(lines) || !lines.length) return fail('source_unavailable');
  const { sourceBudget: hard, inputBudget, targetTokens } = budget;
  if (!Number.isSafeInteger(hard) || hard < 256 || !Number.isSafeInteger(inputBudget) || inputBudget < 512 || hard > inputBudget) {
    return fail('insufficient_context_budget');
  }
  const { maxLines, maxBytes, maxLineChars } = readLimits;
  if (![maxLines, maxBytes, maxLineChars].every(value => Number.isSafeInteger(value) && value > 0) ||
      !Number.isSafeInteger(readSeparatorBytes) || readSeparatorBytes < 0) return fail('invalid_read_limits');
  if (![maxChunks, preferredGroups, targetTokens].every(value => Number.isSafeInteger(value) && value > 0)) {
    return fail('invalid_chunk_limits');
  }

  const scores = boundaryScores(lines);
  const cumulative = [0], byteSums = [0];
  const tokensPerPage = 64;
  let oversizedLine = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], number = i + 1;
    const bytes = readLineBytes(line, number);
    if (!Number.isSafeInteger(bytes) || bytes < 0) return fail('invalid_read_limits');
    if (line.length > maxLineChars || bytes > maxBytes) return fail('unreadable_long_line', { line: number });
    // The model sees a numbered rendering even when the source port returns raw lines.
    const tokens = countTokens(number + ': ' + line + '\n', number);
    if (!Number.isSafeInteger(tokens) || tokens < 0) return fail('invalid_tokenizer_count', { line: number });
    const lineTokens = Math.max(1, tokens) + 1;
    const nextTotal = cumulative[i] + lineTokens;
    if (!Number.isSafeInteger(nextTotal)) return fail('invalid_tokenizer_count', { line: number });
    const nextBytes = byteSums[i] + bytes + readSeparatorBytes;
    if (!Number.isSafeInteger(nextBytes)) return fail('invalid_read_limits');
    if (lineTokens + tokensPerPage > hard && !oversizedLine) oversizedLine = number;
    cumulative.push(nextTotal);
    byteSums.push(nextBytes);
  }
  const totalTokens = cumulative[lines.length];
  if (oversizedLine) return fail('line_exceeds_context_budget', { line: oversizedLine, totalTokens, maxChunks, sourceBudget: hard });

  function pages(start, end, maxPages) {
    const windows = [];
    let first = start;
    while (first < end) {
      if (windows.length >= maxPages) return null;
      let low = first + 1, high = Math.min(end, first + maxLines);
      // Binary search for the largest page within the byte cap. A page has no trailing separator.
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (byteSums[mid] - byteSums[first] - readSeparatorBytes <= maxBytes) low = mid;
        else high = mid - 1;
      }
      windows.push({ startLine: first + 1, endLine: low });
      first = low;
    }
    return windows;
  }

  function measure(start, end, limit) {
    const base = cumulative[end] - cumulative[start];
    if (base + tokensPerPage > limit) return { estimatedTokens: Infinity };
    const windows = pages(start, end, Math.min(128, Math.floor((limit - base) / tokensPerPage)));
    if (!windows) return { estimatedTokens: Infinity };
    return { windows, estimatedTokens: base + windows.length * tokensPerPage };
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
        const nearbyTokens = (cumulative[low] - cumulative[start]) * 0.82;
        for (let i = low - 1; i > start; i--) {
          // Look farther back for the start of a protected block. The nearby
          // preference keeps ordinary heading and paragraph cuts balanced.
          if (scores[end - 1] >= 0 && (i < low - 200 || cumulative[i] - cumulative[start] < nearbyTokens)) break;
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

  const desired = Math.min(maxChunks, Math.max(1, preferredGroups, Math.ceil(totalTokens / targetTokens)));
  const target = Math.min(hard, Math.max(256, Math.ceil(totalTokens / desired * 1.08) + tokensPerPage));
  let chunks = build(target, true);
  const forced = chunks ? chunks.filter(chunk => chunk.forcedBoundary).length : Infinity;
  if (forced > 0 && target < hard) {
    const relaxed = build(hard, true);
    if (relaxed && relaxed.filter(chunk => chunk.forcedBoundary).length < forced) chunks = relaxed;
  }
  if (!chunks) chunks = build(hard, false);
  if (!chunks) return fail('chunk_limit_exceeded', { totalTokens, maxChunks, sourceBudget: hard });
  return { ok: true, chunks, totalTokens };
}

// Character-balanced ranges for a model without a known context budget.
function balanceLines(lines, maxGroups) {
  if (!Number.isInteger(maxGroups) || maxGroups < 1 || maxGroups > 12) throw new Error('maxGroups must be an integer in 1..12');
  const totalLines = lines.length;
  const cumulative = [0];
  for (const line of lines) {
    let length = 0;
    for (const _character of line) length++;
    cumulative.push(cumulative[cumulative.length - 1] + Math.max(1, length));
  }
  const totalWeight = cumulative[totalLines];
  const candidates = [];
  for (let groups = 1; groups <= Math.min(maxGroups, totalLines); groups++) {
    const endLines = [];
    let previous = 0;
    for (let group = 1; group < groups; group++) {
      const min = previous + 1;
      const max = totalLines - (groups - group);
      const target = totalWeight * group / groups;
      let low = min, high = max;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (cumulative[middle] < target) low = middle + 1;
        else high = middle;
      }
      let boundary = low;
      if (low > min && Math.abs(cumulative[low - 1] - target) <= Math.abs(cumulative[low] - target)) boundary = low - 1;
      // Prefer the end of a paragraph within a small workload tolerance, so
      // structure is preserved without creating markedly lopsided chunks.
      const tolerance = totalWeight / groups * 0.05;
      let bestParagraph = -1;
      let bestDistance = Infinity;
      for (let candidate = Math.max(min, boundary - 30); candidate <= Math.min(max, boundary + 30); candidate++) {
        if (lines[candidate - 1].trim() !== '') continue;
        const distance = Math.abs(cumulative[candidate] - target);
        if (distance <= Math.abs(cumulative[boundary] - target) + tolerance && distance < bestDistance) {
          bestParagraph = candidate;
          bestDistance = distance;
        }
      }
      if (bestParagraph !== -1) boundary = bestParagraph;
      endLines.push(boundary);
      previous = boundary;
    }
    endLines.push(totalLines);
    candidates.push({ groups, endLines });
  }
  return { totalLines, candidates };
}

module.exports = { estimateTokens, resolveContextBudget, boundaryScores, planChunks, balanceLines };
