---
title: "《Chain of Thought Prompting Elicits Reasoning in Large Language Models》深度精读笔记"
aliases: ["Chain of Thought Prompting Elicits Reasoning in Large Language Models"]
author: "Jason Wei, Xuezhi Wang, Dale Schuurmans, Maarten Bosma, Ed Chi, Quoc Le, Denny Zhou"
year: "2022"
type: "paper"
url: "https://arxiv.org/abs/2201.11903v2"
tags: ["精读", "学术论文"]
created: 2026-12-18
status: 待核验
---

# Chain of Thought Prompting Elicits Reasoning in Large Language Models

Jason Wei, Xuezhi Wang, Dale Schuurmans, Maarten Bosma, Ed Chi, Quoc Le, Denny Zhou（2022） · [arXiv:2201.11903v2](https://arxiv.org/abs/2201.11903v2) · [示例与运行方法](README.md)

**2026-12-18** · DeepRead 0.9.0 · DSH headless 0.2.2-rc.5 · `deepseek-flash` · 精读 1414.169 秒 · [分项耗时](#本次运行记录)

> [!WARNING]
> **自动质检未通过。** 第 2.5 节把[表 4](https://arxiv.org/pdf/2201.11903v2#page=6)的示例称为“反例清单”，应为“示例清单”。[附录 A.2](https://arxiv.org/pdf/2201.11903v2#page=14)中的 54% 指 50 个错误答案里需要大幅修改的比例，不能直接当作语义理解错误的比例。

[表 1 的计算器说明](https://arxiv.org/pdf/2201.11903v2#page=2) · [表 3 的消融实验](https://arxiv.org/pdf/2201.11903v2#page=4) · [表 12 的完整对照](https://arxiv.org/pdf/2201.11903v2#page=17) · [另读情绪智力笔记](emotional-intelligence.md)

<details>
<summary>查看原文抽查与引文核验结果</summary>

- **数值**。第 17 页表 12 中 PaLM 540B 在 GSM8K 的标准提示、思维链、思维链加计算器依次为 17.9%、56.5%、58.1%。最终稿区分了三种条件。相同表格中 MultiArith 从 95.7% 降到 94.7%，计算器的收益取决于任务。
- **引文与证据分开核对**。合并空白后，9 条独立英文块引文均能在输入找到。第 4 节最后一条实际跨第 1736–1738 行，核验记录只给到第 1737 行。另有中文转述（如“约 100B 以上才优于 standard”）被作为逐字引文提交核验，无法与英文原文直接匹配。程序返回 `quote_not_in_range`，保留未通过结论。

原论文采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。此处为中文笔记、英文节选及另附核对记录。

</details>

<details>
<summary>查看插件返回的质量提示</summary>

> **质量提示：本笔记未通过检查，请对照原文复核。**
>
> 需要复核：
> - 原文核验未通过或缺失：terminologyConsistent
> - 范围说明：笔记中标注为 Abstract L11–14 的整句以及 §3.2 L266–270、Appendix A.4/A.5、Table 22 表注（L1736–1738）等引文均不在本块（540–1060），未作核验、未返回记录；“约 100B 以上才优于 standard”属 §3.2，而本块 L548–550 仅支持符号任务“only arises at the scale of 100B model parameters”，笔记未把两者混用。
> - 片段归属说明：'sufficiently large language models' 与 'tasks that otherwise have flat scaling curves' 两个片段在本块 §8 结论（L772–774）逐字出现，但笔记将其系于 Abstract 全句（L11–14，不在本块），故相应记录定位到 §8 并注明。
> - 轻微措辞：笔记 §2.5 对 L548–550 的引述写作“只在约 100B 参数规模出现”，原文为 'at the scale of 100B model parameters'，多出“约”字；不影响结论与条件。
> - 轻微措辞：笔记 §2.6 对 Table 5 StrategyQA 示例概述为“越战约 6 个月、骆马妊娠期约 11 个月”，原文示例链写的是 'The War in Vietnam was 6 months' 与 '11 months'，无“约”字；属概述性四舍五入，不影响理解。
> - 另有 23 项，请查看本次精读结果中的完整问题列表。

> 来源状态：完整（与本次提供的本地纯文本一致；不代表内容事实正确）。

</details>

---

> 论文提出思维链提示（chain of thought prompting, CoT prompting）：在少样本示例中示范中间自然语言推理，使足够大规模的语言模型在算术、符号与常识多步任务上出现显著扩展增益；该方法无需微调，但高度依赖模型规模、提示设计与评测条件。

**阅读与定位说明**：本笔记覆盖所提供 `source.txt` / `input.txt` L1–2082 的抽取文本，共 2,082 行。原始 PDF 未独立取得，来源状态与物理页序均未独立核验，因此不声称已获得原始来源全文，也不生成 `#page=N` 链接。文中 `L…` 均指该抽取文本行号，不是 PDF 页码；定位以章节、表号、图号、表注和行号为主。抽取文本中的 `[PDF p.N]` 页标仅作辅助线索，未经独立核对。论文中的百分比、比较结论均尽量就近标注模型、数据集、指标、是否使用外部计算器及解码/种子条件；抽取文本未给出或未能确认的，明确标为缺失。

## 1. 概述

论文关注一个核心问题：语言模型在需要多步推理的 system-2 任务上，为什么常常表现出“扩展曲线平坦”（flat scaling curves），以及能否仅通过提示让足够大的现成模型产生中间推理步骤。作者把这类任务概括为需要缓慢、审慎、多步思考的任务，包括逻辑、数学与常识推理；即使模型达到数千亿参数，标准少样本提示在这些任务上仍可能表现很差（§1；§3.2，L262–270）。

方法上，论文不微调模型，而是在少样本示例（few-shot exemplars）中为每个输入—输出对补上一段自然语言中间推理，再给出最终答案；模型回答时先生成类似步骤。作者强调称之为 chain of thought 而非 solution/explanation，是因为它位于答案之前，模拟逐步思考过程；解释通常在答案之后出现（§2，L96–116）。作者还将其概括为四种性质：分解问题并分配计算、提供可解释性窗口、适用于多种任务、在足够大的现成模型上易于获得（§2，L117–142）。

实验覆盖三类任务：算术（SingleOp、SingleEq、AddSub、ASDiv、MultiArith、GSM8K 六个数学应用题数据集）、符号（last letter concatenation、reverse list、coin flip 三个“toy tasks”）和常识（CommonsenseQA、StrategyQA、BIG-bench Date Understanding、Sports Understanding）。模型包括 LaMDA 422M–137B、PaLM 8B–540B，以及 GPT-3 davinci 复现；主实验使用贪婪解码，LaMDA 报告 5 个随机种子平均，PaLM 只报告单一种子（§3.1，L212–223；§4；§5）。

总体结论是：CoT 在较难任务上显著改善扩展性，并在 GSM8K 上由 PaLM 540B + CoT + 外部计算器取得 58.1% 的“新 SOTA”；该数字低于 Table 1 中 9–12 岁儿童的 60%，同模型标准提示仅为 17.9%（Table 1，L129–138；指标为 GSM8K 准确率）。消融显示，仅输出方程、仅增加 token 计算量、仅在答案后补推理，都远不如正常 CoT（Table 3，L328–337）。常识任务上，PaLM 540B + CoT 在 StrategyQA 的 solve rate 为 75.6%、在 Sports Understanding 为 95.4%，分别对比此前 SOTA 69.4% 与 unaided sports enthusiast 84%（§5.2，L672–675）。不过，在论文所考察的较难算术任务（MultiArith、GSM8K，指标为 solve rate %）上，约 100B 参数是观察到 CoT 开始优于标准提示的关键门槛（§3.2，L266–270；Figure 3）；符号任务中，对未见符号进行抽象操作的能力也仅在约 100B 规模出现（§4.3，L548–550）。小模型会生成“流畅但不合逻辑”的链；加之美化提示、人工判准、模型不公开等因素，论文的结论应被理解为有明确条件限制的实证发现，而非对“模型已具备忠实推理能力”的证明。

## 2. 结构拆解

论文正文由 §1–§8 构成：§1 引言，§2 方法，§3 算术推理，§4 符号推理，§5 常识推理，§6 讨论，§7 相关工作，§8 结论；附录 A–D 包含错误分析、补充实验、完整 prompt 和替代标注者版本。以下按主题重组，并优先用表号、图号、章节和抽取文本行号标注出处。

### 2.1 研究问题、方法与实验设置

**研究问题。** 作者追问：在需要多步推理的 system-2 任务上，能否不更新参数，仅通过提示诱导模型生成中间步骤？以及这种能力如何随模型规模变化？（§1；§6）作者用 flat scaling curve 描述“单纯增大规模不带来实质提升”的现象，并把 CoT 视为打破这类曲线的可能机制（Abstract，L11–14；§3.2）。

**方法核心。** CoT prompting 在示例中保留“问题—自然语言推理链—最终答案”的格式；标准提示（standard prompting）只给“问题—答案”。模型在测试时先生成类似推理，再给答案。作者称其适用于任何“人能用语言解决”的任务，但实验集中在算术、符号和常识（§2，L117–142）。

**四项方法性质。** 第一，分解与计算分配：把多步问题拆成中间步骤，使更多计算可分配给需要更多推理步的问题。第二，可解释性窗口：展示模型可能如何得到答案，便于定位错误；但作者同时承认完整刻画模型计算仍是开放问题（§2，L119–125）。第三，任务通用性：可用于数学应用题、符号操作和常识推理。第四，易获得性：只需在 few-shot exemplars 中加入 CoT，无需额外训练（§2，L126–142）。

**实验设置。** 算术部分使用六个小学水平应用题数据集，题量合计 5,480：SingleOp 562、SingleEq 508、AddSub 395、ASDiv 2,096、MultiArith 600、GSM8K 1,319（Table 11，L1474–1497）。主实验用同一组 8 个手工编写的通用示例，且作者称这些示例“未经过 prompt engineering”；模型为 LaMDA（仅预训练检查点）和 PaLM；贪婪解码，LaMDA 取 5 个随机种子平均（每个种子使用不同的示例随机顺序），PaLM 单种子（§3.1，L200–223）。符号任务包含三个：last letter concatenation、reverse list、coin flip，各设域内（in-domain，步数与示例相同）与域外（OOD，步数更多）测试（§4.1–§4.2，L434–462）。常识部分四个数据集：CommonsenseQA 与 StrategyQA 各从训练集随机取 8 个示例并人工写链；两个 BIG-bench 任务无训练集，取评估集前 10 个样例作示例，报告其余样例（§5.1，L599–666）。

### 2.2 算术主结果与规模扩展

GSM8K 是论文最受关注的基准。Table 1 给出的比较如下，指标为 GSM8K 准确率（%）；表注明确 finetuned GPT-3 与 CoT 结果使用外部计算器（Table 1，L129–138，表注 L131–132）：

| 条目 | 模型/设置 | GSM8K | 原文位置 |
|---|---|---:|---|
| 任务特定微调 | Finetuned GPT-3 175B + 外部计算器 | 33% | Table 1，L134 |
| 此前 SOTA | Finetuned GPT-3 175B + verifier + 外部计算器 | 55% | Table 1，L135；Table 12 脚注 i |
| 儿童基线 | 9–12 岁儿童（Cobbe et al., 2021） | 60% | Table 1，L136 |
| 标准提示 | PaLM 540B，standard prompting | 17.9% | Table 1，L137 |
| 思维链提示 | PaLM 540B，CoT prompting + 外部计算器 | 58.1% | Table 1，L138；Table 12，L1514 |

因此 58.1% 应完整表述为“PaLM 540B + CoT + 外部计算器”。它比同模型标准提示的 17.9% 高约 40.2 个百分点，比此前 SOTA 的 55% 高 3.1 个百分点，但仍低于 60% 的儿童基线 1.9 个百分点。Table 12 进一步把 PaLM 540B 在 GSM8K 上未加计算器的 CoT 列为 56.5%、加计算器列为 58.1%，与 Table 3 的 56.5% 对照，可解释 1.6 个百分点的差异来源（Table 12，L1513–1514；Table 3，L333）。

规模趋势方面，作者把六个数据集分成两组。Figure 2 的四个较易数据集（SingleOp、SingleEq、AddSub、ASDiv）上，standard prompting 随参数量上升已有明显曲线，到约 100B 已具合理解题能力，加入 CoT 对大模型只有轻微提升；Figure 3 的两个较难数据集（MultiArith、GSM8K）上，standard prompting 曲线基本平坦，CoT 才带来随规模上升的改善（§3.2，L255–270；Figure 2/3；模型族为 LaMDA/PaLM，指标为 solve rate %）。作者的关键表述是：在这两个较难数据集上，CoT prompting 只在约 100B 参数以上优于 standard prompting，更小模型会生成“流畅但不合逻辑”的链，反而低于标准提示（§3.2，L266–270）。

需要保留一个文本层面的疑点：§3.1 在列出 PaLM 规模时写 8B/62B/535B（L216），而摘要、§1、Table 1、Table 3 多写 540B；当前材料未说明是口径差异还是笔误。引用时应保留表号与原始写法，不把 535B 与 540B 静默合并。

### 2.3 消融、外部计算器与 hop 分析

Table 3 在 GSM8K 上比较 LaMDA 137B 与 PaLM 540B，指标为 GSM8K 准确率（%），条件为标准提示与 CoT 提示：

| GSM8K acc. (%) | LaMDA 137B | PaLM 540B |
|---|---:|---:|
| Standard prompting | 6.3 | 17.9 |
| Chain of thought prompting | 14.8 | 56.5 |
| 消融：Equation only | 5.7 | 21.7 |
| 消融：Variable compute only | 6.0 | 17.7 |
| 消融：Thought after answer | 5.9 | 18.0 |

Table 3（L328–337）；LaMDA 为 5 种子平均、PaLM 单种子，贪婪解码（§3.1，L217–223）。Table 3 未标注外部计算器；其 CoT 行的 14.8/56.5 与 Table 12 中未加计算器的 CoT 行一致。Table 12 的 +calculator 行中，LaMDA 137B 为 19.5%（Table 12，L1518），PaLM 540B 为 58.1%（Table 12，L1514）。

三个消融各有针对性。Equation only 只要求模型在答案前输出一个数学方程。Table 12 的 LaMDA 137B 无计算器结果显示，它在四个较易数据集上高于标准提示：SingleOp 78.4% 对 72.8%、SingleEq 58.1% 对 47.4%、AddSub 54.6% 对 42.1%、ASDiv 46.9% 对 40.7%（Table 12，L1520 对 L1516）；但在 GSM8K 上帮助有限：PaLM 540B 为 21.7%，虽高于标准提示 17.9%，却远低于 CoT 的 56.5%；LaMDA 137B 为 5.7%，甚至低于标准提示 6.3%（Table 3，L332–335）。作者的解释是 GSM8K 题目语义复杂，难以不经中间推理直接转成方程（§3.3，L338–342）。Variable compute only 让模型输出与解题方程字符数等量的省略号，以隔离“更多中间 token/计算量”；结果与基线大致相同（PaLM 17.7% 对 17.9%；LaMDA 6.0% 对 6.3%），说明单独增加计算量不是 CoT 成功的原因（Table 3，L336；§3.3，L343–354）。Thought after answer 把 CoT 放在答案之后，以隔离“激活预训练知识”；结果也接近基线（PaLM 18.0% 对 17.9%；LaMDA 5.9% 对 6.3%），说明顺序性的中间推理本身有额外作用（Table 3，L337；§3.3，L355–364）。

Appendix A.4 进一步引入 Python 外部计算器：对生成 CoT 中的所有方程执行计算，多方程时用字符串匹配把前一方程结果传给后续方程（L1394–1404）。就在表内各模型—任务组合而言，不能把这一点概括为“所有组合都提升”，只能限定为“整体明显提升 CoT 与 equation-only 两种提示变体，但并非每个组合都提升”。这是有依赖条件的结论：LaMDA 137B 的 CoT+calculator 在六个算术数据集上全部高于未加计算器版本：SingleOp 76.0→82.0、SingleEq 56.6→76.3、AddSub 50.8→69.1、ASDiv 46.9→54.9、MultiArith 45.0→55.4、GSM8K 14.8→19.5（Table 12，L1517–1518）；其 equation-only+calculator 也在六个数据集上全部提升，例如 GSM8K 5.7→15.2、MultiArith 5.7→29.9、ASDiv 46.9→57.6（Table 12，L1520–1521）。但 Table 12 同时显示：PaLM 540B 加计算器后，SingleOp 94.1→94.0、SingleEq 92.5→92.3、MultiArith 95.7→94.7，均略有下降；ASDiv 68.6→72.6、GSM8K 56.5→58.1、AddSub 91.9→91.9（Table 12，L1513–1514）。作者正文称加计算器“significantly boosts performance of chain of thought prompting on all tasks”（L1402–1404），Table 12 表注也概括为显著提升 CoT 与 equation-only 两种变体（L1498–1502）；但按表内单元格核对，这一概括对 PaLM 540B 并非每个任务都严格成立。

作者把 1 hop 定义为一次 `+,-,*,/` 运算，报告 LaMDA 137B 方程准确率随 hop 增加由 83%（1-hop）降到 36%（2-hop）、9.5%（3-hop）；材料未交代该统计的分母与单位（L1405–1410）。据此作者推断：拆成单 hop 只能解释一部分收益，CoT 还把复杂问题拆成更易做对的子问题，提高每步语义理解（A.4，L1413–1419）。不过 Table 12 也存在反例：PaLM 540B 在 ASDiv 上标准提示 73.9% 高于 CoT 68.6%，CoT+calculator 也仅 72.6%；LaMDA 137B 的 equation-only+calculator 在 ASDiv 为 57.6%，高于 CoT+calculator 的 54.9%（Table 12，L1512–1514、L1518、L1521）。这些反例在附录中未展开讨论。

### 2.4 稳健性与提示设计

§3.4 用多标注者、多风格、随机示例集和不同模型检验稳健性。主实验的链由 Annotator A 编写；共同作者 B、C 独立为同一组 8 个示例重写链（Appendix D，Table 28 表注 L1988–1990）。在 MultiArith 与 GSM8K 上，用 LaMDA 137B 评测。Figure 4 以图形呈现 A、B、C 三种标注者、A 的简洁风格（concise style）以及另一组 exemplars 的定量结果；正文称所有链都明显优于 standard prompting，但承认标注者之间存在一定方差，且 Figure 4 只给图形，未给出逐项精确数值或对应表格（§3.4，L365–402；Figure 4，L389–391）。因此，关于 A/B/C 的结果更准确的说法是“有定量图形，但无逐项精确数值或表格”，不是“未给出定量结果”。

作者还从 GSM8K 训练集随机抽取 3 组各 8 个 exemplars；这些训练样本本身含推理步骤，抽样限制为 ≤60 tokens、≤2 步，以便与手工示例公平比较（footnote 5，L423–425）。结果与手工示例相当，且明显优于 standard prompting（§3.4，L403–410）。改变 exemplar 数量时收益仍稳健（Appendix A.3，Figure 7），GPT-3 davinci 的总体结论也与 LaMDA 137B 相当（Figure 8）（L1261–1393）。不过 A.3 的脚注给出例外：在 CoT 下，GPT-3 davinci 在 last-letter concatenation 上为 28.4%，远低于 LaMDA 137B 的 77.7%，改用 text-davinci 后升至 55.8%；GPT-3 在 standard prompting 下做 2-flip coin flip 时表现更好，到 3-flip 时该能力消失（fn.10，L1423–1428）。原文还提到 8 个示例已填满输入长度（§3.4，L412–413；A.3 称受 1,024 token 输入长度限制，L1261–1264）。

提示工程方面，Table 22 表注明确说仅对 reverse list 做了 prompt engineering，其他任务没有（L1736–1738）。这并不与 §3.1 的数学示例“未经过 prompt engineering”构成同一任务上的矛盾：reverse list 属于符号任务，数学示例属于算术任务；真正的问题是不同任务之间的提示打磨强度不可比，作者也没有主张“提示设计不影响结果”。示例数量的对照则需要按任务协议分开。算术部分，§3.1 明确用同一组 8 个手工数学示例，Table 20 也确为 8 个，A.3 所称“主实验固定 8 个”（L1261–1264）应与这一算术设置对照，不能拿它作为符号或常识表的统一基准。符号部分的 Table 21/22/23 分别显示 4/8/8 个示例，原文 §4.2 未另行给出目标示例数，故只能记录展示数，不能判定主实验实际用了几例。常识部分，§5.1 规定 CommonsenseQA、StrategyQA 各从训练集随机取 8 个，两个 BIG-bench 任务各取评估集前 10 个（L662–666）；但按抽取文本可数，Appendix C 的 Table 24/25/26/27 分别为 7/6/6/8 个。Table 27 的 8 与 BIG-bench 的 10 冲突，Table 24/25 的 7/6 也与 8 冲突，Table 26 的 6 与 10 冲突。论文标题称 Appendix C 为 “Full Prompts”、各表题称 “full chain of thought prompt”，因此这些差异不能轻描淡写为无关紧要：现有材料无法判定是附录只展示子集、抽取漏项，还是正文协议/表题计数表述有误；不能把表内 7/6/6/8 直接当成实际协议，也不能无条件说附录给出了完整 prompt。Appendix D 的 B/C 是熟悉 CoT 研究目标的共同作者（Table 28 表注，L1988–1990），并非独立盲法标注者；正文未给 A/B/C 的逐项精确数值或对应表格，只有 Figure 4 的图形。

### 2.5 符号推理与域外泛化

§4.1 设置三个“toy tasks”：last letter concatenation、reverse list、coin flip。以 last letter concatenation 为例，示例为 2 个词，in-domain 为 2 词，OOD 为 3 词、4 词；reverse list 的 in-domain 为 5 项，OOD 为 6、7 项；coin flip 的 in-domain 为 2 次翻转，OOD 为 3、4 次（§4.1，L434–462）。§4.2 为每个任务手工编写 CoT exemplars（Table 4，L514–534）。这里有一处原文内部不一致：§4.1 写 reverse list 的 in-domain 为 5 项（L460），而 Table 4 的反例清单只有 4 项“glasses, pen, alarm, license”（L523）；本笔记如实记录两处，不推断主实验实际采用哪一种。

作者称 in-domain 任务是“toy tasks”，因为示例已提供完整的解题结构，模型只需在新符号上重复步骤（§4.3，L545–548）。结果上，在 LaMDA/PaLM 的 solve rate（%）评测中，in-domain 条件下 standard prompting 大多只能取得较低但非零的准确率，CoT 能使“大多数问题被解决”；OOD 条件下 standard prompting 在多数场景完全失败，CoT 则出现随规模上升的曲线，但仍低于 in-domain（§4.3，L541–558）。作者称对未见符号进行抽象操作的能力“只在约 100B 参数规模出现”（L548–550）。Figure 5 展示三个任务在 in-domain/OOD、standard/CoT、LaMDA/PaLM 下的 solve rate（%），图题称 CoT 能在 standard few-shot 不足时取得良好表现；但 §4.3 结果段与 Figure 5 图题均未给出逐点精确数值，因此不能安全给出 Figure 5 的具体百分比或“提升多少点”（Figure 5，L512–513；§4.3，L541–558）。

模型比较方面，PaLM 540B 不用 CoT 已能解决 reverse list 与 in-domain coin flip；但 CoT 仍显著提升 PaLM 64B 在这些任务上的表现。作者称 PaLM 64B 在多数情况下优于 LaMDA 137B，并推测原因是训练数据质量更高（§4.3，L554–558）。这不是同族、同数据、同训练配比的受控比较，只能视为相关性证据。

Appendix B 的符号案例进一步显示“推理链正确”不等于“最终答案正确”：Table 13 的 last letter 任务中，Waldo Schmidt 答 `ot` 正确，Daniel Friedman 答 `lm` 错误（应为 `ln`）；Table 14 的 reverse list 中，模型能正确念出“Fifth is sweet… First is button”，最终却输出 `sweet, tissue, button, stamp, light`（应为 `sweet, tissue, light, stamp, button`），属于“步骤对、最终组装错”；Table 15 的 coin flip 中，Kristian 不翻、Dallas 不翻，模型却误当 Kristian 翻了，答 `no`（应为 `yes`）（L1527–1566）。

### 2.6 常识推理、日期与运动理解

§5 覆盖四个常识任务：CommonsenseQA（复杂语义与先验知识）、StrategyQA（多跳策略推理）、BIG-bench Date Understanding（日期推断）、Sports Understanding（运动陈述合理性判断）（L599–606）。Table 5 给出四类 CoT 示例：CommonsenseQA 由“Sammy 想去人多的地方”推出 populated areas；StrategyQA 由“越战约 6 个月、骆马妊娠期约 11 个月”推出不能生两次；Date Understanding 由 06/01/1943 延迟一天推出 today 为 06/02/1943、10 天前为 05/23/1943；Sports Understanding 由“Joao Moutinho 是足球运动员、NFC championship 属美式橄榄球”判断陈述不合理（L570–594）。这些示例不只是格式模板，也注入任务分解方式与外部知识。

结果上，四个任务中标准提示随规模提升而改善，CoT 进一步提升，且 PaLM 540B 的提升最大（§5.2，L667–677）。以 solve rate（%）计，在 PaLM 540B + CoT 条件下，StrategyQA 为 75.6%（对比此前 SOTA 的 69.4%），Sports Understanding 为 95.4%（对比 unaided sports enthusiast 的 84%）（§5.2，L672–675）。Figure 6 展示 solve rate（%）随规模变化（L659–661）；正文未给逐点数值。

Appendix B 的 CommonsenseQA/StrategyQA 示例显示错误形态多样：Table 16 中，模型对 momentum、fast food restaurant 等题答对，但对“狗需要什么”推理说只有 bone 是狗需要的，答 `(a) bone`（GT 为 `(d) lots of attention`）；对 reception area 推理说只有 people 在等，却答 `(e) hotels`（GT 为 `(d) people`）；Table 17 中，Exorcist 与 Pollock 题答对，Harry Potter 可订 Asiana 航班答 `yes`（GT `no`）、sophist 用 épée 答 `yes`（GT `no`）（L1567–1620）。Table 18 的 Date Understanding 两例分别属于“未先由明天反推今天”和“未验证回文日约束”：Jane 题问“一周前”，模型直接答 7/2/1972，GT 为 07/01/1972；2020 回文日题模型取 02/29/2020、明天 03/01/2020，GT 为 02/03/2020（L1634–1645）。Table 19 的 Sports Understanding 四题中两对两错：Moutinho “out at third” 属棒球，答 `no` 正确；Brogdon “eurostepped” 属篮球，答 `yes` 正确；Derrick White “backhanded a shot” 被判为篮球而答 `yes`（GT `no`，属冰球）；Nazem Kadri “out at home” 被判为冰球而答 `yes`（GT `no`，属棒球）（L1648–1667）。这些案例说明，推理形式成立时，前提事实错误仍会导致最终错误。

常识评测的 few-shot 协议也需注意：CommonsenseQA 与 StrategyQA 从训练集随机取 8 个样例；两个 BIG-bench 任务直接取评估集前 10 个样例作 exemplars，再报告其余样例（L662–666）。这可能改变评测分布，与标准测试集划分不同；Sports Understanding 的“unaided sports enthusiast”在可见文本中未说明招募方式、人数或专业背景，84% 只能作粗略参照。

### 2.7 正确链与错误链分析

Appendix A.1 人工检查 LaMDA 137B 在 GSM8K 上最终答对的 50 条 CoT（L1049–1053）。按作者分类：1 条为“correct by chance”（推理错误但碰巧答对，Table 7 企鹅题：36 只，1/3 游泳=12、1/3 进洞=12，直接答 12，未显式做 36−12−12）；4 条有轻微瑕疵：1 条 underspecified（John 房子窗，中间表述有误但最终 20 对）、1 条 unrelated but correct statement（Ann 9 岁、哥哥 18 岁，中间插入“she will be 12”无关句，最终 21 对）、2 条 imperfect equation（加油站、Nissa）；其余 45 条与人类可能生成的 ground-truth CoT 等价。Table 7 表注的口径是 5/50 有瑕疵、45/50 等价（L1096–1099）。Table 6 的 Grandma 题把“被拿走多少”写成“26 pieces were left”，推理陈述与问题不一致而答案 26 正确（L1081–1089）。原文没有说明这个示例是否属于 Table 7 所称的 45/50 “equivalent” 集合；如果它被算入，那么“正确/等价”的判定确实偏松。更准确地说，这是由 Table 6 与 Table 7 对照得出的推断，而不是原文明确陈述。

Appendix A.2 随机抽取 LaMDA 137B 在 GSM8K 上的 50 条错误输出，按“使 CoT 变正确所需的最小修改”分类（L1142–1144）：Calculator error only 8%（原文只给百分比；按 50 条样本折算为 4 条），例如 Table 8 Dan 玫瑰：3×25×8 写成 300（应 600）；A.2 同段报告加 Python calculator 后 GSM8K CoT 由 14.8% 升至 19.5%（Table 8，L1195–1205；L1151–1159；对应 Table 12，L1517–1518）。Symbol mapping error 16%（原文只给百分比；折算为 8 条），例 Jill 工资：把 15×50 写成 15×30=450，且后续 `20×1750 + 30×450 = $36,500` 按数字应为 48,500，该例还叠加计算错误（Table 8，L1206–1220）；One step missing 22%（原文只给百分比；折算为 11 条），例 Kelian 两份食谱 20 与 40 条指令，直接答 40，漏掉 20+40（Table 8，L1221–1229）。需大改 27/50（54%），几乎都涉及 semantic understanding error，其中 8/27 另有不连贯 CoT（L1184–1192）。Table 9 的两例可展示“需大改”的具体形态：Gretchen 110 枚硬币题把总数误解为“金比银多 30”，先算 110−30=80 枚银币、再算 110−80=30 枚金币，最终答 30；dance class 题在比例关系上写出 (25+20)−(25+20)=100%，被 Table 9 标为“INCOHERENT CHAIN OF THOUGHT ERROR”（Table 9，L1232–1260；8/27 不连贯的统计见 L1184–1192）。另 34% 的样本在其他错误之外还含计算错误，即约 42% 样本含计算错误，但主分类与计算错误并非互斥（L1160–1163）。这些比例只来自 LaMDA 137B + GSM8K 的 50 条错误样本，不能直接外推到其他模型或任务。

### 2.8 与同模型微调及其他方法的比较

Appendix A.5 比较“少样本 prompting”与“同模型 finetuning”。设置是 LaMDA 137B 在 GSM8K 训练集（含中间步骤）上微调，prompting 与 finetuning 均使用 external calculator；并按训练样本最大 hop 数切分子集（L1420–1449）。Table 10 的 GSM8K solve rate 结果为：finetune ≤2 hops（N=2,261）14.0%；≤3 hops（N=4,080）20.5%；全训练集（N=7,473）31.0%；CoT prompting 用 8 个均 ≤2 hops 的示例，达 19.5%（L1434–1440）。这 19.5% 与 Table 12 的 LaMDA 137B CoT+calculator 一致（Table 12，L1518）。作者据此强调 prompting 的样本效率与向更多 hop 问题泛化的优势（L1450–1458），但全量 finetune 的 31.0% 明显高于 prompting 的 19.5%；Table 10 表注本身也只说 prompting 超过 ≤2 hops、与 ≤3 hops 相当，并未超过全量微调（L1432–1433）。格式上，finetuned 137B 有 98% 概率输出 `{thoughts}. #### {final answer}`，prompting 仅 80% 概率输出 exemplar 格式 `{thoughts}. The answer is {final answer}`；凡不含“The answer is”的预测算错，作者认为这可能低估 prompting（fn.11，L1459–1471）。

Appendix A.4 将 CoT 与 Cobbe et al. (2021) 直接对照：作者称“A similar observation was made in Cobbe et al. (2021)”（L1398–1399）。Table 12 把 LaMDA 137B CoT+calculator 的 GSM8K 19.5% 与 GPT-3 175B 在 500/1,000 例上微调的 18/21% 并列；脚注 f/g 明确这两个 GPT-3 基线也使用 external calculator（Table 12，L1504–1505、L1509、L1518）。Table 12 还把 PaLM 540B 的无计算器 CoT 56.5% 与使用 calculator + verifier 的此前 SOTA 55% 并列（Table 12，L1510、L1513）。表注谨慎地只说 CoT “compares well with” GPT-3 175B 在 GSM8K 500/1,000 例微调的结果。

Table 12 的基线行需用原表标签，而不能笼统写成“弱监督/有监督基线”：
- 行标“Unsupervised model”：GenBERT 28.3（SingleOp）、MTMSN 32.5（SingleEq）/32.2（AddSub）（Table 12，L1508；脚注 a/b，L1503）。
- 行标“Supervised baseline model”：relevance classifier 94.9（AddSub）、GPT-2 k-fold 61.4（ASDiv）、LCA operation classifier 60.5（MultiArith）、GPT-3 175B + external calculator 在 500/1,000 例上 finetune 的 18/21（GSM8K）（Table 12，L1509；脚注 c/d/e/f/g）。
- 行标“Prior state of the art”：relevance classifier 94.9（AddSub）、Graph2Tree 75.3（ASDiv）、GPT-3 175B + external calculator + verifier 的 55（GSM8K）（Table 12，L1510；脚注 c 见 L1503，h/i 见 L1506）。

客观看，CoT 在复杂算术任务上有竞争力：在无计算器条件下，PaLM 540B 的 MultiArith 为 95.7%、GSM8K 为 56.5%，LaMDA 137B 分别为 45.0%、14.8%；但在 AddSub、ASDiv 等任务上仍低于专门的有监督 SOTA：AddSub 的 94.9% 对 PaLM CoT 91.9% / LaMDA CoT 50.8%，ASDiv 的 75.3% 对 PaLM 68.6% / LaMDA 46.9%（Table 12，L1509–1517；均为 solve rate %）。此外，PaLM 540B 在 ASDiv 上 standard prompting 73.9% 高于 CoT 68.6%，+calculator 仍只有 72.6%（Table 12，L1512–1514），说明“CoT 总优于 standard”也并非在所有任务上成立。

§7 把 CoT 与几条研究线区分开：多数 prompting 方法关注为特定任务优化输入或提示，本文则引导模型产生“self-assisting outputs”，方向更正交（L725–729）；自然语言解释（NLE）主要服务可解释性，解释常与预测同时或在其后生成，而 CoT 的链在答案之前，目标是多步分解（L730–741）；形式规则、finetuning rationale、程序归纳常依赖微调或任务专用数据，作者主张本文是首个用 prompting-based approach 证明足够规模 off-the-shelf 模型可被诱导推理的工作（L742–752），但这是作者的优先权主张，需结合更广文献核验。相对 Cobbe et al. (2021)，本文不修改模型、不加 verifier，保留单一模型多任务能力；相对 Nye et al. (2021) 的 scratchpad，本文把数学表达式、Python 程序上的中间计算推广到自然语言，主张其更开放域、更接近“natural language programs”（L753–766）。§8 则把 CoT 视为模型规模的涌现属性（L771–774），§6 认为 standard prompting 只给出模型能力的一个下界（L694–700）。

### 2.9 复现性、附录材料与作者自述局限

Reproducibility Statement 承认 LaMDA/PaLM 并不公开；作者提供了所有任务的 prompts、LaMDA 137B 的 inputs/targets/predictions，以及 GPT-3 davinci 的补充结果（L776–783）。这意味着最受关注的 PaLM 540B 结果无法由第三方完全复现，而 v2 恰好是新增 PaLM 结果的版本（L784–785）。

Appendix C 的标题为“Appendix: Full Prompts”，Reproducibility Statement 也称其为所有任务的 exact input prompts（L779–780），各表题写“full chain of thought prompt”；但按抽取文本可数，Table 20 数学 8 例（注明用于所有数学应用题数据集）、Table 21 last letter 4 例、Table 22 reverse list 8 例、Table 23 coin flip 8 例、Table 24 CommonsenseQA 7 例、Table 25 StrategyQA 6 例、Table 26 Date Understanding 6 例、Table 27 Sports Understanding 8 例（Tables 20–27，L1668–1982）。算术 Table 20 的 8 与 §3.1 一致；符号任务的示例数原文未另定基准（Table 21 为 4）；常识 Table 24/25/26/27 的 7/6/6/8 与 §5.1 的 CommonsenseQA/StrategyQA 各 8、两个 BIG-bench 任务各前 10 不一致，其中 Table 27 的 8 直接与 BIG-bench 的 10 冲突，Table 26 的 6 也与 10 冲突。因而只能确认论文自我标注为“Full Prompts”，不能确认表内就是完整实际 prompt；差异可能来自附录只展示子集、抽取漏项，或正文协议/表题计数口径不一致，现有材料无法判定。

Appendix D 给出同一组 8 道数学题的替代标注者版本：Table 28（Annotator B）与 Table 29（Annotator C）；B 偏数字先行、简洁，C 偏解释性与第一人称，少数题步骤切分不同，但数学结果一致（L1983–2082）。这些材料提高了透明度，但也暴露若干问题：Table 22 的 reverse list 第 6 例答案行误为 `The answer is 29.`（L1771）；Table 23 有 `Q: Q:` 重复（L1786）；Table 24 fox 例推理选 natural habitat 却答 `(b)`（L1848–1853）；Table 27 出现 `Jamel`/`Jamal` 拼写不一致（L1967–1969）。Table 24 表注还明确“选项间换行在表中省略”（L1833–1835），说明表内文本并非可直接原样复用的 prompt。部分问题可能是版式抽取造成，需核对原 PDF 才能定论。

§6 的作者自述局限有四点：其一，CoT 模拟人类推理过程，不等于证明神经网络真的在“推理”；其二，对 CoT prompting 与足够大规模模型的依赖既是方法关键，也是主要限制；其三，少样本下人工补链成本很低，但若用于 finetuning，标注成本可能高到不可行，未来或可用合成数据或零样本泛化缓解；其四，CoT 只在大模型规模出现，实际部署成本高，需研究如何在较小模型上诱导推理（L705–717）。当前材料还留下若干无法确认的缺口：Figure 5 的逐点精确数值、Figure 4 中 A/B/C 的逐项精确数值或表格、Table 12 中 `±` 的统计量定义与是否基于 5 个种子、PaLM 的输出样本、Appendix C 表内示例数与正文协议差异的解释，以及原始 PDF 的物理页序，均未完整给出。

## 3. 关键概念与术语表

| 术语 | 解释 |
|---|---|
| **Chain of thought (CoT)** | 一系列短句组成的连贯推理链，模仿人逐步得到答案的思考过程；位于最终答案之前，而非事后解释。 |
| **Chain of thought prompting** | 在 few-shot exemplars 中加入 CoT 的提示方法；模型在答案前生成类似中间步骤。 |
| **Standard prompting** | 输入—输出示例的常规 few-shot prompting，模型直接给出答案。 |
| **Few-shot exemplars** | 提示中提供的少量输入—输出示例；本文算术主实验使用同一组 8 个手工示例。 |
| **System-1 / System-2 tasks** | 借用 Stanovich & West (2000)：system-1 快速直觉；system-2 缓慢、审慎、多步，包括逻辑、数学、常识推理。 |
| **Flat scaling curve** | 单纯增大模型规模不带来实质性性能提升的扩展曲线；论文称许多 system-2 任务属于此类。 |
| **Emergent property of scale** | CoT 推理能力只在模型规模足够大时出现；作者在 §8 将其视为模型规模的涌现属性。 |
| **Greedy decoding** | 每步取最高概率 token 的解码方式；本文主结果使用贪婪解码。 |
| **Self-consistency** | Wang et al. (2022) 的后续方法：对多次采样取多数最终答案；本文提到其可大幅提升 CoT。 |
| **External calculator** | Table 1 表注所标计算器条件；Appendix A.4 用 Python `eval` 执行生成 CoT 中的方程。并非所有 CoT 数值默认使用计算器。 |
| **Equation only** | 消融变体：只让模型输出解题方程再给答案，用于检验“方程本身”是否足够。 |
| **Variable compute only** | 消融变体：输出与方程字符数等量的省略号，用于隔离“额外中间 token/计算量”的作用。 |
| **Thought after answer** | 消融变体：把 CoT 放在答案之后，用于检验顺序推理是否超出“激活知识”。 |
| **In-domain / OOD** | 符号任务中，测试步数与 few-shot exemplars 相同为 in-domain；步数更多为 out-of-domain。 |
| **Solve rate / accuracy** | 图中的 solve rate（%）与表中的 GSM8K acc.（%），均指题目答对比例。 |
| **Unsupervised model** | Table 12 的原始行标，用于 GenBERT、MTMSN 等基线；不写作“弱监督”。 |
| **Supervised baseline model** | Table 12 的原始行标，包含 relevance classifier、GPT-2 k-fold、LCA operation classifier、GPT-3 175B + calculator finetune 500/1,000 等。 |
| **Calculator error only** | 错误链分析类别：推理完全正确、仅算术算错；原文给 8%，按 50 条折算为 4 条。 |
| **Symbol mapping error** | 错误链分析类别：除数字符号外推理正确；原文给 16%，按 50 条折算为 8 条。 |
| **One step missing** | 错误链分析类别：只缺一个推理步骤；原文给 22%，按 50 条折算为 11 条。 |
| **Semantic understanding error** | 错误链分析类别：需大幅修改，根子在语义/题意理解错误；27/50（54%），其中 8/27 另有不连贯 CoT。 |
| **Incoherent CoT** | 句间推理断裂或违背基本世界知识；与语义错误部分重叠。 |
| **Correct by chance** | 最终答案对但推理错；A.1 的 50 条正确样本中有 1 条。 |
| **Hop** | 一次 `+,-,*,/` 运算；`2+3` 为 1-hop，`2+3−1` 为 2-hop。 |
| **MWP** | Math Word Problem，数学应用题；Appendix D 的“Alternate Annotators for MWP”。 |
| **Prompt engineering** | 针对任务改写/打磨示例措辞与格式；本文自述仅对 reverse list 使用（Table 22 表注，L1736–1738）。 |
| **Annotator A/B/C** | 同一 8 道 MWP 的三位 CoT 撰写者（Table 20 / 28 / 29）；B、C 为共同作者且熟悉研究目标（Table 28 表注）。 |
| **Scratchpad** | Nye et al. 让模型在数学表达式或 Python 程序上执行中间计算的设置；本文将其推广为自然语言 CoT。 |
| **NLE** | Natural Language Explanations，自然语言解释；常用于可解释性，可能出现在预测同时或之后。 |
| **Verifier** | Cobbe et al. 在生成推理步骤后另设的检查器；Table 1 中此前 SOTA 使用，且带 external calculator。 |

## 4. 关键引用与原文核验

以下引文均据抽取文本逐字核对；`L…` 是抽取文本行号，不是 PDF 页码。每条同时记录其语境、条件与核验，避免把有条件结果读成无条件结论。

> “Experiments show that inducing a chain of thought via prompting can enable sufficiently large language models to better perform reasoning tasks that otherwise have flat scaling curves.”
>
> — Abstract，L11–14。**原文核验记录**：这是全文核心主张的概括，明确限定“sufficiently large language models”和“tasks that otherwise have flat scaling curves”两个条件，本身不报告具体数值。

> “Notably, chain of thought prompting does better than standard prompting only at the scale of ∼100B parameters; models of smaller scale produced fluent but illogical chains of thought, leading to lower performance than standard prompting.”
>
> — §3.2 Results，L266–270。**原文核验记录**：上下文是 Figure 3 中较难的两个算术数据集 MultiArith 与 GSM8K，指标为 solve rate（%），模型族为 LaMDA 与 PaLM，比较的是 standard prompting 与 CoT prompting。因此“约 100B 以上才优于 standard”应绑定这两个数据集、指标与所测模型族，不能无条件推广到所有任务；符号任务的对应表述另见 §4.3，L548–550。

> “With chain of thought prompting, PaLM 540B achieved strong performance relative to baselines, outperforming prior SOTA on StrategyQA (75.6% vs 69.4%) and outperforming an unaided sports enthusiast on sports understanding (95.4% vs 84%).”
>
> — §5.2 Results，L672–675。**原文核验记录**：条件为 PaLM 540B + CoT，任务为 StrategyQA 与 Sports Understanding，指标为 solve rate（%）；两个对比分别是 StrategyQA 的此前 SOTA 与 Sports Understanding 的 unaided sports enthusiast。Figure 6 展示四条常识任务的 scaling 曲线（L659–661），正文未给逐点数值。

> “We have explored chain of thought prompting as a simple mechanism for eliciting multi-step reasoning behavior in large language models.”
>
> — §6 Discussion，L679–681。**原文核验记录**：原文只写“simple mechanism”；§8 L768 的对应句是“a simple and broadly applicable method”。两处措辞不同，本笔记不将二者合并成一条跨句引语，也不使用非逐字的合并说法。

> “We have explored chain of thought prompting as a simple and broadly applicable method for enhancing reasoning in language models.”
>
> — §8 Conclusions，L768。**原文核验记录**：这是“simple and broadly applicable”在原文中的直接出处，可与 §6 的“simple mechanism”互相参照，但不应改写为原文没有的固定搭配。

> “We emphasize that in all experiments, chain of thought reasoning is elicited simply by prompting an off-the-shelf language model (i.e., no language models were finetuned).”
>
> — §6 Discussion，L691–693。**原文核验记录**：强调方法不需要微调，是全文“仅靠 prompting 现成模型”定位的直接依据；该句只排除 finetuning，并不排除 prompt engineering 或 external calculator 等其他条件。

> “This result implies that chain of thought also reduces problem complexity by decomposing a complex problem into easier-to-solve sub-problems, thus increasing the accuracy of semantic understanding in each sub-problem.”
>
> — Appendix A.4，L1417–1419。**原文核验记录**：在外部计算器与 hop 分析之后，作者对 CoT 机制的推断；这是解释性推断，不是直接测量语义理解的因果实验。前文 hop 准确率衡量的是方程算术（L1405–1410），其统计分母也未交代。

> “This comparison suggests that, compared with finetuning, prompting can exhibit better generalizability to harder problems while being far more sample-efficient.”
>
> — Appendix A.5，L1456–1458。**原文核验记录**：条件为 LaMDA 137B、GSM8K、prompting 与 finetuning 均用 external calculator；Table 10 中 prompting 为 19.5%，finetune ≤2 hops/≤3 hops/全训练集分别为 14.0%/20.5%/31.0%（L1429–1440）。全量 finetune 的 31.0% 高于 prompting 的 19.5%，故该引文只能读成“相对更难问题的泛化与样本效率”的比较，不能读成“prompting 在所有设置上超过 finetune”。

> “We found that prompt engineering improved performance on this task specifically (we did not do prompt engineering on any other tasks).”
>
> — Table 22 表注，L1736–1738。**原文核验记录**：说明各任务提示打磨强度不均，是理解任务间比较混杂因素的关键披露；该任务指 reverse list，不能与数学任务“未做 prompt engineering”的陈述混为同一任务上的矛盾，也不能反推为“所有任务都未做提示工程”。

## 5. 批判性分析

**（一）论证的强处。** 论文的问题定义清楚，实验设计把“标准提示 vs CoT”作为核心对照，并在同一模型、同一数据集上比较，避免仅凭跨模型差异下结论。三类任务（算术、符号、常识）覆盖了不同推理形态，Table 3 的三个消融分别针对“输出方程”“增加计算量”“事后激活知识”三种替代解释；Appendix A.4 又用外部计算器与 hop 分析进一步拆解收益来源；§3.4 和 Appendix A.3 用多标注者、多风格、随机示例集、不同示例数量和 GPT-3 davinci 检验稳健性。Appendix C/D 公开 prompt 与替代标注者版本，Table 10 用同模型 finetuning 做较干净的对照，这些都是论文的明显优点。

**（二）规模结论受模型族与数据混杂。** 论文反复强调在较难任务上 CoT 要到约 100B 参数以上才优于 standard prompting，但没有从理论上界定“sufficiently large”的边界，主要只观察 LaMDA 与 PaLM 两族若干规模点。PaLM 64B 与 LaMDA 137B 的对比并非同族、同数据、同训练配比下的受控实验；作者自己也把 PaLM 64B 的优势部分归因于训练数据质量（§4.3，L554–558）。因此“规模导致 CoT 涌现”在本材料中更多是相关性证据，而非严格因果识别。

**（三）SOTA 数字的条件性与内部不一致。** 58.1% 是 PaLM 540B + CoT + 外部计算器的 GSM8K 准确率；同模型无计算器为 56.5%（Table 3/12），两者差 1.6 个百分点。摘要和 Table 1 的“新 SOTA”表述容易被读成无条件结果，实际应保留计算器条件。58.1% 又低于 60% 的儿童基线，论文的贡献应准确表述为“在模型/方法维度上超过此前 GPT-3 175B + verifier 的 55%”，而不是“超过人类儿童”。此外，§3.1 的 535B 与其他位置的 540B 不一致，Table 12 中 PaLM 在 ASDiv 上标准提示 73.9% 高于 CoT 68.6%，加计算器也仅 72.6%；这些反例未在正文充分讨论。关于方差：§3.1 说明 LaMDA 为 5 个随机种子平均（每个种子示例顺序不同，L220–222），但正文主表 Table 3 未给方差或置信区间；Appendix Table 12 对 LaMDA 的各算术任务给出 `±`（L1516–1521），表注却未说明该 `±` 是标准差、标准误还是其他统计量，也未说明是否基于这 5 个种子；PaLM 仅单种子。全文也少见显著性检验。因此不宜说“LaMDA 完全没有方差信息”，也不宜把 `±` 当成已明确界定的置信区间。

**（四）“未做 prompt engineering”的主张较弱。** 作者称同一组 8 个示例“did not undergo prompt engineering”（§3.1，L205–207），Table 22 表注则披露只对 reverse list 做了 prompt engineering（L1736–1738）。两者是不同任务，不能据此说“同一任务上自相矛盾”；问题在于不同任务的提示打磨强度不可比，而作者并未主张“提示设计不影响结果”。此外，8 个示例已填满输入长度（§3.4，L412–413；A.3 称受 1,024 token 限制），随机示例实验又限制为 ≤60 tokens、≤2 步（footnote 5），外推性有限。示例数量须按任务协议分别核验：A.3 的 8 只能与 §3.1 的算术示例（Table 20 亦为 8）对照；符号任务的 Table 21 为 4，原文未给该任务示例数，不能拿算术 8 去判它。常识部分，§5.1 规定 CommonsenseQA/StrategyQA 各 8、两个 BIG-bench 任务各取评估集前 10，但 Appendix C 的 Table 24/25/26/27 分别只有 7/6/6/8；Table 27 的 8 与 BIG-bench 的 10 冲突，Table 26 的 6 也与 10 冲突。论文却称 Appendix C 为“Full Prompts”、表题为“full chain of thought prompt”，故现有材料无法判定是展示子集、抽取漏项还是协议/计数表述有误，不能无条件接受“完整 prompt”或固定 8 例的说法。Table 28/29 的替代标注者是熟悉研究目标的共同作者，不是独立 crowdworker。更准确的说法应是“没有针对各数据集单独系统调参，且任务间提示工程强度不一致”，而不是“提示设计不影响结果”。

**（五）人工正确性分析规模小、判准偏宽。** A.1 只覆盖 LaMDA 137B 在 GSM8K 上的 50 条正确样本，A.2 只覆盖同一模型同一数据集的 50 条错误样本；没有标注者间一致性、盲评或统计检验，“几乎正确/重大错误”的划分依赖“最小修改”的主观判断。Table 6 的 Grandma 题把“被拿走多少”写成“26 pieces were left”，而答案 26 正确（L1081–1089）。原文未说明该例是否属于 Table 7 所称 45/50 “equivalent” 集合；若属于，则 45/50“与人类等价”的口径可能偏宽。这是由两表对照得到的推断，不是原文明确陈述。错误分类也存在重叠：8% calculator-only 与“另有 34% 含计算错误”相加约 42%，但 34% 同时被归入 symbol/one-step/semantic 类。把四类百分比理解为互斥原因是不准确的。

**（六）机制证据仍是间接的。** Equation only、Variable compute only、Thought after answer 三个消融很有启发性，但各自只对应一种特定提示格式，不能完全排除“CoT 改变了输出长度分布、答案格式或知识检索方式”等替代解释。覆盖范围也要区分：主表 Table 3 的消融只报 GSM8K（LaMDA 137B 与 PaLM 540B）；附录 Table 12 的 LaMDA 消融覆盖六个算术数据集，但仍未覆盖符号与常识，PaLM 也没有对应的完整消融行。因此不能说“所有消融都只在 GSM8K 上做”，也不能说“消融覆盖了三类任务”。A.4 用“加计算器后复杂任务仍有差距”推断“CoT 降低语义难度”，但 hop 准确率衡量的是方程算术，不是语义理解，其统计分母也未交代。作者关于“自然语言表达中间步骤具有实质效用”的结论合理，但机制证据仍是间接的。

**（七）解释性与推理忠实性有被高估的风险。** 作者把 CoT 称为“interpretable window”，同时承认完整刻画模型计算仍是开放问题（§2，L122–125）。A.1 中 1/50 通过错误推理碰巧答对；Appendix B 还出现“步骤对但最终拼接错”（Table 14）、“推理说 people 却答 `(e) hotels`”（Table 16）、“把‘不翻’误读为‘翻’”（Table 15）等案例。这说明自然语言链并不必然忠实反映模型内部计算，也可能是事后合理化。把 CoT 当作调试或审计工具时，需要外部验证，而不能仅凭链“看起来合理”。

**（八）外部效度与指标单一。** 算术部分集中在小学应用题基准，符号部分是合成 toy tasks；OOD 仅指“比 exemplars 更多步”，并非真实分布迁移。作者承认 in-domain 任务已提供完整解题结构，模型只是在测试样例的新符号上重复步骤（§4.3，L545–548），这削弱了“模型自主发现推理策略”的解释力。常识评测中，两个 BIG-bench 任务用评估集前 10 个样例作 exemplars，可能改变评测分布；Sports 的人类基线说明不足。全文主要报告 solve rate / accuracy，未系统报告推理链质量、校准度、计算成本或延迟。CoT 显著增加输出 token 数，Variable compute only 只说明“单纯多算”不够，并未给出成本—收益比；对实际部署而言，这是重要但缺失的维度。

**（九）可复现性与附录材料不完整。** LaMDA/PaLM 不公开，最受关注的 PaLM 540B 结果无法由第三方完全复现；v2 才新增 PaLM 结果。Appendix D 只展示 B/C 的 prompt 改写，正文未给 B/C 的逐项精确评测数值或对应表格（Figure 4 仅有图形）。Appendix C 虽自称“Full Prompts”、Reproducibility Statement 也称其为 exact input prompts，但 Table 24/25/26/27 的示例数与 §5.1 协议冲突，附录展示的完整性无法确认。Table 22 的 `The answer is 29.`、Table 24 的 `(b)`/`(c)` 不一致、Table 23 的 `Q: Q:`、Table 27 的 `Jamel/Jamal` 等问题，虽可能部分是版式抽取造成，却提示 prompt 文本本身需要逐项核对。作者自述的部署成本、标注成本与“是否真的在推理”的开放问题，也应与“单模型多任务、无需微调”的方法优势并列看待——低成本主要在训练侧，而非推理侧。此外，Table 12 的 `±` 定义、Figure 5 的逐点数值、A/B/C 的逐项精确结果和 PaLM 输出样本，都是当前公开材料中仍不完整的复现信息。

## 6. 个人思考与应用

这篇论文最重要的概念贡献，是把“推理”从模型内部的不可见计算，暂时外化为一段可读的自然语言程序（natural language program）。它提醒我们：提示不只是给模型“更多示例”，也可以示范“如何分解问题”。从 system-1/system-2 框架看，CoT 试图把快速直觉式回答改造成缓慢、分步的审慎过程；从 NLE 与 scratchpad 的传统看，它把“解释”从事后说明变成事前的中间计算。但论文同样提醒，链的可读性不等于因果忠实性；一段看起来合理的推理，可能只是模型为答案补写的合理化叙事。

在应用上，可以把论文的结论转化为几条可操作原则。第一，对于多步任务，应把 CoT 当作“规模足够大时才有效的提示技术”，而不是中小模型的通用推理补丁；在小模型上，更现实的方向是用 rationale 数据做微调、蒸馏或分解任务，而不是期待仅靠扩大模型规模便自动涌现。第二，提示示例应同时示范“分解方式”和“答案格式”，但必须逐项检查示例中的事实、标签与格式；Table 22/24/27 的问题说明，错误示例会被模型当作示范。第三，涉及算术或多跳计算时，应把自然语言推理与外部工具分开：让模型负责分解与语义理解，让计算器负责精确运算；Table 12 显示计算器能显著修复部分错误，但并非每个模型—任务组合都提升，也不能替代语义分解。第四，不应仅凭一条 CoT 判断答案可信；应结合多采样/自洽性、答案验证器、程序执行或人工复核，并报告方差与成本。第五，评估 CoT 时应在同一模型上比较 standard 与 CoT，明确是否使用外部计算器、示例数量、解码方式与种子数；否则 58.1% 与 56.5% 这类差异很容易被误读。

行动要点可以概括为：（1）先确认任务是否需要多步推理，以及模型规模是否足以支持 CoT；（2）为任务编写少量但高质量的 exemplars，明确分解粒度与答案格式；（3）把算术、检索、日期计算等交给工具，把语言模型用于问题分解与语义判断；（4）对 CoT 输出做外部验证，必要时用多采样聚合；（5）在小模型上优先考虑微调 rationale 或任务分解，而非直接套用 CoT；（6）在实验记录中保留模型、数据集、指标、计算器条件、种子数与提示版本，避免把有条件的结果写成无条件结论。

仍值得追问的问题包括：CoT 的收益究竟来自“分解”“额外计算”还是“改变了模型的搜索空间”？为什么约 100B 是门槛，是否存在可预测的规模规律？如何测量推理链的忠实性，而不仅是最终答案的正确性？在真实部署中，CoT 的 token 成本、延迟与错误率如何权衡？这些问题在论文中已被提出或被数据暗示，但尚未解决。

## 7. 延伸阅读

- **核心基准与微调对照**：Cobbe et al. (2021) *Training Verifiers to Solve Math Word Problems*（GSM8K、finetuning + verifier）；本文 Table 1、Table 10、Table 12 的直接对照对象。
- **少样本提示传统**：Brown et al. (2020) *Language Models are Few-Shot Learners*；标准提示与 few-shot exemplars 的来源背景。
- **中间计算与 scratchpad**：Nye et al. (2021) *Show Your Work: Scratchpads for Intermediate Computation with Language Models*；本文把数学表达式/Python 程序上的中间计算推广到自然语言。
- **自洽性与后续采样方法**：Wang et al. (2022) *Self-Consistency Improves Chain of Thought Reasoning in Language Models*；本文 §3.1 明确提到多次采样取多数可显著提升 CoT。
- **自然语言解释与提示敏感性**：Narang et al. (2020) 关于自然语言解释的讨论；Reynolds & McDonell (2021)、Zhao et al. (2021)、Le Scao & Rush (2021) 关于 few-shot 提示对示例、措辞与校准的敏感性。
- **认知科学背景**：Stanovich & West (2000) 的 system-1/system-2 区分；本文用它描述快速直觉任务与缓慢多步任务。
- **任务与数据集**：CommonsenseQA（Talmor et al., 2019）、StrategyQA（Geva et al., 2021）、BIG-bench（Date Understanding、Sports Understanding）、MultiArith、ASDiv、AddSub、SingleEq、SingleOp。
- **作者相关脉络**：Jason Wei、Xuezhi Wang、Denny Zhou 等在 prompting、rationale 与 self-consistency 方向的工作；Quoc Le、Ed Chi 等在语言模型与推理方向的研究。可优先沿“CoT → self-consistency → verifier/process supervision”的线索继续阅读，并对照本文的 faithful reasoning 与规模门槛问题。

---
*笔记整理于 2026-12-18*

---

## 本次运行记录

- **输入**　24 页 PDF。使用 DSH 原生 `paper` 工作流读取本地 UTF-8 文本。PDFium 逐页提取 24 页非空文本，插入分页标记。移除 223 个断词控制字符。精读读取记录覆盖 2,082/2,082 行，与输入逐行相符。
- **模型与宿主**　DeepRead `0.9.0`，DSH headless `0.2.2-rc.5`，Windows 11 Pro x64。配置与响应均为 `deepseek-flash`，官方列表显示 `DeepSeek-V4.1-Flash`，响应没有可核实的快照号。
- **质检**　4 块全部读完，分块重试 0 次。质检 3 轮，发起修订 2 次。引文核验为 `mismatch`（`quote_not_in_range`），分块核验证据 4/4。精读、续读和转写缓存均已关闭。此前 1 次在获取与分块时被遥测拦截中断，未取得成稿。

| 阶段 | 用时（秒） |
| --- | ---: |
| 取得材料 / 提取与整理 | 4.787 / 0.211 |
| 插件内获取与分块 / 分块精读 | 32.605 / 174.951 |
| 合稿 / 质检与修订 | 110.923 / 1093.881 |
| **插件全程** | **1414.169** |
| DSH 全程，含插件 | 1432.205 |
| **预处理与 DSH 合计** | **1437.202** |

北京时间，原始材料获取与提取从 12:46:29.670 至 12:46:34.666，另计输入整理 0.00064 秒。DSH 从 12:57:12.778 至 13:21:04.983。计时排除阶段间等待和此前中断的尝试。[运行设置与限制](README.md)

<details>
<summary>输入与原始输出的 SHA-256</summary>

- 输入文本 `8a403792cf2632bd189e8073523bfa302b3f6a9efd1cf91620313da6da3d5b49`
- 排版前的工具返回值 `note`（含质量提示） `d151ba8ae7de8fff0c89cddf923bebc6bb71932422a16a225fb53b8ad1dd990f`

</details>
