// ============================================================================
// deep-read-summarize — DSH plugin entry
// ============================================================================
// 标准 Cordis 插件（DSH 0.1.x / 0.2.x 契约，已在 0.2.0-rc.2 实测）：导出 name + inject + apply(ctx, config)。
// apply() 将插件自带的 SKILL.md 注册为运行时技能，并把 workflow 的
// meta + 自包含 script + args 示例嵌入技能内容，使模型可直接用 workflow
// 工具执行精读流程。
//
// config：插件级默认 options（cordis.patch.yml 的 config 段）。此前 apply()
// 收了 config 却从不读它——配置文件里写的那些键全是空转。现在这些键会被
// 校验、合并进技能里的 args 示例，成为该 profile 的默认值。
//
// 同时保留 load / workflow / parsers / schemas 导出，兼容旧式加载读取。
// 安装方式（dsh profile 目录）: pnpm add ./xxx.tgz → dsh.profile.bundles 追加
// ============================================================================

const { readFileSync } = require('node:fs');
const path = require('node:path');

const workflow = require('./workflow');
const parsers = require('./parsers');
const schemas = require('./schemas');
const { DEFAULT_OPTIONS, normalizeWorkflowOptions } = require('./lib/options');
const readCache = require('./lib/read-cache');
const sourceProof = require('./lib/source-proof');
const quality = require('./lib/quality');
const contextBudget = require('./lib/context-budget');
const { createDshCoreRoute, selectDshDirectProfile } = require('./lib/composition/dsh');

module.exports.name = 'deep-read-summarize';
module.exports.inject = ['skills'];

/**
 * 归一化插件 config：只认白名单里的键，类型不符就告警并忽略（不抛错，
 * 免得一个拼错的配置项把整个 profile 拖死）。
 * 支持 `config: { outputDir: ... }` 与 `config: { options: { outputDir: ... } }` 两种写法。
 */
function normalizeOptions(config) {
  let raw = config && Object.prototype.hasOwnProperty.call(config, 'options') ? config.options : config;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw === config) {
    raw = Object.assign({}, raw);
    delete raw.customParsersDir; // plugin-only executable extension directory
    delete raw.coreLocalText; // trusted profile opt-in, never a tool option
  }
  return normalizeWorkflowOptions(raw, { mode: 'config', warn: function (message) { console.warn(message); } });
}

function configuredRegistry(config) {
  if (!config || !Object.prototype.hasOwnProperty.call(config, 'customParsersDir')) return parsers.registry;
  const dir = config.customParsersDir;
  if (typeof dir !== 'string' || !dir.trim() || /[\u0000\r\n]/.test(dir)) {
    console.warn('[deep-read-summarize] ignoring config.customParsersDir — expected a non-empty directory path');
    return parsers.registry;
  }
  return new parsers.ParserRegistry({ customParsersDir: dir });
}

/** 组装技能内容：SKILL.md + workflow meta/script/args 示例（script 为自包含版本）。 */
function buildSkillContent(config = {}, runtime = {}) {
  const skillDir = path.join(__dirname, 'skills', 'deep-read-summarize');
  const body = readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const argsExample = {
    input: '<链接或本地路径>',
    type: 'auto',
    options: normalizeOptions(config)
  };
  if (runtime.toolName) {
    return [body.trim(), '', '## 调用精读工具',
      '调用 `' + runtime.toolName + '`，只提交 input / type / options。工具返回完整 note 与建议 filePath；必须按上文执行同名文件询问、落盘和质量报告。',
      'args 示例（options 是本 profile 的默认值；选择 lengthMode 预设时，省略用户未明确指定的 minWords 和 fastMode，以免示例默认值覆盖预设）：',
      '```json', JSON.stringify(argsExample, null, 2), '```'].join('\n');
  }
  if (runtime.direct ?? Boolean(selectDshDirectProfile(config))) {
    return [body.trim(), '', '## 精读工具不可用',
      '当前 profile 选择了直连 DeepSeek。请报告精读工具暂不可用。需要使用其他线路时，由 profile 管理者显式切换。'
    ].join('\n');
  }
  return [
    body.trim(),
    '',
    '## 使用 workflow 工具执行',
    '当用户给出书籍/论文/视频/网页并要求深度精读时，调用 `workflow` 工具，按下面的 meta + script + args 提交。',
    '',
    'meta：',
    '```json',
    JSON.stringify(workflow.meta, null, 2),
    '```',
    '',
    'script（完整脚本，原样填入 script 参数；脚本已自包含解析器，无需宿主注入）：',
    '```javascript',
    workflow.buildSelfContainedScript(runtime.registry || configuredRegistry(config)),
    '```',
    '',
    'args 示例（options 是本 profile 的默认值；选择 lengthMode 预设时，省略用户未明确指定的 minWords 和 fastMode，以免示例默认值覆盖预设）：',
    '```json',
    JSON.stringify(argsExample, null, 2),
    '```'
  ].join('\n');
}

