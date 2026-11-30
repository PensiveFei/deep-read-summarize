# Context budget / 上下文预算设计

## 中文

### 启用

- `contextBudget: "auto"`（默认）：尝试读取 `agent.model.current()` 与 `ctx.llm.resolveModelInfo()` 提供的主代理容量。只有模型容量可用且源文件可在宿主侧稳定读取时才进入预算规划。旧版宿主无法提供容量时沿用字符/行数分块。
- `contextBudget: false`：显式关闭预算规划，恢复原分块和核验路径。
- `contextBudget: { "contextWindow": 65536 }`：由调用者声明实际子代理上下文窗口，其他预算使用默认值。自定义子代理路线或不同模型时，不应把主代理容量当作子代理容量；使用实际限制中最小值，并确认所配置 tokenizer 与模型对应。

例：

```json
{
  "contextBudget": {
    "contextWindow": 65536,
    "outputReserve": 8192,
    "systemReserve": 8192,
    "toolReserve": 2048,
    "safetyReserve": 3277,
    "targetTokens": 12000
  },
  "maxChunks": 8,
  "readConcurrency": 3
}
```

### 可选模型 Tokenizer

默认不添加强制 tokenizer 依赖，也不自动下载模型文件。需要精确文本计数时，在 DSH profile 的项目目录安装与插件可一起解析的可选 peer：

- OpenAI：`pnpm add js-tiktoken@1.0.21`。已识别的 OpenAI 路线可直接使用；其他兼容路线可由调用者显式指定 `contextBudget.encoding`（例如 `o200k_base`，必须与实际模型相符）。
- DeepSeek 或其他 Hugging Face 模型：`pnpm add @huggingface/tokenizers`，将对应固定模型版本的 `tokenizer.json` 与 `tokenizer_config.json` 放在本地同一目录，指定 `contextBudget.tokenizerDir`。例如 `{"contextWindow":65536,"model":"your-model-id","tokenizerDir":"./tokenizers/your-model"}`。资产必须与实部署版本对应；模型名不会触发自动下载。部分 tokenizer 配置可能不被 JS 实现支持。

可选依赖或模型资产缺失、加载或计数失败会明确降级为 `estimated-tokens`。估算采用 UTF-8 字节数，不再把每个中英文字符视为相同 Token。它是对许多字节级模型偏保守的代理指标，而非任意模型的数学上界。Tokenizer 对单行编码也只是工具实际渲染的规划近似，不是完整请求的精确 Token 用量。

### 字段

| 字段 | 默认值或行为 | 含义 |
| --- | --- | --- |
| `contextWindow` | 宿主元数据；未知回退 | 模型总窗口（4,096–10,000,000） |
| `outputReserve` | 宿主输出默认值（不超过窗口 1/3），或 min(8192, 窗口/4) | 模型输出及推理的规划余量，不是 API 强制 maxTokens |
| `systemReserve` | min(8192, 窗口/4) | 宿主系统提示、工具定义及未测历史 |
| `toolReserve` | min(2048, 窗口/10) | 工具协议、调用及附加结果 |
| `safetyReserve` | 窗口 5%，向上取整 | 计数误差与运行余量 |
| `targetTokens` | 12000 | 目标分块负载；必要时升至硬预算，不是固定块大小 |
| `readMaxBytes` | 49152 | 单次读取的规划字节上限，应不大于实际 DSH 工具上限 |
| `readMaxLineChars` | 1900 | 单行可读字符限制；超出时明确失败，避免破坏原始行号 |
| `readMaxLines` | 1000 | 每页最多整行数 |
| `model`, `encoding`, `tokenizerDir` | 未设置 | 可选模型身份、OpenAI 编码、Hugging Face 本地模型资产 |

### 算法

1. 获取代理保存原文；宿主读取稳定快照并核对行数。模型容量存在时，对每一行的带行号近似渲染进行计数，构建累计 Token、字节前缀和。
2. 输入预算 = 总窗口 − 系统余量 − 输出余量 − 工具余量 − 安全余量。另从输入预算减去核验笔记与任务提示空间，得到每块原文硬预算。
3. 动态计算目标分块负载，二分查找不超过预算的最大连续行区间。优先在附近的章节、段落边界结束，尽量不切断代码围栏、显示公式和表格。若结构过大，硬约束优先并标记 forcedBoundary；保持每一原文行属于恰好一块。
4. 每块按工具字节数和行数规划 read 分页（最多 128 页），计算每页附加开销。任何单行不可读，或 maxChunks（仍为 1–12）不足以在硬预算下覆盖原文时，返回 stage=context_budget，不丢行也不启动精读代理。
5. Map 阶段检查实际提示和已规划原文之和；所有结果拼接若超过成稿预算，则分组执行紧凑中间汇总，最多 3 轮，若无法收缩或单项超限，返回明确错误。独立核验与修订同样执行预算预检；无法容纳完整核验时保留笔记但不标记质量通过。

### 诊断与限制

`contextBudget.mode` 为 `characters`、`estimated-tokens` 或 `model-tokenizer`，`capacitySource` 区分显式声明和主代理元数据。预算路径返回每块行号、估算 Token、分页数、分层汇总次数、警告与 `returnEstimatedTokens`（返回整个工具结果的字节估算）。它们不是 API usage，也不代表实际账单。`returnMayExceedBudget` 仅是对主代理容量的提醒；主代理历史、工具实际渲染、推理消耗、动态路由及宿主内部自动压缩都不能由插件完整观测。

裸 workflow 无法读取宿主侧稳定快照或加载 tokenizer，仍走兼容路径。本功能不改变 DSH 配置或强制选择模型；不同子代理路由应声明实际预算。读取代理仍需遵循分页计划并检查实际工具截断。极长单行应在用户确认后使用真实工具限制，或预处理一份有明确来源映射的输入；插件不会擅自改变原文行号。

## English summary

Set `contextBudget` to `"auto"` (default), `false` (legacy behavior), or an object with an explicit `contextWindow` and optional reserves. Automatic capacity uses the parent agent's exposed model metadata, assuming child agents inherit it. Custom routes must be configured with their real capacities.

Install optional `js-tiktoken` for the matching OpenAI encoding, or `@huggingface/tokenizers` for explicitly provided local `tokenizer.json` and `tokenizer_config.json` assets. Missing or unsupported backends fall back to a conservative UTF-8 byte proxy. No model assets are downloaded automatically.

The host plans contiguous whole-line chunks on the actual source snapshot, prefers nearby chapter and paragraph boundaries, avoids splitting fenced code, display math and tables when feasible, and pages tool reads by line and byte limits. Context budgets take precedence over the chunk-count ceiling; impossible plans fail explicitly rather than silently truncate the source. Oversized draft inputs use bounded hierarchical reduction; audit and repair calls are preflighted too.

All reported token counts are planning estimates (even with a model tokenizer, the actual rendered prompt and tool envelopes differ); reserves are not enforced provider-output caps. Parent conversation history and actual API usage are not observed. The raw workflow uses the compatibility path because it cannot load host-side tokenizers or read the stable source snapshot.

