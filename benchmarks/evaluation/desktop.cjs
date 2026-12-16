'use strict';

// Offline verification of a single, explicitly chosen Desktop session.
// This is a delivery receipt, never an assertion of GUI consent or host identity.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { SOURCE, normalizeSavedNote } = require('../../scripts/e2e-dsh');
const { hashSourceBytes, decodeSourceBytes } = require('../../lib/source-proof');
const { fixtureProof, verifyReading } = require('./live-smoke.cjs');
const MAX_BYTES = 32 * 1024 * 1024;

function check(value, code) {
  if (!value) throw new Error(code);
}

function parse(s) {
  try { return JSON.parse(s); } catch { throw new Error('invalid_json'); }
}

function readFile(file) {
  const st = fs.lstatSync(file);
  check(st.isFile() && st.size > 0 && st.size <= MAX_BYTES, 'invalid_file');
  return fs.readFileSync(file);
}

// Desktop appends independent Zstandard frames. A single sync call can return
// only the first frame, or a partial result if the input ended mid-frame.
function readJournal(file) {
  const stored = readFile(file);
  if (!file.endsWith('.jsonl.zstd')) return { stored, journal: stored };
  check(typeof zlib.zstdDecompressSync === 'function', 'zstd_unavailable');
  // One extra byte lets us detect an unfinished last frame. A complete frame
  // stops exactly at its boundary and must never consume the extra byte.
  const input = Buffer.concat([stored, Buffer.alloc(1)]);
  const chunks = [];
  let offset = 0, remaining = MAX_BYTES;
  while (offset < stored.length) {
    check(remaining > 0, 'invalid_zstd_journal');
    let frame;
    try {
      frame = zlib.zstdDecompressSync(input.subarray(offset), { info: true, maxOutputLength: remaining });
    } catch { throw new Error('invalid_zstd_journal'); }
    const count = frame.engine.bytesWritten;
    check(Number.isSafeInteger(count) && count > 0 && count <= stored.length - offset, 'invalid_zstd_journal');
    offset += count;
    remaining -= frame.buffer.length;
    if (frame.buffer.length) chunks.push(frame.buffer);
  }
  check(chunks.length > 0, 'invalid_zstd_journal');
  return { stored, journal: Buffer.concat(chunks) };
}