// This is the public DSH WorkflowEngine.start / ToolDefinition contract used
// by dsh-tool-workflow itself. Optional services keep older profiles working.
function optionalService(ctx, name) {
  if (typeof ctx.get === 'function') return ctx.get(name);
  return ctx[name];
}

function readingTool(engine, defaults, registry, getLlm, runCore) {
  return {
    name: 'deep_read_summarize',
    description: '深度精读书籍、论文、视频、博客文章、代码仓库或网页，返回完整 Markdown 笔记、建议保存路径及原文质量核验结果。拿到结果后必须检查同名文件并保存 note；质量未通过或有内容缺口时必须报告。',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        input: { type: 'string', description: '内容链接、本地文件路径或本地 Git 仓库目录' },
        type: { type: 'string', description: 'auto 或已注册的解析器类型，默认 auto' },
        options: { type: 'object', additionalProperties: true, description: '覆盖当前 profile 的精读选项' }
      }, required: ['input']
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      // Never clip the note: the main agent needs its complete value to save it.
      render: function (args, value) { return [{ type: 'text', text: JSON.stringify(value) }]; }
    },
    async execute(args, exec) {
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('[FATAL] expected an input object');
      if (Object.keys(args).some(function (key) { return ['input', 'type', 'options'].indexOf(key) < 0; })) throw new Error('[FATAL] unknown deep_read_summarize argument');
      if (typeof args.input !== 'string' || !args.input.trim()) throw new Error('[FATAL] args.input 必须是非空字符串');
      if (args.type !== undefined && typeof args.type !== 'string') throw new Error('[FATAL] args.type 必须是字符串');
      if (args.options !== undefined && (!args.options || typeof args.options !== 'object' || Array.isArray(args.options))) throw new Error('[FATAL] options 必须是对象');
      const overrides = args.options || {};
      const merged = Object.assign({}, defaults, overrides);
      // Selecting a preset for this invocation replaces the profile's length
      // defaults, but explicit per-invocation choices still take precedence.
      if (Object.prototype.hasOwnProperty.call(overrides, 'lengthMode') && overrides.lengthMode !== undefined) {
        if (overrides.minWords === undefined) delete merged.minWords;
        if (overrides.fastMode === undefined) delete merged.fastMode;
      }
      const options = normalizeWorkflowOptions(merged);
      if (!exec || !exec.agent) throw new Error('deep_read_summarize requires a calling agent');
      if (exec.signal && exec.signal.aborted) throw new Error('deep_read_summarize was cancelled before start');
      const startArgs = { input: args.input, type: args.type || 'auto', options: options };
      const coreResult = runCore?.(startArgs, exec);
      if (coreResult) return await coreResult;

      const script = workflow.buildSelfContainedScript(registry);
      async function runWorkflow(runArgs) {
        const run = engine.start({ script: script, meta: workflow.meta,
          args: runArgs, parent: exec.agent, signal: exec.signal });
        try {
          const result = await run.result;
          if (result.stopReason !== 'completed') throw new Error('deep_read_summarize ' + result.stopReason + ': ' + (result.error || 'workflow did not complete'));
          if (!result.value || typeof result.value !== 'object' || Array.isArray(result.value)) throw new Error('deep_read_summarize returned an invalid workflow result');
          return result.value;
        } finally { await run.dispose(); }
      }
      const started = Date.now();
      const budget = await contextBudget.resolveBudget(options.contextBudget, exec.agent,
        typeof getLlm === 'function' ? getLlm() : null, exec.signal);
      // Acquire first, then snapshot the actual file in the host. The second
      // workflow sees the same acquisition but cannot forge the host snapshot.
      async function runChecked(useCache, canRetry, useResume) {
        const localBefore = sourceProof.readLocalInput(args.input.trim(), { digestOnly: true });
        let prepared = await runWorkflow(Object.assign({}, startArgs, { __cachePrepare: true, __planFromSnapshot: !!budget.profile }));
        if (!prepared.__cachePrepared) {
          if (prepared.ok === true) {
            prepared.qualityPassed = false;
            prepared.sourceStatus = 'unknown';
            prepared.sourceComplete = false;
            prepared.coverageComplete = false;
            prepared.qualityChecks = Object.assign({}, prepared.qualityChecks, { coverage: false, citationsReal: false });
            prepared.citationVerification = { status: 'unverified', checked: 0, reason: 'preparation_unavailable' };
            prepared.qualityIssues = (Array.isArray(prepared.qualityIssues) ? prepared.qualityIssues : []).concat('无法准备原文核验，请人工复核');
            if (typeof prepared.note === 'string') prepared.note = quality.decorateNote(prepared.note, { sourceStatus: 'unknown', passed: false, issues: prepared.qualityIssues, fmProfile: options.frontmatter });
          }
          return prepared;
        }
        if (!Array.isArray(prepared.chunkPrompts) || !Array.isArray(prepared.chunkPlan) || prepared.chunkPrompts.length !== prepared.chunkPlan.length || prepared.chunkPrompts.length > 12 || typeof prepared.tempFile !== 'string' || typeof prepared.tempDir !== 'string' || typeof prepared.selectedType !== 'string' || !prepared.fetched || typeof prepared.fetched !== 'object') throw new Error('deep_read_summarize returned invalid source preparation');
        const before = sourceProof.readRunSource(options.tempDir, prepared.tempDir, prepared.tempFile);
        const planning = {};
        let budgetReport = budget.profile ? Object.assign({}, budget.profile) : budget;
        if (budget.profile) {
          const failBudget = (reason, details) => ({
            ok: false, stage: 'context_budget', fatal: false, message: '上下文预算不足或原文无法安全分块；未启动精读代理。',
            coverageComplete: false, contextBudget: Object.assign({}, budgetReport, { reason, ...details }),
            timings: Object.assign({}, prepared.timings, { total: Date.now() - started }), readTimings: []
          });
          if (!before) return failBudget('source_unavailable');
          let plan;
          try {
            plan = contextBudget.planChunks(before.lines, budget.profile, budget.count, options.maxChunks, prepared.chunkPlan.length);
          } catch (_) {
            budgetReport = Object.assign({}, budget.profile, { mode: 'estimated-tokens', backend: 'utf8-bytes', reason: 'tokenizer_count_failed' });
            plan = contextBudget.planChunks(before.lines, budgetReport, contextBudget.estimateTokens, options.maxChunks, prepared.chunkPlan.length);
          }
          if (!plan.ok) return failBudget(plan.reason, plan);
          planning.hostPlan = { sourceLines: before.lines.length, profile: budgetReport, chunks: plan.chunks, totalTokens: plan.totalTokens };
        } else if (before && (prepared.planError || prepared.fetched.totalLines !== before.lines.length)) {
          planning.sourceLines = before.lines.length;
        } else if (prepared.planError) {
          return { ok: false, stage: 'fetch', fatal: false, message: prepared.planError, timings: prepared.timings, readTimings: [] };
        }
        const { hostPlan } = planning;
        if (hostPlan || planning.sourceLines) {
          // Rebuild prompts before computing cache keys. Reuse the acquisition
          // and the same coordinates for Map, checkpoints and the final review.
          const initialTimings = prepared.timings;
          prepared = await runWorkflow(Object.assign({}, startArgs, { __cachePrepare: true,
            __cacheResume: { tempDir: prepared.tempDir, selectedType: prepared.selectedType, fetched: prepared.fetched, ...planning } }));
          if (!prepared.__cachePrepared) return prepared;
          if (!Array.isArray(prepared.chunkPlan) || !Array.isArray(prepared.chunkPrompts) ||
              !prepared.chunkPlan.length || prepared.chunkPlan.length > options.maxChunks ||
              prepared.chunkPrompts.length !== prepared.chunkPlan.length ||
              (hostPlan && prepared.chunkPlan.length !== hostPlan.chunks.length)) throw new Error('invalid snapshot preparation');
          if (initialTimings && prepared.timings) {
            prepared.timings.fetch += initialTimings.fetch || 0;
            prepared.timings.detect += initialTimings.detect || 0;
          }
        }
        const keys = prepared.chunkPrompts.map(function (prompt) { return (useCache || useResume) && before ? readCache.keyFor(before.digest, options.readCacheIdentity, prompt, prepared.tempFile) : null; });
        const cacheHits = keys.map(function (key) { return useCache && key ? readCache.read(options.tempDir, key) : null; });
        const checkpointHits = keys.map(function (key, i) { return useResume && key && !cacheHits[i] ? readCache.read(options.tempDir, key, true) : null; });
        const hits = keys.map(function (_, i) { return cacheHits[i] || checkpointHits[i]; });
        const resume = { tempDir: prepared.tempDir, selectedType: prepared.selectedType, fetched: prepared.fetched, prompts: prepared.chunkPrompts, hits: hits, ...planning };
        if (exec.signal && exec.signal.aborted) throw new Error('deep_read_summarize was cancelled before source verification');
        let checkpointTimings = null, checkpointElapsed = 0, checkpointsSaved = 0, unsavedChunkIds = [];
        if (useResume) {
          const readStart = Date.now();
          const settled = hits.map(function (hit) { return !!hit; });
          resume.settled = settled;
          checkpointTimings = prepared.chunkPlan.map(function (chunk, i) {
            return { chunkId: chunk.id, startLine: chunk.startLine, endLine: chunk.endLine, elapsedMs: 0,
              succeeded: !!hits[i], cacheHit: !!cacheHits[i], resumed: !!checkpointHits[i], attempts: 0 };
          });
          let next = 0, stopped = false, firstError = null;
          async function readWorker() {
            while (!stopped && next < hits.length) {
              const i = next++;
              if (settled[i]) continue;
              if (exec.signal && exec.signal.aborted) { stopped = true; firstError = firstError || new Error('deep_read_summarize was cancelled'); break; }
              try {
                const part = await runWorkflow(Object.assign({}, startArgs, { __cacheResume: resume, __readOnlyIndex: i }));
                if (!part.__readOnly || part.index !== i || typeof part.note !== 'string' || !part.readTiming || typeof part.readTiming !== 'object') throw new Error('deep_read_summarize returned an invalid chunk result');
                hits[i] = part.note;
                settled[i] = true;
                checkpointTimings[i] = Object.assign({}, part.readTiming, { resumed: false });
                if (part.note.trim()) {
                  const eligible = before && keys[i] && readCache.portable(part.note, prepared.tempDir);
                  const current = eligible && sourceProof.readRunSource(options.tempDir, prepared.tempDir, prepared.tempFile, { digestOnly: true });
                  if (current && before.digest === current.digest && readCache.write(options.tempDir, keys[i], part.note, true)) checkpointsSaved++;
                  else unsavedChunkIds.push(prepared.chunkPlan[i].id);
                }
              } catch (error) { stopped = true; firstError = firstError || error; }
            }
          }
          await Promise.all(Array.from({ length: Math.min(options.readConcurrency, hits.length) }, readWorker));
          if (firstError) throw firstError;
          if (exec.signal && exec.signal.aborted) throw new Error('deep_read_summarize was cancelled');
          checkpointElapsed = Date.now() - readStart;
        }
        const result = await runWorkflow(Object.assign({}, startArgs, { __cacheResume: resume, __hostVerification: true }));
        if (!hostPlan || !result.contextBudget) result.contextBudget = budgetReport;
        const after = before && sourceProof.readRunSource(options.tempDir, prepared.tempDir, prepared.tempFile, { digestOnly: true });
        const stable = !!before && !!after && before.digest === after.digest;
        // Preserve the previous cache behavior: retry once without cached reads
        // when the acquired source changes. Never silently trust a changed file.
        if ((useCache || useResume) && canRetry && before && after && !stable) {
          const fresh = await runChecked(false, false, false);
          if (useResume) {
            const reads = Array.isArray(fresh.readTimings) ? fresh.readTimings : [];
            const unsaved = reads.filter(function (item) { return item.succeeded; }).map(function (item) { return item.chunkId; });
            fresh.readResume = { enabled: true, reason: 'source_changed', resumed: 0, saved: 0, unsaved: unsaved.length, unsavedChunkIds: unsaved,
              failedChunkIds: reads.filter(function (item) { return !item.succeeded; }).map(function (item) { return item.chunkId; }) };
          }
          return fresh;
        }
        if (checkpointTimings) {
          result.readTimings = checkpointTimings;
          result.readResume = { enabled: true, sourceAvailable: !!before, resumed: checkpointHits.filter(Boolean).length,
            saved: checkpointsSaved, unsaved: unsavedChunkIds.length, unsavedChunkIds: unsavedChunkIds,
            failedChunkIds: checkpointTimings.filter(function (item) { return !item.succeeded; }).map(function (item) { return item.chunkId; }) };
          if (result.timings) result.timings.read = checkpointElapsed;
        }
        const candidate = result.__verificationCandidate;
        if (result.ok === true && candidate && typeof candidate.note === 'string' && Array.isArray(candidate.issues) && candidate.checks && candidate.evidence) {
          const canConfirmLocal = candidate.sourceStatus !== 'partial' && prepared.selectedType !== 'video' &&
            stable && localBefore && localBefore.digest === before.digest;
          const localAfter = canConfirmLocal && sourceProof.readLocalInput(args.input.trim(), { digestOnly: true });
          const sourceStatus = candidate.sourceStatus === 'partial' ? 'partial' :
            localAfter && localAfter.digest === before.digest ? 'complete' : 'unknown';
          const issues = candidate.issues.slice();
          const checks = Object.assign({}, candidate.checks);
          const lineCountMatches = stable && Number.isInteger(candidate.evidence.totalLines) && candidate.evidence.totalLines === before.lines.length;
          if (!lineCountMatches) {
            checks.coverage = false;
            issues.push(stable ? '获取报告的总行数与实际原文不一致，无法确认全部分块覆盖' : '无法稳定读取本次原文，无法确认分块覆盖与引用');
          }
          const excerpts = sourceProof.verifyChunkExcerpts(stable ? before : null, prepared.chunkPlan, candidate.evidence.chunkChecks, prepared.selectedType);
          if (!excerpts.verified) {
            checks.sourceChecked = false;
            checks.coverage = false;
            if (stable) issues.push(excerpts.chunkId
              ? '分块 ' + excerpts.chunkId + ' 的摘录与该块原文或行号不符，请人工复核'
              : '分块摘录不完整，无法核实全部精读范围');
          }
          const citationVerification = sourceProof.verifyCitations(stable ? before : null, candidate);
          const citationsVerified = citationVerification.status === 'verified' || citationVerification.status === 'not_applicable';
          if (!citationsVerified) {
            checks.citationsReal = false;
            issues.push(citationVerification.reason === 'note_line_mismatch'
              ? sourceProof.describeCitationMismatch(before, candidate, citationVerification.checked)
              : citationVerification.status === 'mismatch' ? '引文或原文摘录未出现在标注的原文行范围内' : '程序未能读取或完整核验原文引用，请人工复核');
          }
          const passed = candidate.passed === true && lineCountMatches && excerpts.verified && citationsVerified;
          result.sourceStatus = sourceStatus;
          result.sourceComplete = sourceStatus === 'complete';
          result.coverageComplete = !!result.coverageComplete && lineCountMatches;
          result.citationVerification = citationVerification;
          result.qualityPassed = passed;
          result.qualityIssues = Array.from(new Set(issues));
          result.qualityChecks = checks;
          result.note = quality.decorateNote(candidate.note, { sourceStatus, textSource: candidate.textSource, passed,
            failedChunkIds: candidate.failedChunkIds, issues: result.qualityIssues, fmProfile: candidate.fmProfile });
        } else if (result.ok === true) {
          result.qualityPassed = false;
          result.sourceStatus = 'unknown';
          result.sourceComplete = false;
          result.coverageComplete = false;
          result.qualityChecks = Object.assign({}, result.qualityChecks, { coverage: false, citationsReal: false });
          result.citationVerification = { status: 'unverified', checked: 0, reason: 'invalid_candidate' };
          result.qualityIssues = (Array.isArray(result.qualityIssues) ? result.qualityIssues : []).concat('原文核验结果不可用，请人工复核');
          if (typeof result.note === 'string') result.note = quality.decorateNote(result.note, { sourceStatus: 'unknown', passed: false, issues: result.qualityIssues, fmProfile: options.frontmatter });
        }
        if (useCache && !(exec.signal && exec.signal.aborted) && stable && result.qualityPassed && Array.isArray(result.__cacheReads)) {
          for (let i = 0; i < keys.length; i++) if (keys[i] && !cacheHits[i] && readCache.portable(result.__cacheReads[i], prepared.tempDir)) readCache.write(options.tempDir, keys[i], result.__cacheReads[i]);
        }
        delete result.__verificationCandidate;
        delete result.__cacheReads;
        if (hostPlan && result.contextBudget) {
          // The parent has independent conversation history, unavailable to
          // this planner. Preserve the existing full-note return contract.
          const report = result.contextBudget;
          report.returnEstimatedTokens = contextBudget.estimateTokens(JSON.stringify(result));
          report.parentHistoryUnknown = true;
          report.returnMayExceedBudget = report.returnEstimatedTokens > report.inputBudget;
        }
        if (result.timings && prepared.timings) {
          result.timings.detect += prepared.timings.detect || 0;
          result.timings.fetch += prepared.timings.fetch || 0;
          result.timings.total = Date.now() - started;
        }
        return result;
      }
      return runChecked(options.readCache, true, options.resumeReads);
    }
  };
}

