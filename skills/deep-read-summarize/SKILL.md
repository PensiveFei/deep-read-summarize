---
name: deep-read-summarize
description: 深度精读并总结书籍/学术论文/视频/博客文章/代码仓库/网页，输出带 YAML frontmatter 的标准 Markdown 笔记（2500+ 字，含术语表/批判分析/行动要点/延伸阅读；可直接放进 Obsidian / Logseq / 静态站点内容目录）
whenToUse: 用户提供一本书、论文（arXiv/PDF）、视频链接（YouTube/B站）、博客文章、代码仓库或网页，要求深度精读、提取要点、生成可保存的 Markdown 精读笔记时（Obsidian / Logseq 仓库、静态站点内容目录、任意 Markdown 编辑器均可）
---

# deep-read-summarize — 深度精读与总结

把一本书、一篇论文、一个视频、一篇博客文章、一个代码仓库或网页，精读成一篇结构化的标准 Markdown 笔记。

正文是通用 CommonMark（**无双链、无 callout、无编辑器专属语法**），所以 Obsidian（配合 Dataview）、Logseq、Jekyll / Hugo / Astro 的内容目录，以及任意 Markdown 编辑器都能直接使用。

## 能力

- 书籍（PDF/EPUB/MOBI）、论文（arXiv/PDF/HTML）、视频（字幕优先，无字幕自动转写）、单篇博客、代码仓库、网页
- 长内容分块后由并行子代理精读（MapReduce），降低单个代理的上下文压力；超长资料仍受宿主上下文和工具读取上限约束
- 获取/分块与质量校验的输出受 JSON Schema 约束，结构稳定、下游可解析
- 分块计划与子代理数量受 `maxChunks` 强制约束（计划失控会顶穿单次调用时限）
- 关键引用标注页码/章节/段落，降低编造风险
- 配置错误终止（FATAL）；内容解析失败降级标记缺口继续
- 输出**标准 Markdown + YAML frontmatter**：正文为通用 CommonMark，frontmatter 的 `type` 字段可配 Dataview 查询

## 输入

用户提供：内容链接、本地文件或本地 Git 仓库目录。博客请给出单篇文章；仓库按同一次提交选读代表文件，注明仓库相对路径与原始行号。
可选参数：`type`（auto/book/paper/video/blog/repo/web）、`options`（lengthMode / minWords / fastMode / maxChunks / contextBudget / readConcurrency / readRetries / resumeReads / parallelQuality / readCache / readCacheIdentity / maxRetries / requireCitations / includeTimestamps / transcribe / whisperModel / language / device / cpuThreads / transcriptCache / outputDir / tempDir / frontmatter）。

优先调用插件提供的 `deep_read_summarize` 工具，参数为 `{ input, type, options }`。未选择直连的 profile 在精读工具不可用时可按技能末尾提供的 meta / script / args 调用 `workflow` 工具。裸 workflow 无法在宿主侧读取文件做程序化引文核验，须如实报告未核验。

受信 profile 通过插件配置 `coreLocalText` 选择本地纯文本路径。设为 `true` 使用 DSH 托管模型，配置为明确授权来源和目标的 DeepSeek 路线时使用直连模型。该路径处理 UTF-8 的 .txt、.md 和 .markdown，参数仍使用 input、type 和 options。默认使用原有 workflow。直连工具不可用或返回失败时，报告实际原因。切换线路由 profile 管理者显式执行。

如果用户明确要求“简洁笔记”或“简短精读”，可使用 `options: { "lengthMode": "concise" }`。它默认使用 `minWords: 500` 和 `fastMode: true`，并要求成稿避免无依据的扩写；原文和引文核验仍会执行。用户明确给出的设置优先：单独传入 `minWords` 可覆盖最低篇幅，要保留第 5–7 节则传入 `fastMode: false`。选择模式时不要照抄下方默认示例中的 `minWords: 2500` 或 `fastMode: false`，除非用户明确要求。`minWords` 是最低计数而不是字数上限，不能承诺输出恰好或不超过某个字数。

