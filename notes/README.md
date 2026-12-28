# DeepRead 笔记馆

## 每周精读

每周一用 DeepRead Core 和官方 `deepseek-flash` 精读一篇公开文章。收录前检查正文覆盖、关键引文和行号。自动检查仍可能漏掉事实错误，阅读时可沿链接回到原文。

<!-- weekly:start -->
| 日期 | 精读笔记 | 阅读问题 | 出处 |
| --- | --- | --- | --- |
| 2026-12-28 | [DROP 评测复盘](weekly/2026-12-28-open-llm-leaderboard-drop.md) | 小数点为什么会让模型的正确答案丢分？ | [原文](https://github.com/huggingface/blog/blob/cd63916631203ca50e410485108b05d42fe76fff/zh/open-llm-leaderboard-drop.md) |
<!-- weekly:end -->

[选题和收录标准](weekly/README.md) · [运行记录](https://github.com/PensiveFei/deep-read-summarize/actions/workflows/weekly-note.yml)

## 同一材料的版本对照

从一个问题出发，对照同一份材料的不同笔记。点击材料名可查看原作。每篇的开头记录了模型、用时、抽查结果和已知问题。

| 材料 | 可以对照的问题 | 0.9.0 | 0.9.1 开发候选 · DeepSeek |
| --- | --- | --- | --- |
| [情绪智力](https://arxiv.org/abs/2307.09042v2) | EQ 分数更高，答题模式就更接近人类吗？ | [DeepSeek](../examples/emotional-intelligence.md) · [千问](../examples/archive/2026-12-18-qwen3.5-4b/emotional-intelligence.md) | [第二次修订](2026-12-18-flash-091/emotional-intelligence.md) |
| [思维链提示](https://arxiv.org/abs/2201.11903v2) | 同一模型的 56.5% 和 58.1% 相差在哪一步？ | [DeepSeek](../examples/chain-of-thought.md) · [千问](../examples/archive/2026-12-18-qwen3.5-4b/chain-of-thought.md) | [质检中断](2026-12-18-flash-091/README.md#思维链提示) |
| [大语言模型入门](https://youtu.be/zjkBMFhNj_g) | 训练和运行一个模型各需要多少资源？ | [DeepSeek](../examples/intro-to-llms-video.md) · [千问](../examples/archive/2026-12-18-qwen3.5-4b/intro-to-llms-video.md) | [较早的完整运行](2026-12-18-flash-091/intro-to-llms-video.md) |

### 这次读出了什么

- **情绪智力**　GPT-4 得分更高，Koala 的答题模式却与人类更相似。新版还纠正了旧稿中 GPT-4 的参数量。10 条关键引文都能在标注位置找到，只有 4 条能同时匹配审核证据。
- **思维链提示**　PaLM 540B 在 GSM8K 上使用思维链提示得到 56.5%，加入外部计算器后为 58.1%。本轮停在质检阶段，保留已发布的两个版本供对照。
- **大语言模型入门**　讲者提到的约 6,000 块 GPU 和 12 天是预训练的例子。较早候选稿的 8 条引文都可按时间码定位，其中一条的审核摘录比标注范围多取了一个词。

[回归过程和局限](2026-12-18-flash-091/README.md) · [0.9.0 实测记录](../examples/README.md) · [千问笔记与配图](../examples/archive/2026-12-18-qwen3.5-4b/README.md)

## 怎样选首页笔记

逐篇核对关键数字、条件和结论，检查引文能否按行号或时间戳找到，再看结构和表达是否清楚。改进明确后才更新推荐，旧稿和原始质检结论留在原链接。开发候选区只收录有插件返回值、计时和抽查记录的笔记，保留未通过的原因。不同运行的模型、设置和环境可能不同，用时仅供参考。