function registerReadingTool(ctx, tools, engine, config, registry, direct, runtime) {
  const getService = name => {
    try { return optionalService(ctx, name); } catch (_) { return null; }
  };
  const managed = Object.hasOwn(config ?? {}, 'coreLocalText') && config.coreLocalText === true;
  const core = direct || managed
    ? createDshCoreRoute({
      engine, getService, direct,
      transport: runtime.transport ?? (direct && typeof globalThis.fetch === 'function' ? (url, init) => globalThis.fetch(url, init) : undefined),
      getApiKey: runtime.getApiKey ?? (direct ? () => process.env.DEEPSEEK_API_KEY : undefined),
      now: runtime.now, observe: runtime.observe, replay: direct ? undefined : runtime.replay,
      usesCustomParser(type) {
        const types = type === 'auto' ? schemas.fetchResultSchema.properties.kind.enum : [type];
        return types.some(kind => path.dirname(registry.sourceFor(registry.parsers[kind]) || '') !== path.join(__dirname, 'parsers'));
      }
    })
    : null;
  const release = tools.register(readingTool(engine, normalizeOptions(config), registry, () => getService('llm'), core?.execute));
  return function () {
    const pending = core?.dispose();
    if (typeof release === 'function') release();
    return pending;
  };
}

function skillDefinition(config, runtime) {
  const skillDir = path.join(__dirname, 'skills', 'deep-read-summarize');
  return {
    name: 'deep-read-summarize',
    description: workflow.meta.description,
    whenToUse: workflow.meta.whenToUse,
    content: buildSkillContent(config, runtime),
    resourceBase: { kind: 'directory', path: skillDir },
    source: 'bundled'
  };
}

