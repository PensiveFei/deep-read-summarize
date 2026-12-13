'use strict';

// Compatibility adapter for DSH budget metadata, local tokenizers and read windows.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { estimateTokens, resolveContextBudget, boundaryScores, planChunks: planCoreChunks } = require('./core/planning');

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
  if (option === false) return resolveContextBudget(option);
  const config = option && typeof option === 'object' ? option : {};
  let route, metadata;
  try {
    route = agent && agent.model && typeof agent.model.current === 'function' ? await agent.model.current() : null;
    if (route && route.provider && route.model && llm && typeof llm.resolveModelInfo === 'function') {
      metadata = await llm.resolveModelInfo(route.provider, route.model, signal);
    }
  } catch (_) { /* Optional on older hosts. Explicit settings still work. */ }
  if (signal && signal.aborted) throw new Error('deep_read_summarize cancelled');
  const resolved = resolveContextBudget(config, {
    contextWindow: metadata && (metadata.context && metadata.context.contextWindow || metadata.contextWindow),
    maxOutputTokens: metadata && metadata.defaultMaxTokens
  });
  if (!resolved.profile) return resolved;
  const counter = await createCounter(config, route);
  const profile = {
    mode: counter.mode, backend: counter.backend, reason: counter.reason || null,
    model: config.model || (route && route.model) || null,
    capacitySource: config.contextWindow ? 'explicit' : 'parent-model-metadata',
    ...resolved.profile,
    readMaxBytes: config.readMaxBytes ?? 48 * 1024,
    readMaxLineChars: config.readMaxLineChars ?? 1900,
    readMaxLines: config.readMaxLines ?? 1000
  };
  return { profile, count: counter.count };
}

function planChunks(lines, profile, count, maxChunks, preferredGroups = 1) {
  // DSH read responses include the line prefix and a newline for each row.
  const result = planCoreChunks(lines, {
    budget: profile, countTokens: count, maxChunks, preferredGroups,
    readLimits: { maxLines: profile.readMaxLines, maxBytes: profile.readMaxBytes, maxLineChars: profile.readMaxLineChars },
    readLineBytes: (line, number) => estimateTokens(number + ': ' + line + '\n'),
    readSeparatorBytes: 0
  });
  if (result.reason === 'line_exceeds_context_budget') {
    const { totalTokens, sourceBudget } = result;
    return { ok: false, reason: 'chunk_limit_exceeded', totalTokens, maxChunks, sourceBudget };
  }
  if (result.reason === 'invalid_tokenizer_count') return { ok: false, reason: result.reason };
  return result;
}

module.exports = { estimateTokens, createCounter, resolveBudget, boundaryScores, planChunks };
