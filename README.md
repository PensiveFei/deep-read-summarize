# DeepRead

DeepRead 是项目的展示名称；`deep-read-summarize` 仍是仓库名和 DSH 插件标识。安装时继续使用 `dsh plugin --profile desktop add deep-read-summarize`。

**[DeepRead 官网](https://pensivefei.github.io/deep-read-summarize/)** · [English](https://github.com/PensiveFei/deep-read-summarize/blob/main/README.en.md) | 简体中文

[![MIT license](https://img.shields.io/github/license/PensiveFei/deep-read-summarize)](https://github.com/PensiveFei/deep-read-summarize/blob/main/LICENSE)
[![release](https://img.shields.io/github/v/release/PensiveFei/deep-read-summarize)](https://github.com/PensiveFei/deep-read-summarize/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/PensiveFei/deep-read-summarize/ci.yml)](https://github.com/PensiveFei/deep-read-summarize/actions/workflows/ci.yml)
[![npm total downloads](https://badgen.net/npm/dt/deep-read-summarize)](https://www.npmjs.com/package/deep-read-summarize)
[![npm version](https://img.shields.io/npm/v/deep-read-summarize)](https://www.npmjs.com/package/deep-read-summarize)
[![Listed in awesome-dsh-plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/PensiveFei/deep-read-summarize/)
[![Workspace](https://img.shields.io/badge/Workspace-555555?logo=github&logoColor=white)](https://deepread-workspace.ryf0602001x.workers.dev/)

把论文、书籍、视频、博客文章、代码仓库或网页整理成一份**可以继续阅读、编辑和回查的 Markdown 笔记**。

这是一个运行在 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 中的第三方精读插件。它尝试获取来源全文，将长内容分块阅读，再合并成带 YAML frontmatter 的结构化笔记。你可以把结果放进 Obsidian、Notion,Logseq 或其他 Markdown 工具。

[先看真实笔记](#看看笔记) · [安装与第一次使用](#开始使用) · [了解质量与限制](#结果能信到什么程度) · [常用配置](#常用配置)

> AI 笔记可能遗漏或误解原文。请把它作为辅助阅读的起点，关键事实与引用仍需对照来源。

## 看看笔记

[进入笔记馆](notes/README.md) · 阅读每周新笔记，也可以对照同一份材料的不同版本，回查关键数字、引文和时间戳。

2026 年 12 月 18 日，我们在 DSH 中用 DeepRead 0.9.0 和 **DeepSeek V4.1 Flash**（`deepseek-flash`）精读了两篇论文全文和一场讲座的英文自动字幕。

| 中文笔记 | 阅读看点 | 精读用时 |
| --- | --- | ---: |
| [大语言模型的情绪智力](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/emotional-intelligence.md) | 高 EQ 是否意味着回答更像人类？ | 806.1 s |
| [思维链提示与大语言模型推理](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/chain-of-thought.md) | 58.1% 的成绩里，计算器贡献了多少？ | 1414.2 s |
| [Andrej Karpathy 的 LLM 入门讲座](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/intro-to-llms-video.md) | 从预训练到工具调用与安全风险 | 1141.0 s |

三篇均未通过自动质检，笔记开头列出原文核对结果与已知问题。用时包含质检和修订，不含材料获取与提取，仅代表各自这一次运行。[查看来源、质检和分项耗时](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/README.md)。

![DeepSeek 笔记节选与原文核对，PaLM 540B 在 GSM8K 上三种提示条件的准确率](https://raw.githubusercontent.com/PensiveFei/deep-read-summarize/main/docs/showcase/showcase-paper-note-cot.png)

## 它能做什么

| 你提供 | 工作流尝试获取 | 你得到 |
| --- | --- | --- |
| 书籍：PDF、EPUB、MOBI | 文本和章节 | 按主题整理的阅读笔记 |
| 论文：arXiv、PDF、HTML | 论文正文和结构 | 研究问题、方法、结论与局限 |
| 视频链接 | 优先字幕；无字幕时可尝试本地转写 | 基于已取得文本的内容拆解 |
| 单篇博客链接或本地 Markdown / HTML | 文章正文、代码块和小节标题 | 作者的主张、例证、适用条件和小节出处 |
| 仓库链接或本地 Git 目录 | 同一提交中的 README、入口、核心实现及相关测试，最多选读 8 个文件 | 有文件路径与原始行号的项目阅读笔记 |
| 网页链接 | 页面正文 | 要点、概念和来源信息 |

实际提取结果取决于来源是否可访问、工具是否可用、模型和宿主权限。扫描版 PDF 通常需要先进行 OCR，工作流不内置自动 OCR；复杂公式、图表以及质量差的字幕或音频可能需要人工处理。

笔记通常包含概述、结构拆解、术语表、关键引用、批判性分析和应用思考。最终内容仍由模型生成，不同输入和配置可能产生不同结果。

## 开始使用

### 1. 安装插件

先安装并启动一次 DSH Desktop，让它初始化桌面 profile；然后**完全退出应用**，使用 Desktop 随附的 DSH 命令安装：

```bash
dsh plugin --profile desktop add deep-read-summarize
```

安装完成后重新打开 DSH Desktop。随附命令不一定在系统 PATH 中：可使用安装目录下 `resources/runtime/cli/bin/dsh`（Windows 为 `dsh.cmd`）。界面和命令可能随宿主版本变化，详见 [DSH Desktop 官方说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md)。请勿在 DSH profile 目录中直接运行 `npm install` 或 `npm update`。

运行精读还需要 DSH 中可用的模型和相应权限；不同来源可能需要额外工具。例如 PDF 文本提取可能需要 `pdftotext`，YouTube 字幕获取可能需要 `yt-dlp`，无字幕视频的本地转写可能需要 `uv` 和转写模型。

### 2. 发起一次精读

第一次可以选一个工作目录里的本地 `.txt` 或 `.md`，跳过下载和格式转换。对 DSH 说「请用精读插件为 `./input.md` 生成简洁笔记，保存到 `./output/`，告诉我最终文件路径」。把文件名换成自己的。完成后按返回路径打开 Markdown，确认能看到正文、引文和来源状态。

如果要读在线论文，可以输入：

```text
请帮我精读这篇论文，并生成一份 Markdown 阅读笔记：
https://arxiv.org/abs/2307.09042
```

也可以直接说“精读这个仓库 https://github.com/PensiveFei/deep-read-summarize ，从插件入口讲到解析器注册”。读博客时给出单篇文章链接即可，独立博客可显式指定 `type: "blog"`。仓库选读始终标记为 `partial`，现有整份来源的覆盖检查会提示未通过。如果需要，可以在请求中说明输出位置、希望保留的章节或是否需要时间戳。

想要短一些，可以说“请生成简洁笔记，保留要点、术语和关键引用”。主代理可选择简洁模式，默认最低计数为 500 并省略第 5–7 节，仍保留原文核验；如需批判分析等章节，可以在请求中说明。最低篇幅并非字数上限，实际长度仍由模型决定。

支持插件工具的宿主会注册 `deep_read_summarize`；旧宿主使用插件提供的技能和 workflow 入口。精读工具返回笔记正文及建议路径，**实际写入文件需要由主代理完成**。生成后请确认文件已保存，并检查结果中是否报告内容缺口或质量问题。

当工作流提取被包装的笔记时，可选字段 `draftContext` 会记录提取方式，以及模型在笔记前后附带的额外说明。这些额外文字不是经过原文核验的笔记正文。

<details>
<summary>直接调用工具的参数示例</summary>

```json
{
  "input": "https://arxiv.org/abs/2307.09042",
  "type": "paper",
  "options": {
    "maxChunks": 4,
    "outputDir": "./output"
  }
}
```

`type` 可选 `auto`、`book`、`paper`、`video`、`blog`、`repo` 或 `web`。显式指定类型可以跳过部分模糊输入的识别步骤。具体工具调用方式取决于 DSH 宿主；也可以直接在对话里表达需求。

</details>

### 本地文本精读与 Node CLI

本节适用于 0.9.0 及以上版本。可用 `npm view deep-read-summarize version` 查看 npm 最新版。若仍显示 0.8.2，请继续使用原有 DSH 工作流。测试本地候选包时，将下方安装命令中的 `deep-read-summarize@0.9.0` 换成已核对的 `.tgz` 文件路径。

DSH 和 Node CLI 共用 DeepRead Core。宿主负责读取来源、授权和交付，Model Provider 负责模型调用。将宿主从 DSH 换成 CLI 时可以继续使用同一个直连 DeepSeek Provider。在 DSH 内可独立切换托管和直连路线。共同入口处理单个本地 UTF-8 `.txt`、`.md` 或 `.markdown` 文件。

| 宿主 | 精读 Provider | 启用方式 |
| --- | --- | --- |
| DSH headless | DSH 托管模型 | 在受信配置中设置 `coreLocalText: true` |
| DSH headless | 直连 DeepSeek | 在受信配置中指定模型、官方地址和允许读取的文件 |
| Node CLI | 直连 DeepSeek | 通过 `--provider deepseek` 选择模型服务 |

DSH Desktop 新路径仍处于试验阶段。ChatGPT 和 Claude 宿主、独立的 OpenAI 和 Anthropic Provider 尚未支持。需要下载、格式解析或转写的来源在采用原有 workflow 的 DSH profile 中处理。

**在 DSH 中启用。** 将插件安装到测试 profile，在该 profile 的插件配置中选择下面一种方式。默认使用原有 workflow。

```yaml
- id: deep-read-summarize
  config:
    coreLocalText: true
```

上例由 DSH 托管当前会话的模型。直连时改用下面的配置，将示例路径换成宿主解析后的实际绝对路径。允许列表逐个匹配文件，目标固定为 DeepSeek 官方地址。凭据从 DSH 进程环境的 `DEEPSEEK_API_KEY` 读取。

```yaml
- id: deep-read-summarize
  config:
    coreLocalText:
      provider: deepseek
      model: deepseek-flash
      allowedOrigin: https://api.deepseek.com
      allowedSources:
        - /absolute/path/to/input.md
```

两条路线都使用现有的 `deep_read_summarize` 工具。完成精读时，Core 路径返回 `contractVersion: 1`、`modelProvider` 和笔记。看到 `delivery.status: "returned"` 后，由主代理把正文写到建议路径并核对文件。直连授权失败或缺少凭据时检查工具的 `error.code`。需要回退时设 `coreLocalText: false` 并重启该 profile，后续调用恢复原有 workflow，插件停止直连请求。

**在 CLI 中使用。** 用 Node.js 18 或以上版本，在独立目录安装插件。先通过启动环境提供 `DEEPSEEK_API_KEY`，再用 `--provider deepseek` 明确授权将所选文件发送至 DeepSeek 官方地址。

```bash
npm install --no-save --ignore-scripts deep-read-summarize@0.9.0
./node_modules/.bin/deepread --provider deepseek --format markdown ./input.md
./node_modules/.bin/deepread --provider deepseek --format json --output ./note.json ./input.md
```

Windows 可运行 `node_modules/.bin/deepread.cmd`。省略 `--output` 时正文或 JSON 写到 stdout，进度、错误和保存确认写到 stderr。指定路径时父目录须已存在。默认保存需要文件系统允许创建硬链接，在受限环境可省略 `--output`，改用标准输出。同名文件默认保留，只有显式 `--overwrite` 才允许原子替换。参数错误、运行失败和 Ctrl+C 分别返回退出码 2、1 和 130。退出码 0 表示已交付，质量结论看 `qualityPassed` 或 Markdown 中的待核验提示。

[查看候选验收与回退步骤](docs/RELEASE.md#core-v1-候选验收与回退)

## 结果能信到什么程度？

工作流会规范化分块范围，程序检查格式和篇幅，独立核验代理读取取得的文本并给出分块与引文证据。插件工具入口还会在宿主侧读取本次原文，对照文件实际行数和第 4 节提取出的逐字引文；读取失败、原文变化或引文不匹配时不会标为通过。结果可通过 `qualityPassed`、`qualityChecks`、`qualityEvidence` 和 `citationVerification` 查看。

`sourceStatus` 表示来源状态：`complete` 仅表示获取的文本与用户提供的本地纯文本逐字节一致；`partial` 表示已知只取得部分内容；`unknown` 表示无法确认完整性，包括网页、PDF 提取结果和视频字幕/转写。`sourceComplete` 保留为兼容布尔值，仅 `complete` 时为 `true`；`false` 同时涵盖 `partial` 与 `unknown`。来源状态会写进笔记，`unknown` 下即使其他检查通过，也不能断言取得了原始来源全文。

`citationVerification.status` 为 `verified`、`mismatch`、`unverified` 或 `not_applicable`。旧式裸 workflow 入口没有宿主文件读取能力：需要核验引文时，它会报告 `unverified` 和质量未通过。程序匹配只检查第 4 节识别出的逐字引文和对应行范围，不能证明其余结论或改写正确。

质量未通过时，保存的笔记开头会保留提示、失败分块及最多 5 项问题；默认 Obsidian 和 generic 模板中的完成状态会在可安全识别时改为“待核验”。完整问题列表仍在 `qualityIssues` 中。

这些检查有边界：

- **`qualityPassed` 不是事实正确性的证明。**语义覆盖与论证判断仍依赖代理；来源为 `unknown` 时检查通过也不证明获取完整。重要结论、数字和引用请自行复核。
- **取得全文不等于理解了全文。**复杂表格、公式、图片以及提取错误可能影响结果；来源不完整或分块失败时，结果会报告缺口。
- **字幕或转写不等于音频原文。**自动字幕和语音识别可能漏句、听错数字或否定词；核验笔记与逐字稿不能证明逐字稿本身准确。
- **视频时间戳不能凭空推算。**可定位性取决于取得的字幕或转写是否包含时间信息。

## 常用配置

| 选项 | 默认值 | 用途 |
| --- | --- | --- |
| `lengthMode` | `standard` | 设为 `concise` 使用简洁预设，默认 `minWords: 500`、`fastMode: true` |
| `minWords` | `2500` | 最低篇幅要求；检查规则按中文字符和其他文字的词计算 |
| `fastMode` | `false` | 开启后省略批判性分析、个人应用和延伸阅读章节 |
| `maxChunks` | `4` | 分块数量上限，最大为 12；不是并发数 |
| `contextBudget` | `auto` | 模型容量已知时按 Token 预算分块；也可显式配置或关闭 |
| `readConcurrency` | `3` | 精读并发上限；并发更高不一定更快 |
| `readRetries` | `1` | 单个精读块失败时的额外重试次数，范围 0–3 |
| `resumeReads` | `false` | 保存已完成的精读块，以便失败或中断后续跑；仅插件工具入口支持 |
| `maxRetries` | `0` | 未通过质量检查时的修订次数；成稿成功后默认执行一次核验，不做修订 |
| `outputDir` | `./output` | 建议的笔记输出目录，由主代理完成写入 |
| `requireCitations` | `true` | 要求关键引用具备可核验的来源信息 |
| `includeTimestamps` | `false` | 视频笔记是否要求时间戳 |
| `transcribe` | `true` | 视频没有可用字幕时，尝试本地转写 |
| `whisperModel` / `language` | `small` / `zh` | 选择转写模型和语言；英文视频可显式指定 `en` |
| `device` / `cpuThreads` | `cpu` / `0` | 选择转写设备和 CPU 线程策略 |
| `transcriptCache` | `true` | 相同音频及匹配配置时复用已验证的转写缓存 |
| `parallelQuality` | `false` | 显式启用并行原文核验；预算模式下多块自动独立核验 |
| `readCache` | `false` | 可选的跨次精读缓存；仅插件工具入口支持 |

直接调用时可用 `options: { "lengthMode": "concise" }`。同一次调用显式提供的 `minWords`、`fastMode` 优先于预设；例如加上 `"fastMode": false` 可保留完整章节。简洁模式尽量接近最低篇幅，但不限制最大字数。

开启 `readCache` 时，还必须提供 `readCacheIdentity`，写明供应商、固定模型版本及影响输出的设置；这些信息变化时需更换身份。该身份由调用者提供，宿主无法自动验证。缓存为本地明文，可能包含原文摘录；命中后仍会执行独立原文核验。

需要断点续跑时，使用同一输入和配置开启 `options: { "resumeReads": true, "readCacheIdentity": "供应商/固定模型版本;输出设置" }`，其中身份内容须替换成实际使用的模型及设置。每个精读块成功后即单独保存；中断或部分失败后用相同设置再次调用，只重跑没有匹配记录的块。每次仍会重新获取原文，并在成稿后执行独立核验；原文、分块提示或模型身份不同就不会复用。记录默认关闭，明文保存在 `tempDir/.read-checkpoints-v1`，可能包含原文摘录，可删除该目录清理。`readResume` 会报告复用、保存和未能保存的数量；未保存的块下次需要重跑。裸 workflow 只支持块内重试，不支持跨次续跑。

其他选项包括 `frontmatter`（`obsidian`、`generic`、`minimal`）和 `tempDir`。高级选项、取值范围、转写缓存和自定义解析器可参考[完整配置与技术参考](https://github.com/PensiveFei/deep-read-summarize/blob/main/docs/README-reference.zh.md)。

### Token 与结构感知分块

默认尝试从 DSH 获取主代理的模型容量（适用于继承同一模型的子代理）。无法获取容量时沿用字符分块；容量已知但没有对应 tokenizer 时采用保守的 UTF-8 字节估算。可选安装本地 tokenizer 适配库；不会自动下载模型文件。

例如，实际子代理窗口为 65,536 Token 时，可显式设置 `options`：

```json
{
  "contextBudget": { "contextWindow": 65536, "outputReserve": 8192, "targetTokens": 12000 },
  "maxChunks": 8
}
```

预算分块只在插件工具入口启用，保留行号、分页读取，尽量避免切断章节、段落、代码或公式。不能在容量和块数上限内覆盖全部已取得原文时明确返回错误，不会静默截断。详情见 [上下文预算设计](docs/CONTEXT_BUDGET.md)。

## 时间、费用与隐私

- **时间**取决于内容长度、获取方式、分块数量、模型和宿主并发。没有字幕的视频需要额外转写，首次使用还可能下载转写模型。
- **费用**取决于你配置的模型、输入与输出量；本项目不能保证固定的耗时或费用。
- **隐私**：本地语音转写在本机运行，但后续精读使用你在 DSH 中配置的模型。若使用云端模型，原文、字幕、笔记或相关上下文可能发送给对应服务商；请先确认其数据处理条款。
- **本地文件**：临时原文、转写和可选缓存可能保存在设备上；处理敏感资料前请确认目录权限与清理方式。

## 出问题时

- **插件不可用**：确认已在正确的 DSH profile 安装、重启了桌面应用，并检查宿主版本和插件兼容信息。
- **获取失败或笔记缺段**：确认链接可访问、所需工具已安装；查看返回的阶段、来源状态和失败分块。
- **只有视频简介**：说明没有取得可确认的完整字幕或逐字稿；请检查字幕与转写条件，或提供文本。
- **质量检查未通过**：查看 `qualityIssues` 和 `qualityEvidence`，必要时对照原文修订；不要把未核实的笔记当作完整结论。

仍有问题？欢迎在 [GitHub Issues](https://github.com/PensiveFei/deep-read-summarize/issues) 提供操作系统、DSH 与插件版本、输入类型和错误信息。请先去掉密钥、私有链接和个人资料。

## 开发与贡献

源码开发请在**独立的项目目录**进行，而不是在 DSH profile 目录运行 npm：

```bash
git clone https://github.com/PensiveFei/deep-read-summarize.git
cd deep-read-summarize
npm ci
npm test
npm run test:node
npm run test:coverage   # 覆盖率门槛，需 Node >= 22
npm run lint
npm run validate
```

项目使用解析器处理不同输入类型，支持自定义解析器。代码和测试见[仓库](https://github.com/PensiveFei/deep-read-summarize)，版本变化见 [CHANGELOG](https://github.com/PensiveFei/deep-read-summarize/blob/main/CHANGELOG.md)，贡献方式见 [CONTRIBUTING](https://github.com/PensiveFei/deep-read-summarize/blob/main/CONTRIBUTING.md)。

[精读质量基准](benchmarks/quality/README.md)提供 16 个公开可用的短样本、逐条参考事实和离线计分工具；语义质量需要人工复核，不能把未评审的结果视为得分。

[同模型论文对照实验](https://github.com/PensiveFei/deep-read-summarize/tree/main/benchmarks/paper-pair)提供一篇完整论文的直接总结、插件运行和匿名评审流程。[首次使用观察表](https://github.com/PensiveFei/deep-read-summarize/blob/main/docs/first-use-trial.md)可用来记录安装、首次落盘和次日使用。

### DSH 兼容性

| DSH 入口 | 已核对的范围 |
| --- | --- |
| headless，`0.2.2-rc.5` | Ubuntu 上有[真实模型运行记录](https://github.com/PensiveFei/deep-read-summarize/actions/runs/44889014574)。当前测试增加了候选包安装及返回正文与文件的一致性检查。 |
| 旧宿主，`0.2.0-rc.2` | 验证过插件注册和工作流相关契约。 |
| Desktop | 上面的步骤使用桌面 profile。桌面 GUI 的安装与首次保存需要按具体 Desktop 版本实测。 |

## 版权与声明

项目代码采用 [MIT License](https://github.com/PensiveFei/deep-read-summarize/blob/main/LICENSE)。示例中引用的论文、视频和短引文仍受其各自权利与授权条件约束。

deep-read-summarize 是独立的第三方项目，与 DeepSeek 或 DeepSeek Harness 官方没有隶属、认可或赞助关系。