// Cordis inject() owns a child fiber which activates/restarts as these optional
// services appear/disappear. Keep a fallback skill while that child is pending.
function applyWithServiceLifecycle(ctx, config, registry, direct, runtime) {
  let stopped = false;
  let releaseSkill = ctx.skills.register(skillDefinition(config, { registry, direct: !!direct }));
  function replaceSkill(toolName) {
    if (typeof releaseSkill === 'function') releaseSkill();
    releaseSkill = undefined;
    releaseSkill = ctx.skills.register(skillDefinition(config, { registry, toolName, direct: !!direct }));
  }
  function parentCanRegister() {
    // Public Cordis FiberState: LOADING=1, ACTIVE=2; never restore while unloading.
    return !stopped && (!ctx.fiber || ctx.fiber.state === 1 || ctx.fiber.state === 2);
  }
  // Cordis treats callbacks with a prototype as constructors. An arrow keeps
  // the returned cleanup function in its effect lifecycle.
  const child = ctx.inject(direct ? ['tools'] : ['tools', 'workflowEngine'], (ready) => {
    const tools = optionalService(ready, 'tools');
    const engine = direct ? undefined : optionalService(ready, 'workflowEngine');
    if (typeof tools?.register !== 'function' || (!direct && typeof engine?.start !== 'function')) return;
    const releaseTool = registerReadingTool(ready, tools, engine, config, registry, direct, runtime);
    try { replaceSkill('deep_read_summarize'); }
    catch (error) {
      if (typeof releaseTool === 'function') releaseTool();
      if (parentCanRegister()) replaceSkill();
      throw error;
    }
    return function () {
      let pending;
      try {
        if (typeof releaseSkill === 'function') releaseSkill();
        releaseSkill = undefined;
      } finally {
        try { pending = releaseTool(); }
        finally { if (parentCanRegister()) replaceSkill(); }
      }
      return pending;
    };
  });
  return async function () {
    stopped = true;
    try { if (child && typeof child.dispose === 'function') await child.dispose(); }
    finally {
      if (typeof releaseSkill === 'function') releaseSkill();
      releaseSkill = undefined;
    }
  };
}

