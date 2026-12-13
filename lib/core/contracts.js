'use strict';

// RFC-001 v1. Shared by Core, host adapters, and model providers.
// Ports carry runtime handles. Requests, observations, events, and results are plain data.
const CONTRACT_VERSION = 1;
const PHASES = Object.freeze(/** @type {const} */ ([
  'acquire', 'classify', 'plan', 'map', 'reduce', 'verify', 'repair'
]));
const MODEL_PHASES = Object.freeze(/** @type {const} */ (['classify', 'map', 'reduce', 'verify', 'repair']));
const SOURCE_STATUSES = Object.freeze(/** @type {const} */ (['complete', 'partial', 'unknown']));
const CITATION_STATUSES = Object.freeze(/** @type {const} */ (['verified', 'mismatch', 'unverified', 'not_applicable']));
const ERROR_CODES = Object.freeze(/** @type {const} */ ([
  'unsupported_capability', 'policy_denied', 'source_unavailable', 'source_changed', 'budget_exceeded',
  'invalid_output', 'auth_failed', 'rate_limited', 'timeout', 'unavailable', 'cancelled'
]));
const DELIVERY_REASONS = Object.freeze(/** @type {const} */ (['conflict', 'access_denied', 'write_failed', 'cancelled']));

/** @typedef {(typeof PHASES)[number]} Phase */
/** @typedef {(typeof MODEL_PHASES)[number]} ModelPhase */
/** @typedef {(typeof SOURCE_STATUSES)[number]} SourceStatus */
/** @typedef {(typeof CITATION_STATUSES)[number]} CitationStatus */
/** @typedef {(typeof ERROR_CODES)[number]} ErrorCode */
/** @typedef {{code: ErrorCode, message: string}} Problem */
/** @typedef {{runId: string, seq: number, phase: Phase, state: string, chunkId?: string}} RunEvent */

/**
 * The run controls the clock, the deadline, the signal shared by all ports,
 * and the ordered event stream. Supply a fixed clock for replay.
 * @typedef {object} RunControl
 * @property {string} runId
 * @property {AbortSignal} signal
 * @property {number} deadlineAtMs
 * @property {() => number} now
 * @property {(event: RunEvent) => void} emit
 */

/** @typedef {{kind: 'local_text', ref: string}} SourceRef */
/** @typedef {{startLine: number, endLine: number}} LineRange One-based, inclusive physical lines. */
/** @typedef {{number: number, text: string}} SourceLine */
/** @typedef {{id: string, sha256: string, lineCount: number, status: SourceStatus}} SourceSnapshot */
/** @typedef {{snapshotId: string, sha256: string, lines: readonly SourceLine[], complete: boolean}} LinePage */
/** @typedef {{snapshotIntact: boolean, inputStable: boolean | null}} SourceConfirmation */

/**
 * The host supplies the stable bytes and enforces its own read scope.
 * Hash the original UTF-8 bytes and preserve physical line numbers across pages.
 * @typedef {object} SourcePort
 * @property {(source: SourceRef, signal: AbortSignal) => Promise<SourceSnapshot>} acquire
 * @property {(snapshot: SourceSnapshot, range: LineRange, signal: AbortSignal) => Promise<LinePage>} readLines
 * @property {(snapshot: SourceSnapshot, signal: AbortSignal) => Promise<SourceConfirmation>} confirm
 */

/** @typedef {{chunkId: string, range: LineRange, note: string}} CompletedChunk */
/**
 * The key is opaque and scoped to the host's workspace storage.
 * @typedef {object} CheckpointStore
 * @property {(key: string, signal: AbortSignal) => Promise<CompletedChunk | null>} read
 * @property {(key: string, value: CompletedChunk, signal: AbortSignal) => Promise<void>} write
 */