`options.frontmatter` 决定 frontmatter 用哪套键（默认 `obsidian`，与历史行为一致）：
- `obsidian`：title / aliases / author / year / type / url / tags / created / status —— 配 Dataview 用这套
- `generic`：把 Hugo 的保留键换掉（`type` → `docType`、`url` → `sourceUrl`、`created` → `date`），可直接放进 Hugo / Jekyll
- `minimal`：只留 title / date / sourceUrl / tags

**为什么要分档**：`type`、`aliases`、`url` 在 Hugo 里是保留键且语义不同（分别决定 layout、URL 重定向、页面路径），把 Obsidian 的写法直接丢给 Hugo 会改变渲染行为，而不是多出几个无害字段。

## 执行步骤

1. **配置校验**：缺 input 或 type 非法 → 报 FATAL 终止
2. **幂等检查（由你执行，脚本不做）**：脚本在沙箱内没有文件系统，写不了指纹记录。落盘前先看目标 `filePath` 是否已有同名笔记——已存在就问用户是覆盖还是跳过，别默默重跑一遍烧 token。（要在程序里做去重，可用插件导出的 `lib/cache.js`：fingerprint / hasProcessed / markProcessed。）
3. **解析器选择**：按类型从 parsers 注册表选解析器（book/paper/video/blog/repo/web）。`auto` 对明确视频链接、arXiv 论文链接、电子书扩展名、GitHub 仓库及目录链接和常见博客单篇链接直接分流；同站的图文/频道/帮助页、PDF/未知网页/文本等模糊输入先轻量识别，不能固定当作网页。识别失败返回 `stage: "detect"`，再请用户显式指定类型
4. **波次1 获取+分块**：解析器获取全文 → 写入本次独立的临时子目录 → 生成分块计划（JSON Schema 校验）。`tempDir` 是根目录，不要复用其他 `run-*` 任务的 input/audio/transcript；规范化全部区间，优先用已保存文本的字符数均衡工作量（兼顾相近的段落边界）；统计缺失或无效时按行数均衡，始终保持从第 1 行到 totalLines 的完整覆盖，不得截断原文
   插件入口默认 `contextBudget: 'auto'`：模型容量明确时宿主按 Token 预算重新分块和分页，优先章节/段落并保护代码与公式；未知容量保留原字符路径。不要臆造模型容量或 tokenizer；自定义子代理需要明确配置实际容量。若 `stage: context_budget`，说明 `contextBudget.reason`，请用户调整实际预算或块数/工具限制，禁止截断原文。裸 workflow 使用兼容路径。
5. **波次2 并行精读**：每个分块一个子代理深度精读（Map），最多 `readConcurrency` 个槽位同时工作（默认 3，可按宿主能力调整），空闲即领取下一块，输出保持分块顺序
6. **波次3 合并成稿**：整合为完整笔记（Reduce），内嵌质量自检。预算路径仅在直接汇总超预算时执行有上限的分层汇总；多块原文独立核验。`contextBudget` 返回值为规划估算，并非实际 API Token 用量；若有 warnings、returnMayExceedBudget 或降级原因，应诚实报告。
7. **质量校验**：程序检查 frontmatter 模板、必要章节和篇幅；核验代理必须读取本次原文，逐块提供摘录、对第 4 节逐字引用提供原句与行号。插件工具入口随后在宿主侧核查已获取原文的行数和逐字引文；裸 workflow 没有这一步。`parallelQuality: true` 时多分块由独立代理并行核验，`readConcurrency` 同时限制并发。不得只看笔记或仅返回 pass。`maxRetries` 为 0–3，修订失败、空结果或结构退化时保留上一份有效成稿。缺总行数、精读失败或已知来源不完整时不做徒劳的全文修订
8. **落盘（必须，别跳过）**。拿到完整笔记后，先检查建议路径是否已有同名文件。主代理取得适用的写入权限后，用 `write` 工具把 `note` 原样写入 `filePath`。写入成功后复读目标文件并核对正文，再报告文件已确认。
9. **如实交代结果**：`ok: false` 要说明阶段与原因；`qualityPassed: false`、`qualityIssues` 非空或 `failedChunks > 0` 时必须说明。`sourceStatus: unknown` 表示来源完整性未确认，即使其他检查通过也不能宣称获得全文；`partial` 表示已知有缺口。`citationVerification.status` 为 `unverified` 或 `mismatch` 时必须说明并建议复核。若 `draftContext` 中有额外文字，说明它未经过原文核验