function verifyDesktop(work, journalFile, expectedProvider = 'deepseek-official') {
  check(expectedProvider === 'deepseek-official' || expectedProvider === 'deepseek-account', 'invalid_expected_provider');
  work = fs.realpathSync.native(work);
  const input = path.join(work, 'input.md');
  const bytes = readFile(input);
  check(bytes.equals(readFile(SOURCE)), 'wrong_fixture');
  const source = fixtureProof(bytes);
  const output = path.join(work, 'output');
  check(fs.lstatSync(output).isDirectory(), 'invalid_output_directory');
  const names = fs.readdirSync(output).filter(n => /\.md$/i.test(n));
  check(names.length === 1, 'ambiguous_output');
  const file = path.join(output, names[0]);
  const saved = readFile(file);
  const matches = name => typeof name === 'string' && path.resolve(work, name) === file;
  const same = s => typeof s === 'string' && normalizeSavedNote(s) === normalizeSavedNote(decodeSourceBytes(saved));

  const { stored, journal } = readJournal(journalFile);
  const [header, ...rows] = decodeSourceBytes(journal).trim().split(/\r?\n/).map(parse);
  check(header?.type === 'session' && /^session-[\w-]+$/.test(header.id) &&
    path.basename(path.dirname(journalFile)) === header.id && (!header.cwd || path.resolve(header.cwd) === work) &&
    !rows.some(r => r.type === 'session' || (r.sessionId && r.sessionId !== header.id)), 'wrong_session');
  const calls = rows.filter(r => r.type === 'tool/call');
  const results = rows.filter(r => r.type === 'tool/result' && r.surfaceOp === 'append');
  let cursor = -1;
  function receipt(name) {
    const named = calls.filter(r => r.data?.name === name);
    check(named.length === 1, 'missing_or_duplicate_' + name);
    const call = named[0], id = call.data.callId;
    check(typeof id === 'string' && id && calls.filter(r => r.data?.callId === id).length === 1, 'bad_call_id');
    const found = results.filter(r => r.data?.message?.toolCallId === id);
    check(found.length === 1 && !found[0].data.error && !found[0].data.message.isError, 'failed_or_missing_' + name);
    check(rows.indexOf(call) > cursor && rows.indexOf(found[0]) > rows.indexOf(call), 'out_of_order');
    cursor = rows.indexOf(found[0]);
    return { args: parse(call.data.arguments), meta: found[0].data.meta, content: found[0].data.message.content };
  }

  const tool = receipt('deep_read_summarize');
  const args = tool.args;
  check(typeof args.input === 'string' && path.resolve(work, args.input) === input && args.type === 'auto' &&
    args.options?.lengthMode === 'concise' && args.options.minWords === 1 &&
    !args.options.readCache && !args.options.resumeReads, 'wrong_request');
  check(tool.content?.length === 1 && tool.content[0].type === 'text', 'no_full_result');
  const value = parse(tool.content[0].text);
  check(matches(value.filePath) && value.delivery?.status === 'returned' && same(value.note), 'wrong_delivery');
  const provider = value.modelProvider;
  check(provider?.id === 'dsh-managed' && provider.target?.mode === 'delegated' &&
    provider.requestedRoute?.provider === expectedProvider && typeof provider.requestedModel === 'string' &&
    provider.requestedModel.trim() && provider.requestedRoute.model === provider.requestedModel, 'wrong_route');
  const data = value.qualityEvidence;
  const verified = verifyReading({
    status: value.ok === true ? 'completed' : 'failed', contractVersion: value.contractVersion,
    qualityPassed: value.qualityPassed, sourceStatus: value.sourceStatus, coverageComplete: value.coverageComplete,
    failedChunks: data.failedChunkIds, citations: data.citations, citationVerification: value.citationVerification?.status,
    note: value.note, evidence: { sourceSha256: data.sourceSha256, sourceLineCount: data.totalLines, modelCalls: data.modelCalls,
      citationEvidence: data.citationChecks.map(({ quote, sourceQuote, startLine, endLine, verified }) =>
        ({ quote, sourceQuote, range: verified === true ? { startLine, endLine } : null })) }
  }, source, 'dsh-managed');
  const write = receipt('write');
  check(matches(write.args.file_path) && same(write.args.content) && write.meta?.operation === 'create' &&
    matches(write.meta.path), 'wrong_write');
  const read = receipt('read'), lines = read.meta?.lines;
  check(matches(read.args.file_path) && matches(read.meta?.path) && read.meta.offset === 1 && Array.isArray(lines) &&
    lines.length === read.meta.totalLines && lines.every((row, i) => row.number === i + 1 && typeof row.text === 'string') &&
    same(lines.map(l => l.text).join('\n')), 'incomplete_readback');

  return { deliveryVerified: true, guiAuthorization: 'pending', hostVersion: 'pending', installedPackage: 'pending',
    requestedProvider: expectedProvider, storedJournalSha256: hashSourceBytes(stored),
    sourceSha256: source.sha256, noteSha256: hashSourceBytes(saved), journalSha256: hashSourceBytes(journal),
    contractVersion: verified.contractVersion, provider: 'dsh-managed', verifiedCitations: verified.citations.length };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const account = args[0] === '--account';
    if (account) args.shift();
    check(args.length === 2 && !args[0].startsWith('--'), 'expected_work_directory_and_session_jsonl');
    const expectedProvider = account ? 'deepseek-account' : 'deepseek-official';
    console.log(JSON.stringify(verifyDesktop(args[0], args[1], expectedProvider), null, 2));
  } catch (err) {
    // A parser or OS exception may contain a private path or part of a session.
    console.error(/^[a-z_]{3,64}$/.test(err.message) ? err.message : 'unverified_desktop_delivery');
    process.exitCode = 1;
  }
}

module.exports = { verifyDesktop, readJournal };