/** @typedef {{mode: 'direct', origin: string} | {mode: 'delegated' | 'replay'}} ModelTarget */
/**
 * @typedef {object} HostPorts
 * @property {SourcePort} source
 * @property {{maxLines: number, maxBytes: number, maxLineChars: number}} readLimits
 * @property {number} maxInFlight
 * @property {CheckpointStore} [checkpoints]
 * @property {(target: ModelTarget, source: SourceRef, signal: AbortSignal) => Promise<'allowed' | 'denied'>} authorizeModel
 */

/**
 * @typedef {object} ReadOptions
 * @property {'standard' | 'concise'} [lengthMode]
 * @property {number} [minWords]
 * @property {boolean} [fastMode]
 * @property {'obsidian' | 'generic' | 'minimal'} [frontmatter]
 * @property {boolean} [requireCitations]
 * @property {number} [maxChunks]
 * @property {number} [readConcurrency]
 * @property {number} [readRetries]
 * @property {number} [maxRetries]
 * @property {'auto' | false | {contextWindow: number, outputReserve?: number}} [contextBudget]
 * @property {boolean} [readCache] Reuse and publish quality-checked Map notes. Defaults to false.
 * @property {boolean} [resumeReads] Reuse and save completed Map chunks during a run. Defaults to false.
 */
/**
 * @typedef {object} ReadRequest
 * @property {typeof CONTRACT_VERSION} contractVersion
 * @property {SourceRef} source
 * @property {'auto' | 'book' | 'paper' | 'video' | 'blog' | 'web'} [typeHint]
 * @property {string} modelRef
 * @property {Readonly<ReadOptions>} options
 */

/** @typedef {{quote: string, location: LineRange | null, status: CitationStatus}} Citation */
/** @typedef {{quote: string, sourceQuote: string, range: LineRange}} CitationEvidence */
/** @typedef {{status: CitationStatus, citations: readonly Citation[]}} CitationProof */
/**
 * @typedef {object} ReadEvidence
 * @property {string} sourceSha256
 * @property {number} sourceLineCount
 * @property {readonly LineRange[]} ranges
 * @property {readonly CitationEvidence[]} citationEvidence
 * @property {readonly {callId: string, phase: ModelPhase, observation: ModelObservation}[]} modelCalls
 */
/**
 * @typedef {object} CompletedRead
 * @property {'completed'} status
 * @property {typeof CONTRACT_VERSION} contractVersion
 * @property {string} note
 * @property {string} suggestedName
 * @property {SourceStatus} sourceStatus
 * @property {boolean} coverageComplete
 * @property {readonly string[]} failedChunks
 * @property {CitationStatus} citationVerification
 * @property {readonly Citation[]} citations
 * @property {ReadEvidence} evidence
 * @property {boolean} qualityPassed
 * @property {readonly string[]} issues
 */
/** @typedef {CompletedRead | {status: 'failed' | 'cancelled', contractVersion: typeof CONTRACT_VERSION, stage: Phase, error: Problem}} ReadResult */

/** @typedef {{mode: 'return' | 'save', destination?: string, replace?: boolean}} DeliveryRequest */
/** @typedef {{status: 'returned' | 'saved' | 'not_saved', reason?: (typeof DELIVERY_REASONS)[number], path?: string}} DeliveryResult */
/**
 * A completed read can be returned or saved separately from its quality verdict.
 * @typedef {object} HostAdapter
 * @property {(input: unknown, control: RunControl) => Promise<{request: ReadRequest, ports: HostPorts}>} open
 * @property {(read: CompletedRead, request: DeliveryRequest, control: RunControl) => Promise<DeliveryResult>} deliver
 */

/**
 * Revision identifies an immutable model version. Mutable aliases and
 * unobserved revisions are represented with null.
 * @typedef {{provider: string | null, model: string | null, revision: string | null}} ModelRoute
 */