跨次精读缓存默认关闭，仅插件工具入口支持；启用 `readCache` 时必须填写 `readCacheIdentity`（供应商、固定模型版本及输出相关设置）。身份由调用者保证，变更时必须更换；缓存明文保存在 `tempDir/.read-cache-v1`，可能包含原文摘录，命中后仍独立核验原文。

精读块临时失败会自动重试，`readRetries` 默认 1、范围 0–3；`maxRetries` 则控制成稿修订。需要中断续跑时，插件工具可设置 `resumeReads: true` 和准确的 `readCacheIdentity`，相同来源与配置再次调用即可复用已完成块。身份不可臆造；未掌握真实模型版本和设置时不要启用。续跑记录默认关闭，以明文保存在 `tempDir/.read-checkpoints-v1`，可能含原文摘录；提醒用户这个存储方式。命中仍须成稿和独立核验；`readResume.unsaved > 0`、`sourceAvailable: false` 或 `reason: source_changed` 时必须告知用户哪些结果未能保存、可能需要重跑。裸 workflow 不支持持久续跑。

## 输出

精读工具返回 `{ ok, filePath, note, lengthMode, minWords, fastMode, qualityPassed, qualityIssues, qualityChecks, qualityEvidence, citationVerification, failedChunks, coverageComplete, sourceStatus, sourceComplete, textSource, timings, readTimings }`。`sourceStatus` 是 `complete`（取得文本与用户提供的本地纯文本逐字节一致）、`partial`（已知不完整）或 `unknown`（完整性未确认）；视频逐字稿无法证明覆盖完整音频。兼容字段 `sourceComplete` 仅在 `complete` 为 true，false 同时包括 partial 和 unknown。`citationVerification.status` 是 `verified`、`mismatch`、`unverified` 或 `not_applicable`；程序核验仅覆盖第 4 节识别出的逐字引文，不证明语义或其他结论正确。裸 workflow 入口无法进行宿主侧验证，需核验引文时质量不通过。`coverageComplete: false` 表示行数未知或与实际文件不一致。`draftContext` 中的额外文字不属于核验正文。时间字段以毫秒计，不能推测 token 用量。

> **正文已返回时，保存仍待确认。** note 是完整正文，`filePath` 是建议路径。Core 路径的 `delivery.status` 为 `returned` 时，主代理仍需执行写入和核对。旧入口按同样的落盘步骤处理。写入失败、被拒绝或尚未核对时，向用户说明保存待确认及原因。

```markdown
---
title: "《XXX》深度精读笔记"
author: 作者
year: 年份
type: book | paper | video | blog | repo | web
url: 来源
tags: [精读, ...]
created: 日期
status: 已完成
---
# 《XXX》深度精读笔记
## 1. 概述
## 2. 结构拆解
## 3. 关键概念与术语表
## 4. 关键引用
## 5. 批判性分析
## 6. 个人思考与应用
## 7. 延伸阅读
```

## 视频说明

- **统一流水线（去三档）**：目标 = 拿到完整逐字稿再精读。
  1. **有平台字幕**（B站 AI 字幕 / YouTube CC / yt-dlp CC）→ 优先使用字幕；字幕是否覆盖音频仍未确认。
  2. **无公开字幕** → 用插件自带转写（`scripts/transcribe.js`：faster-whisper small / int8 / VAD）得到全文。
  3. 都不行 → 降级提示用户手动提供转写文本，或退回 desc 作背景；**绝不阻塞、绝不自动装重依赖**。