/** Cordis 插件入口：注册运行时技能，使模型可直接执行精读 workflow。 */
function applyWithRuntime(ctx, config, runtime) {
  const registry = configuredRegistry(config);
  const direct = selectDshDirectProfile(config);
  if (typeof ctx.inject === 'function') return applyWithServiceLifecycle(ctx, config, registry, direct, runtime);
  const tools = optionalService(ctx, 'tools');
  const engine = direct ? undefined : optionalService(ctx, 'workflowEngine');
  const canRunDirectly = typeof tools?.register === 'function' && (direct || typeof engine?.start === 'function');
  const unregisterTool = canRunDirectly ? registerReadingTool(ctx, tools, engine, config, registry, direct, runtime) : undefined;
  let unregisterSkill;
  try { unregisterSkill = ctx.skills.register(skillDefinition(config, {
    registry, toolName: canRunDirectly ? 'deep_read_summarize' : undefined, direct: !!direct
  })); } catch (error) {
    if (typeof unregisterTool === 'function') unregisterTool();
    throw error;
  }
  if (!canRunDirectly) return unregisterSkill;
  return function () {
    let pending;
    try { if (typeof unregisterSkill === 'function') unregisterSkill(); }
    finally { if (typeof unregisterTool === 'function') pending = unregisterTool(); }
    return pending;
  };
}

// The official Cordis apply uses the default binding. A trusted in-process
// composition can supply the same tool with a replay binding and observation.
function createDshApply(runtime = {}) {
  return (ctx, config = {}) => applyWithRuntime(ctx, config, runtime);
}
const apply = createDshApply();

// 兼容旧式加载（部分工具按 load() 读取插件定义）
function load() {
  return { name: 'deep-read-summarize', workflow, parsers, schemas };
}

module.exports.apply = apply;
module.exports.createDshApply = createDshApply;
module.exports.load = load;
module.exports.workflow = workflow;
module.exports.parsers = parsers;
module.exports.schemas = schemas;
module.exports.buildSkillContent = buildSkillContent;
module.exports.DEFAULT_OPTIONS = DEFAULT_OPTIONS;
module.exports.normalizeOptions = normalizeOptions;
module.exports.normalizeWorkflowOptions = normalizeWorkflowOptions;