/** @typedef {{inputTokens: number | null, outputTokens: number | null}} TokenUsage */
/** @typedef {{route: ModelRoute | null, usage: TokenUsage | null}} ModelObservation */
/**
 * @typedef {object} ModelProfile
 * @property {number | null} contextWindow
 * @property {number | null} maxOutputTokens
 * @property {'enforced' | 'estimated'} outputLimit
 * @property {'schema' | 'json_text' | 'none'} structuredOutput
 * @property {number} maxInFlight
 * @property {ModelRoute | null} resolvedRoute The pinned route for this model reference, when known.
 */
/** @typedef {{role: 'system' | 'user', content: string}} ModelMessage */
/** @typedef {{kind: 'text'} | {kind: 'structured', schema: Readonly<Record<string, unknown>>}} ModelOutputRequest */
/** @typedef {{kind: 'text', text: string} | {kind: 'json', value: unknown}} ModelOutput */
/**
 * @typedef {object} ModelRequest
 * @property {string} callId
 * @property {ModelPhase} phase
 * @property {string} modelRef
 * @property {readonly ModelMessage[]} messages
 * @property {ModelOutputRequest} output
 * @property {number} maxOutputTokens
 * @property {number} deadlineAtMs
 */
/**
 * Providers represent unobserved routes and usage with null.
 * @typedef {ModelObservation & (
 *   {status: 'completed', output: ModelOutput} |
 *   {status: 'stopped', reason: 'length' | 'policy' | 'cancelled'} |
 *   {status: 'failed', error: Problem}
 * )} ModelResult
 */
/**
 * Keep Provider generation defaults stable for a pinned modelRef. A change
 * of those defaults needs a distinct reference for persistent Map reuse.
 * @typedef {Readonly<{id: string, target: ModelTarget}> & {
 *   describeModel: (modelRef: string, signal: AbortSignal) => Promise<ModelProfile>,
 *   countTokens?: (request: ModelRequest, signal: AbortSignal) => Promise<{count: number, kind: 'tokenizer' | 'estimate'}>,
 *   generate: (request: ModelRequest, signal: AbortSignal) => Promise<ModelResult>
 * }} ModelProvider
 */

/** @typedef {(request: ReadRequest, ports: HostPorts, provider: ModelProvider, control: RunControl) => Promise<ReadResult>} Read */
/** @typedef {(input: {note: string, requireCitations: boolean, snapshot: SourceSnapshot, evidence: readonly CitationEvidence[]}, source: SourcePort, signal: AbortSignal) => Promise<CitationProof>} VerifyCitations */

/**
 * @param {unknown} value
 * @returns {value is LineRange}
 */
function isLineRange(value) {
  if (!value || typeof value !== 'object' || !('startLine' in value) || !('endLine' in value)) return false;
  const { startLine, endLine } = value;
  return typeof startLine === 'number' && typeof endLine === 'number' &&
    Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) && startLine >= 1 && endLine >= startLine;
}

/**
 * @param {unknown} value
 * @returns {value is CompletedChunk}
 */
function isCompletedChunk(value) {
  return !!value && typeof value === 'object' &&
    'chunkId' in value && typeof value.chunkId === 'string' && !!value.chunkId.trim() &&
    'range' in value && isLineRange(value.range) &&
    'note' in value && typeof value.note === 'string' && !!value.note.trim();
}

/**
 * Check the output mode a provider advertises. Core validates the returned value against the schema.
 * @param {ModelProfile} profile
 * @param {ModelOutputRequest} output
 */
function supportsModelOutput(profile, output) {
  return output.kind === 'text' ||
    (output.kind === 'structured' && (profile.structuredOutput === 'schema' || profile.structuredOutput === 'json_text'));
}

module.exports = Object.freeze({
  CONTRACT_VERSION, PHASES, MODEL_PHASES, SOURCE_STATUSES, CITATION_STATUSES,
  ERROR_CODES, DELIVERY_REASONS, isLineRange, isCompletedChunk, supportsModelOutput
});