- `options.transcribe`：**默认 true**（无字幕自动转写）；设为 `false` 则跳过转写（只用字幕/desc 或降级）。
- **转写工具链**：脚本自举，本机/用户一致——`uv` 建 Python 3.12 环境 + 清华镜像装 `faster-whisper` + `HF_ENDPOINT=https://hf-mirror.com` 下模型并缓存；脚本是 **Node** 写的，三平台**同一份实现、同一条命令**（`node <脚本路径> --audio <音频> --out <txt>`）；转写默认 **CPU**（`options.device` 默认 `cpu`），GPU 需自备 CUDA 运行库（设 `options.device: "auto"`，失败自动回退 CPU）；faster-whisper 内置 PyAV 解码音频，**无需单独 ffmpeg**。
- **⚠️ 首次转写会先下载 small 模型（约 484MB，hf-mirror，非 GitHub），可能较慢**——执行转写前**先向用户说明**这是正常的一次性下载；之后复用模型文件，新音频仍需推理，不保证秒开。
- `options.transcriptCache` 默认 true：只有脚本核对音频内容、受管理的模型快照、环境和解码配置后才可复用逐字稿，命中也必须确认本次进程成功并发布本次产物，不能直接使用别的任务的旧文件。缓存含本地文本、有效期 30 天、总量上限 128 MiB；`--clear-cache` 只清理逐字稿。设 false 禁用读写，`--refresh-cache` 可强制重转写。缓存不会跳过精读和独立核验。
- `options.cpuThreads` 为 0–64 的整数，默认 0 保持库默认策略。记录转写日志的 metrics：cacheHit、实际设备、音频时长与阶段耗时；命中缓存时不要引用上次推理耗时，也不要由此推测 token。笔记核验不能证明音轨听写准确，线程或 GPU 调优需单独比对音频，不自行降低模型或解码门槛。
- **质量/速度**：small/int8 + VAD 静音过滤，中文质量可用且 CPU 友好；有字幕视频不转写（快）。装不上/失败则降级，不静默。
- YouTube 用 yt-dlp 抓 CC；未装时**绝不下载 exe 二进制**（GitHub 直连易卡死），按系统装（Windows `winget install yt-dlp.yt-dlp` / macOS `brew install yt-dlp` / 任意平台 `pip install -U yt-dlp`）；仍不可用则转写或降级。
- 运行 yt-dlp 加 `--socket-timeout 15 --retries 3` 防超时。
- **跨平台**：Windows / macOS / Linux **同等支持**（0.3.9 起）。无字幕自动转写走 `scripts/transcribe.js`（Node + `uv` + Python 3.12），三平台命令一致：`node <脚本路径> --audio <音频> --out <txt> [--device cpu]`；脚本定位命令按系统选（Windows `Get-ChildItem -Path $env:USERPROFILE/.dsh -Recurse -Filter transcribe.js`，macOS/Linux `find "$HOME/.dsh" -name transcribe.js`）。缓存目录按平台取：Windows `%LOCALAPPDATA%\deep-read-summarize`、macOS `~/Library/Caches/deep-read-summarize`、Linux `$XDG_CACHE_HOME/deep-read-summarize`。若 `node` 不在 PATH（macOS 从图形界面启动时常见）则直接降级，不要为此安装 Node。
- 默认不标时间戳（`options.includeTimestamps` 可开）
- 开启时间戳时保留字幕 cue 或转写分段的真实起止时间，输出 `[HH:MM:SS.mmm --> HH:MM:SS.mmm]`；关闭时仍逐段换行。原文没有时间信息时注明无法定位，不得推算或编造。

## 参考

项目主页：https://github.com/PensiveFei/deep-read-summarize
