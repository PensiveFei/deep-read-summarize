# DeepRead

DeepRead is the display name. The repository and DSH plugin remain `deep-read-summarize`; install with `dsh plugin --profile desktop add deep-read-summarize`.

**[DeepRead website](https://pensivefei.github.io/deep-read-summarize/)** · [English](https://github.com/PensiveFei/deep-read-summarize/blob/main/README.en.md) | [简体中文](https://github.com/PensiveFei/deep-read-summarize/blob/main/README.md)

[![MIT license](https://img.shields.io/github/license/PensiveFei/deep-read-summarize)](https://github.com/PensiveFei/deep-read-summarize/blob/main/LICENSE)
[![release](https://img.shields.io/github/v/release/PensiveFei/deep-read-summarize)](https://github.com/PensiveFei/deep-read-summarize/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/PensiveFei/deep-read-summarize/ci.yml)](https://github.com/PensiveFei/deep-read-summarize/actions/workflows/ci.yml)
[![npm total downloads](https://badgen.net/npm/dt/deep-read-summarize)](https://www.npmjs.com/package/deep-read-summarize)
[![npm version](https://img.shields.io/npm/v/deep-read-summarize)](https://www.npmjs.com/package/deep-read-summarize)
[![Listed in awesome-dsh-plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/PensiveFei/deep-read-summarize/)
[![Workspace](https://img.shields.io/badge/Workspace-555555?logo=github&logoColor=white)](https://deepread-workspace.ryf0602001x.workers.dev/)

Turn a paper, book, video, blog post, code repository, or web page into a **Markdown reading note you can keep, edit, and check against the source**.

This third-party plugin runs in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). It attempts to retrieve the source text, reads long material in chunks, and combines the results into a structured note with YAML frontmatter. You can use the note in Obsidian, Notion, Logseq, or another Markdown tool.

[See real notes](#see-the-notes) · [Get started](#get-started) · [Quality and limitations](#quality-and-limitations) · [Common options](#common-options)

> AI-generated notes can omit or misinterpret information. Use them as a starting point for reading, and check important claims and quotations against the source.

## See the notes

[Browse the note gallery](notes/README.md) to read weekly Chinese notes, compare versions of the same material and check the numbers, quotations and timestamps.

On December 18, 2026, DeepRead 0.9.0 used **DeepSeek V4.1 Flash** (`deepseek-flash`) in DSH to read two full papers and the English auto-captions for Andrej Karpathy’s talk.

| Chinese note | What to look for | Reading time |
| --- | --- | ---: |
| [Emotional Intelligence of Large Language Models](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/emotional-intelligence.md) | How EQ scores differ from similarity to human responses | 806.1 s |
| [Chain-of-Thought Prompting](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/chain-of-thought.md) | What changes when the model uses a calculator | 1414.2 s |
| [Andrej Karpathy’s introduction to LLMs](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/intro-to-llms-video.md) | Pretraining, tool use and security risks | 1141.0 s |

All three notes failed automated checks. Each opens with a spot check and known issues. Times include review and revision, exclude source preparation and reflect one run per item. [Sources, checks and timings](https://github.com/PensiveFei/deep-read-summarize/blob/main/examples/README.md).

![DeepSeek note excerpt and PaLM 540B accuracy on GSM8K with standard prompting, chain of thought and an external calculator](https://raw.githubusercontent.com/PensiveFei/deep-read-summarize/main/docs/showcase/showcase-paper-note-cot.png)

## What it does

| You provide | The workflow attempts to retrieve | You receive |
| --- | --- | --- |
| A book: PDF, EPUB, MOBI | Text and chapters | A reading note organized by topic |
| A paper: arXiv, PDF, HTML | Paper text and structure | Research question, method, findings, and limitations |
| A video link | Subtitles first; local transcription when needed and available | A breakdown based on the text obtained |
| A blog post URL or local Markdown / HTML | Article body, headings and code blocks | Claims, examples, qualifications and section references |
| A repository URL or local Git directory | Up to eight files at one commit, including documentation, entry points, implementation and related tests | A project walkthrough with repository paths and original line numbers |
| A web page | Page text | Key points, concepts, and source information |

Extraction depends on source accessibility, available tools, the model, and host permissions. Scanned PDFs generally need OCR first; the workflow does not provide automatic OCR. Complex formulas, diagrams, and poor-quality captions or audio may also need manual handling.

Notes typically include an overview, structural breakdown, glossary, key quotations, critical analysis, and applications. Their contents are model-generated and may differ between inputs and configurations.

## Get started

### 1. Install the plugin

Install and start DSH Desktop once to initialize its desktop profile. **Quit the application completely**, then use the DSH command bundled with Desktop to install the plugin:

```bash
dsh plugin --profile desktop add deep-read-summarize
```

Reopen DSH Desktop when installation finishes. The bundled command may not be on your system PATH; use `resources/runtime/cli/bin/dsh` inside the installation directory (`dsh.cmd` on Windows). Interfaces and commands can change between host versions; see the [official DSH Desktop instructions](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md). Do not run `npm install` or `npm update` directly inside a DSH profile directory.

Deep reading also requires a working model and suitable permissions in DSH. Some sources need additional tools: PDF extraction may need `pdftotext`, YouTube captions may need `yt-dlp`, and local transcription of a video without subtitles may require `uv` and a transcription model.

### 2. Request a reading note

For a first run, choose a local `.txt` or `.md` file in the working directory. Ask DSH to “use the reading plugin to make a concise note from `./input.md`, save it under `./output/`, and give me the final path.” Substitute your filename. Open the Markdown at that path and check the body, quotations and source status.

For an online paper:

```text
Please read this paper in depth and save a Markdown reading note:
https://arxiv.org/abs/2307.09042
```

For a repository, try “Read https://github.com/PensiveFei/deep-read-summarize and trace the plugin entry point through parser registration.” For a blog, provide the individual post URL. You can select `type: "blog"` for independent sites. A repository sample is always marked `partial` and fails the existing whole-source coverage check. If needed, specify an output location, sections to retain, or whether you want timestamps.

For a shorter note, ask for “a concise reading note with key points, terminology, and quotations.” The main agent can select concise mode, which defaults to a minimum count of 500 and omits sections 5–7 while retaining source review. Ask explicitly if you also want critical analysis or the other optional sections. The minimum is not a length cap; the model determines the actual output length.

Hosts with plugin-tool support register `deep_read_summarize`; older hosts use the bundled skill and workflow entry point. The tool returns the note and a suggested path; **the main agent must write the file**. Check that the file was saved and whether the result reports gaps or quality issues.

When an identifiable note is extracted from a wrapper, the optional `draftContext` field records the extraction and retains any surrounding text. That text is not part of the note reviewed against the source.

<details>
<summary>Direct tool-call example</summary>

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

`type` can be `auto`, `book`, `paper`, `video`, `blog`, `repo`, or `web`. Specifying it can skip classification for ambiguous inputs. The tool-call interface depends on the DSH host; asking in conversation is also supported.

</details>

### Local text reading and the Node CLI

This section applies to 0.9.0 and later. Check the latest published version with `npm view deep-read-summarize version`. If it still shows 0.8.2, keep using the existing DSH workflow. To test a local candidate, replace `deep-read-summarize@0.9.0` in the install command below with the path to the verified `.tgz` file.

DSH and the Node CLI share DeepRead Core. The host handles file access, authorization, and delivery. The Model Provider handles model calls. Both hosts can use the same direct DeepSeek Provider, and DSH can switch between managed and direct reading. The shared path accepts one local UTF-8 `.txt`, `.md`, or `.markdown` file.

| Host | Reading provider | How to enable |
| --- | --- | --- |
| DSH headless | DSH-managed model | Set `coreLocalText: true` in the trusted profile. |
| DSH headless | Direct DeepSeek | Configure the model, official origin and allowed files in the trusted profile. |
| Node CLI | Direct DeepSeek | Pass `--provider deepseek`. |

The new DSH Desktop path is experimental. ChatGPT and Claude hosts and standalone OpenAI and Anthropic providers are outside this release. Use a DSH profile on the existing workflow for sources that require downloading, format parsing, or transcription.

**Enable it in DSH.** Install the plugin in a test profile and apply one of the following overrides in the trusted profile. The default uses the existing workflow.

```yaml
- id: deep-read-summarize
  config:
    coreLocalText: true
```

This uses the DSH session's managed model. For direct DeepSeek use the following override and replace the example path with the file's canonical absolute path on the host. The profile authorizes each source explicitly and fixes the target to the official DeepSeek origin. Supply `DEEPSEEK_API_KEY` in the DSH process environment.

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

Both modes use `deep_read_summarize`. A completed Core result includes `contractVersion: 1`, `modelProvider`, and the note. When `delivery.status` is `returned`, the parent agent still needs to write the exact note to the suggested path and confirm the file. Check the tool's `error.code` for direct access or credential failures. To roll back, set `coreLocalText: false` and restart that profile. Later calls use the existing workflow and the plugin stops issuing direct requests.

**Use the CLI.** Install the plugin in a separate directory using Node.js 18 or later. Supply `DEEPSEEK_API_KEY` through the startup environment. The `--provider deepseek` flag authorizes sending the selected file to the official DeepSeek origin.

```bash
npm install --no-save --ignore-scripts deep-read-summarize@0.9.0
./node_modules/.bin/deepread --provider deepseek --format markdown ./input.md
./node_modules/.bin/deepread --provider deepseek --format json --output ./note.json ./input.md
```

Use `node_modules/.bin/deepread.cmd` on Windows. Without `--output`, the result goes to stdout. Progress, errors, and save receipts go to stderr. The output directory must already exist. The default save mode requires hard links. On restricted filesystems, omit `--output` to use stdout. An existing file is preserved unless `--overwrite` authorizes an atomic replacement. Invalid arguments, runtime failures, and Ctrl+C give exit codes 2, 1, and 130. Exit code 0 confirms delivery. Check `qualityPassed` or the review notice in Markdown for the quality verdict.

[Candidate verification and rollback](docs/RELEASE.md#core-v1-候选验收与回退)

## Quality and limitations

The workflow normalizes chunk ranges, checks format and length, and has an independent review agent provide source and quotation evidence. The plugin tool also reads the acquired file in the host and checks its actual line count and the verbatim quotations extracted from section 4. An unreadable or changed source, or a quotation that does not match its line range, cannot pass verification. Results include `qualityPassed`, `qualityChecks`, `qualityEvidence`, and `citationVerification`.

`sourceStatus` is `complete` only when the acquired text exactly matches the user's local plain-text input; `partial` means a known incomplete source, and `unknown` means completeness cannot be established, including web pages, extracted PDFs, subtitles, and transcripts. The compatibility boolean `sourceComplete` is `true` only for `complete`; `false` covers both other states. The source status is retained in the note. Other checks may pass when the status is `unknown`, but that does not prove the original source was fully obtained.

`citationVerification.status` is `verified`, `mismatch`, `unverified`, or `not_applicable`. The legacy raw workflow entry cannot read files in the host; when citations require checking it reports `unverified` and fails quality. The literal check covers only quotations extracted from section 4 and their stated line ranges, not the correctness of other claims or paraphrases.

When quality checks fail, the saved note includes a notice, failed chunks, and up to five issues. The completion status in the default Obsidian and generic templates is changed to “pending review” when it can be identified safely. The complete issue list remains in `qualityIssues`.

These checks have limits:

- **`qualityPassed` does not prove factual accuracy.** Semantic coverage and reasoning still depend on the review agent; a pass with `sourceStatus: unknown` does not prove acquisition completeness. Check important claims, numbers, and quotations yourself.
- **Retrieving the full text does not guarantee understanding it.** Complex tables, formulas, images, or extraction errors can affect the result; incomplete sources or failed chunks are reported as gaps.
- **Captions and transcripts can differ from audio.** Automatic captions and speech recognition can omit words or mishear numbers and negations; checking the note against a transcript does not prove the transcript is accurate.
- **Video timestamps cannot be inferred reliably.** Locations depend on whether the obtained subtitles or transcript contain time information.

## Common options

| Option | Default | Purpose |
| --- | --- | --- |
| `lengthMode` | `standard` | Set to `concise` for the preset: `minWords: 500` and `fastMode: true` by default |
| `minWords` | `2500` | Minimum length; the check counts Chinese characters and words in other text |
| `fastMode` | `false` | Omit the critical analysis, personal applications, and further-reading sections |
| `maxChunks` | `4` | Chunk-count limit, capped at 12; this is not the concurrency setting |
| `contextBudget` | `auto` | Model-aware token budgeting when capacity is available; explicit budget or off |
| `readConcurrency` | `3` | Maximum concurrent chunk reads; higher concurrency is not always faster |
| `maxRetries` | `0` | Repair attempts after a failed quality check; by default, a successfully drafted note receives one review and no repair |
| `outputDir` | `./output` | Suggested note directory; the main agent performs the write |
| `requireCitations` | `true` | Require verifiable source information for key quotations |
| `includeTimestamps` | `false` | Request timestamps for video notes |
| `transcribe` | `true` | Attempt local transcription when a video has no usable subtitles |
| `whisperModel` / `language` | `small` / `zh` | Choose a transcription model and language; set `en` for English when appropriate |
| `device` / `cpuThreads` | `cpu` / `0` | Select the transcription device and CPU thread policy |
| `transcriptCache` | `true` | Reuse validated transcripts when the audio and configuration match |
| `parallelQuality` | `false` | Opt in to parallel source review; budget mode automatically audits multiple chunks independently |
| `readCache` | `false` | Optional cross-run chunk cache; supported by the plugin tool only |

For a direct call, use `options: { "lengthMode": "concise" }`. Explicit `minWords` and `fastMode` values in that call override the preset; for example, `"fastMode": false` retains all sections. Concise mode aims near the minimum but does not impose a maximum length.

To enable `readCache`, also set `readCacheIdentity` to include the provider, pinned model version, and output-affecting settings; change it whenever those change. The caller supplies this identity, and the host cannot verify it automatically. Cache entries are local plaintext and may contain source excerpts; cache hits still receive independent source review.

Other options include `frontmatter` (`obsidian`, `generic`, or `minimal`) and `tempDir`. See the [advanced reference](https://github.com/PensiveFei/deep-read-summarize/blob/main/docs/README-reference.en.md) for detailed options, supported formats, and transcription and cache behavior.

### Token- and structure-aware chunking

The plugin attempts to use the parent model capacity exposed by DSH, assuming its children inherit that model. If capacity is unavailable, it retains character balancing; without a matching tokenizer, it uses a conservative UTF-8 byte estimate. Optional local tokenizer backends require no automatic model downloads.

For example, pass `options` with `{"contextBudget":{"contextWindow":65536,"outputReserve":8192,"targetTokens":12000},"maxChunks":8}` if those capacities match the deployed child model. Budget mode preserves source line numbers, plans paged reads, favors structural boundaries, and fails explicitly rather than discard lines when the budget and chunk ceiling conflict. See [context budget design](docs/CONTEXT_BUDGET.md).

## Time, cost, and privacy

- **Time** depends on content length, retrieval, chunk count, model, and host concurrency. A video without subtitles needs extra transcription; the first run may also download a transcription model.
- **Cost** depends on your model and input/output usage; the project cannot promise fixed time or cost.
- **Privacy:** speech transcription runs locally, but deep reading uses your configured DSH model. With a cloud model, source text, subtitles, notes, or related context may be sent to its provider; check its data-handling terms first.
- **Local files:** temporary source text, transcripts, and optional caches may remain on your device. Check directory permissions and cleanup before processing sensitive material.

## Troubleshooting

- **Plugin unavailable:** check the DSH profile, restart Desktop after installation, and check host-version compatibility.
- **Fetch failure or missing sections:** check source accessibility and required tools; inspect the returned stage, source status, and failed chunks.
- **Only a video description is available:** a complete subtitle or transcript has not been confirmed. Check subtitle and transcription availability, or provide a transcript.
- **Quality check failed:** inspect `qualityIssues` and `qualityEvidence` and review the source as needed. Do not treat an unverified note as a complete account.

For further help, [open a GitHub issue](https://github.com/PensiveFei/deep-read-summarize/issues) with your operating system, DSH and plugin versions, input type, and error details. Remove secrets, private links, and personal data first.

## Development and contributing

Work in a **separate project directory**; do not run npm inside a DSH profile:

```bash
git clone https://github.com/PensiveFei/deep-read-summarize.git
cd deep-read-summarize
npm ci
npm test
npm run test:node
npm run lint
npm run validate
```

The project uses parsers for different input types and supports custom parsers. See the [repository](https://github.com/PensiveFei/deep-read-summarize), [CHANGELOG](https://github.com/PensiveFei/deep-read-summarize/blob/main/CHANGELOG.md), and [CONTRIBUTING](https://github.com/PensiveFei/deep-read-summarize/blob/main/CONTRIBUTING.md).

The [reading-quality benchmark](benchmarks/quality/README.md) provides 16 short public-use cases, annotated reference points, and an offline scorer. Semantic quality requires human review; unreviewed results are not scores.

The [same-model paper comparison](https://github.com/PensiveFei/deep-read-summarize/tree/main/benchmarks/paper-pair) prepares a full paper for direct summarization, plugin reading and blinded review. The [first-use worksheet](https://github.com/PensiveFei/deep-read-summarize/blob/main/docs/first-use-trial.md) covers installation, saving and next-day use.

### DSH compatibility

| DSH entry point | Verification scope |
| --- | --- |
| Headless, `0.2.2-rc.5` | [Recorded Ubuntu run with a live model](https://github.com/PensiveFei/deep-read-summarize/actions/runs/44889014574). The current test also installs the candidate package and compares the returned note with the saved file. |
| Older host, `0.2.0-rc.2` | Plugin registration and relevant workflow contracts were checked. |
| Desktop | The installation instructions use the desktop profile. Record the Desktop version when testing first-time installation and saving through its GUI. |

## License and disclaimer

Project code is available under the [MIT License](https://github.com/PensiveFei/deep-read-summarize/blob/main/LICENSE). Papers, video, and short quotations cited in examples remain subject to their respective rights and permissions.

deep-read-summarize is an independent third-party project. It is not affiliated with, endorsed by, or sponsored by DeepSeek or DeepSeek Harness.
