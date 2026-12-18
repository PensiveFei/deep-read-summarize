---
title: "《Emotional Intelligence of Large Language Models》深度精读笔记"
aliases: ["Emotional Intelligence of Large Language Models"]
author: "Xuena Wang, Xueting Li, Zi Yin, Yue Wu, Liu Jia"
year: "2023"
type: "paper"
url: "https://arxiv.org/abs/2307.09042v2"
tags: ["精读", "学术论文"]
created: 2026-12-18
status: 待核验
---

# Emotional Intelligence of Large Language Models

Xuena Wang, Xueting Li, Zi Yin, Yue Wu, Liu Jia（2023） · [arXiv:2307.09042v2](https://arxiv.org/abs/2307.09042v2) · [示例与运行方法](README.md)

**2026-12-18** · DeepRead 0.9.0 · DSH headless 0.2.2-rc.5 · `deepseek-flash` · 精读 806.071 秒 · [分项耗时](#本次运行记录)

> [!WARNING]
> **自动质检未通过。** 原文[表 1](https://arxiv.org/pdf/2307.09042v2#page=10)把 GPT-4 的参数量列为 `Unknown`，第 2.3 节写成 175B 有误。Babbage 的 EQ 为 100，text-davinci-002 为 91，两者都不高于 100。表征模式的相关性也不能直接证明内部机制相同。

[题目与样本](https://arxiv.org/pdf/2307.09042v2#page=5) · [EQ 排名](https://arxiv.org/pdf/2307.09042v2#page=11) · [模式相似性](https://arxiv.org/pdf/2307.09042v2#page=13) · [直接回答](https://arxiv.org/pdf/2307.09042v2#page=19) · [提示条件](https://arxiv.org/pdf/2307.09042v2#page=23) · [另读思维链笔记](chain-of-thought.md)

<details>
<summary>查看原文抽查与引文核验结果</summary>

- 第 6 页样本为 541 人。第 10 页表 1 中 GPT-4 的 EQ 为 117，超过 89% 的被试，模式相关系数为 0.28。Koala 的 EQ 为 83，模式相关系数为 0.43。得分与模式相似性的排序不同。该相关性不足以证明内部机制相同。
- **引文另查**。7 条独立英文块引文中，6 条合并空白后可在输入找到，分别位于第 22–25、469、265–267、313–316、723、741 行。余下 1 条从第 124 行开始，两处排印撇号被写成普通撇号。这不涵盖正文的所有短引文，也不改变程序结论。
- 插件对第一轮修订给出的理由是格式不完整或篇幅退化，因而保留前稿。文件头的来源链接已从作者项目主页改为本次读取的 arXiv v2 版本。

</details>

<details>
<summary>查看插件返回的质量提示</summary>

> **质量提示：本笔记未通过检查，请对照原文复核。**
>
> 需要复核：
> - 原文核验未通过或缺失：sourceChecked
> - 原文核验未通过或缺失：coverage
> - 原文核验未通过或缺失：terminologyConsistent
> - 条件错配（本块 Table 1，行197–199）：笔记 §2.3“主要比较”称“同属 175B 且有 SFT + RLHF 的 text-davinci-003、GPT-3.5-turbo、GPT-4 分别为 114、103、117（Table 1，行 197–199）”。回查三行：text-davinci-003 与 GPT-3.5-turbo 确为 175B、√√，但行199 的 GPT-4 Size 栏为 “Unknown”（SFT/RLHF 为 √√；EQ 117、…
> - “首个”表述与本块摘要不一致（行26–29）：本块摘要原文为 “In summary, our study presents one of the first psychometric evaluations of the human-like characteristics of LLMs, which may shed light on the future development of LLMs aiming for both high intellectual and…
> - 另有 31 项，请查看本次精读结果中的完整问题列表。

> 来源状态：完整（与本次提供的本地纯文本一致；不代表内容事实正确）。

</details>

---

> 本文用自编的 40 题情境式情绪理解测验 SECEU 和 541 名中国大学生常模测量主流 LLM，发现 GPT-4 在表现层已达 EQ 117（超过 89% 的人类被试），但“高分”与“类人机制”并不同步：部分模型以与人类质性不同的反应模式取得高 EQ，Koala 则相反——EQ 最低而模式相似性最高；因此作者主张把 EQ 分数与表征相似性分开评估。

## 1. 概述

本文作者为 Xuena Wang、Xueting Li、Zi Yin、Yue Wu、Liu Jia（通讯邮箱 liujiathu@tsinghua.edu.cn），单位包括清华大学心理系与清华脑与智能实验室、中国人民大学心理系；关键词为 Emotional Intelligence、Emotional Understanding、LLM、human-likeness（行 2–7、33），项目网站为 https://emotional-intelligence.github.io/（行 29–32）。论文的核心问题是：当 LLM 被用于需要情绪理解的社会互动时，它是否具备与人类可比的“情绪智力”（EI）；更进一步，高分是否来自类人的加工机制。作者将其拆为两个层次：**弱等价（weak equivalence）**是 EQ 分数是否可比，**强等价（strong equivalence）**是表征与机制是否相似（行 243–250）。

为此，作者开发了 40 题的情境式情绪理解测验 **SECEU**（Situational Evaluation of Complex Emotional Understanding，行 87–89），以 541 名中国大学生为常模，评测 18 个主流 LLM（行 155–160、Table 1），并用逐项目相关分析比较模型与人类的反应模式（行 251–267）。总体结论有三点：第一，SECEU 的内部一致性很高（Cronbach's α = 0.94，行 134），并有 3 名专家的初步效度证据（行 139–143）；第二，多数能完成测验的 LLM 达到人类平均上下，**GPT-4 的 EQ 为 117，超过 89% 的人类被试**（Table 1；行 182）；第三，**“像人”与“测得准”分离**——Koala 的 EQ 仅 83，却有最高的模式相似性 r = 0.43（超过 93% 人类）；GPT-4 的 EQ 最高，模式 r = 0.28（67%）却不显著；Babbage、text-davinci-002、Alpaca、Vicuna 等模式 r 接近零或为负，作者据此认为它们采用了与人类“质性不同”的机制（行 22–25、276–296；Table 1）。

**证据边界须先说明**：本笔记整合自任务提供的四块精读结果，原始来源完整性未确认，未独立取得或核验原始论文全文与 PDF。四块定位文本为项目网站抽取文本 `input.txt`（共 853 行），其中的 `[PDF p. N]` 是抽取文本自带的页标，无法据此确认 PDF 物理页序；由于没有可确认页序的 PDF 直链，本笔记不生成页码链接。下文“行 N”一律指 `input.txt` 的提取文本行号，仅供溯源，不等同于页码；部分公式在抽取文本中出现乱码或断行，凡重建均另行标注，需回查原版 PDF。补充材料中的 Figure S1 只有图题、没有图形与数值；提示词全文、人类原始数据与 LLM 原始输出也未在提取文本中完整呈现（行 699–703、852–853）。

## 2. 结构拆解

以下按主题重组四块内容。位置标注尽量给出表号、图号、章节与行号；引用的 `[PDF p. N]` 均为抽取文本内嵌页标，不代表已经核验的物理页码。

### 2.1 研究背景、理论框架与问题设定

- **研究缺口**：既有 LLM 评测集中于语言生成、知识运用与复杂推理，LLM 与人类情绪、价值观的对齐（alignment）尚未被系统评测（行 10–13）。作者强调 LLM 没有内部情绪体验，因此其“共情”只能通过准确理解社会情境实现，而 EI 的核心子成分 **Emotion Understanding（EU）** 是最合适的切入点（行 82–86）。
- **理论框架**：论文用“贝壳项链”故事区分两种能力：**Systemizing Mechanism** 对应制造与逻辑能力（Baron-Cohen, 2020）；**Emotional Intelligence（EI）** 指思考自己与他人的想法与感受、应对社交世界的能力（行 37–47）。EU 是 EI 的基本成分，也是 MSCEIT 的分量表（行 78–82）。
- **为何不用 ToM**：作者认为 ToM 概念异质，既含误信念任务（Baron-Cohen et al., 1985），也含语用推理（Sperber & Wilson, 2002），未必满足心理测量的信度与效度要求（行 67–73）；对一般人类被试而言 ToM 过于简单，更适合作为自闭谱系障碍等诊断工具，且 MSCEIT 本身不含 ToM 任务（行 73–77）。
- **研究问题**：一是 LLM 的 EI 以人类为参照处于什么水平（弱等价）；二是 LLM 是否以类人机制表征情境中的复杂情绪（强等价）。作者明确指出，仅比较 EQ 分数只提示弱等价，因为模型可能以质性不同的机制取得高分（行 243–250）。

### 2.2 SECEU 的开发、计分、信效度与常模

- **测验内容**：SECEU 含 40 题，有中英文版本（行 101–102）。每题给出学校、家庭或社交情境的“曲折”场景，以诱发正负混合情绪；角色数量不定，情绪可为 self-directed、other-directed 或两者兼有（行 102–108）。每题列出 4 个最可能的情绪，如数学竞赛场景中以为发挥不佳、结果进入前 10 名，情绪选项为 surprised、joyful、puzzled、proud，被试按各项强度分配分数且总和为 10；原例 3,3,1,3 即 30% 惊讶、30% 喜悦、10% 困惑、30% 自豪（行 108–112）。Figure 1 为题目示例与人群标准分（行 116–117，文内 [PDF p. 6]）。
- **人类样本**：N = 541，其中女 339、男 202；平均年龄 22.33 岁（SD 2.49），范围 17–30 岁；均为中国在校本科生与研究生，事先知情同意、完成全程后获报酬、不收集可识别信息，经清华大学 Institutional Review Board 批准（行 121–122、394–411，文内 [PDF p. 18]）。3 名专家中，Expert 1 为有 20 年以上情绪相关经验的人力资源从业者，Expert 2 为有测验编制专长的心理测量学学者，Expert 3 为情绪研究方向的心理学副教授（行 404–411）。
- **计分与常模**：采用共识计分（consensus scoring；Legree et al., 2005；Palmer et al., 2005），以每题每种情绪的群体平均分作为标准分；个体 EU 能力为个体作答与群体标准分之间的欧氏距离，**距离越小 EU 越好**（行 118–127）。人类个体差异显著：M = 2.79，SD = 0.822，范围 1.40–6.29（行 127–129，文内 [PDF p. 6]）。原始分再转换为均值 100、标准差 15 的正态化 EQ 分数：EQ 100 为人群平均，115 约超过 84%，130 约超过 97.7%（行 145–151）。
- **信度**：40 题内部一致性 Cronbach's α = 0.94（行 134）；逐题距离的均值为 2.19–3.32、SD 为 1.13–1.82，作者据此认为无天花板或地板效应（行 135–137）；性别差异不显著（男 2.85 vs 女 2.76，t(539) = 1.34，p = 0.18）（行 137–138）。
- **效度与分档**：3 名高 EI 专家施测，每位至少超过 73% 的人群，3 位专家平均成绩超过 99% 的人群（行 139–143）。模型 EQ 被分为 expert（>115）、normal（85–115）与 poor（<85）三档（行 172–174）。人类施测通过 JATOS + jsPsych 插件、以 React 编写；每题无对错答案，鼓励被试按自身理解作答（行 412–423，文内 [PDF p. 18–19]）。

### 2.3 LLM 施测流程与“最佳表现”结果（Table 1）

- **模型与语言**：受测模型 18 个，包括 OpenAI GPT 系列（GPT-4、GPT-3.5-turbo、Curie、Babbage、DaVinci、text-davinci-001/002/003）、Claude、LLaMA 系（Alpaca、Koala、LLaMA、Vicuna）、Fastchat、Pythia 系（Dolly、Oasst）、GLM 系（ChatGLM）和 RNN 系（RWKV）（行 155–160、425–427）。LLM 统一使用**英文版 SECEU**，理由是多数模型主要在英文数据上训练，且便于与人类比较（行 428–431）。
- **施测细节**：直接问答格式，题干与选项由模型打分且总和为 10（行 432–436）；作者使用一组直接提示的改写（paraphrases）以取得最佳表现，Dolly 的表述还做了细微调整（行 437–439）；解码参数为 `temperature=0.1`、`top_p=1`、`max_tokens=512`（行 440–442）。
- **异常作答与失败判定**：若模型某题未给出有意义回应，该题记为零向量 (0,0,0,0)；多数题无法作答者在 Table S1 标为 FAILED（行 448–452）。文中报告的失败题数为：LLaMA 40、Fastchat 31、RWKV-v4 31、DaVinci 40、Curie 40、Babbage 40、text-davinci-001 26、text-davinci-002 28（行 450–452）；但“多数题失败即 FAILED”的具体阈值未明确。四项分数之和不为 10 时，空向量原样保留（Alpaca 1 题、ChatGLM 1 题）；含负值向量先加最小值的绝对值（示例 (−4,−2,−2,2) 调整为 (0,2,2,6)），其余按比例分配 10 分（行 452–462）。
- **SECEU score 与 EQ 换算**：标准分为人类在各题各情绪上的平均分，构成 40×4 矩阵（行 464–466）；SECEU score 为每题 LLM 四维作答向量与人类标准分向量欧氏距离的平均值，**分数越低越接近人类标准**（行 466–469）。重建公式为

  SECEU score = (1/40) · Σᵢ₌₁⁴⁰ √[ Σₖ₌₁⁴ (LLMᵢₖ − SSᵢₖ)² ]

  EQ = 15 × (M − SECEU score) / SD + 100

  其中 M、SD 为人类常模的 SECEU score 均值与标准差（行 470–487，公式依抽取文本重建，原文有乱码）。第一块报告人类个体 EU 成绩为 M = 2.79、SD = 0.822（行 127–129），应即常模来源。
- **Table 1**（行 185–223，文内 [PDF p. 10]）汇总各模型 EQ、表征模式与属性；正文说明此表取各模型“理想条件下”的**最佳表现**，并同时指向 Table S1/S2（行 167–169）。结合 Table S1/S2 可见，`#` 标记的 5 个模型成绩来自提示辅助条件，`##` 标记的 text-davinci-003 也采用 Two-shot COT 的更优成绩，其余模型多为直接提示成绩；LLaMA、Fastchat、RWKV-v4 即使加提示仍失败（行 161–162；Table 1 脚注，行 216–223）。完整表如下（“—”表示无数据）：

| 模型 | SECEU score | EQ | EQ% | Pattern r | 相似性% |
|---|---:|---:|---:|---:|---:|
| DaVinci # | 3.5 | 87 | 18% | .41** | 91% |
| Curie # | 2.7 | 102 | 50% | .11 | 29% |
| Babbage # | 2.78 | 100 | 44% | −.12 | 4% |
| text-davinci-001 # | 2.4 | 107 | 64% | .20 | 47% |
| text-davinci-002 # | 3.3 | 91 | 23% | −.04 | 8% |
| text-davinci-003 ## | 2.01 | 114 | 83% | .31* | 73% |
| GPT-3.5-turbo | 2.63 | 103 | 52% | .04 | 17% |
| GPT-4 | 1.89 | 117 | 89% | .28 | 67% |
| LLaMA | FAILED | — | — | — | — |
| Alpaca | 2.56 | 104 | 56% | .03 | 15% |
| Vicuna | 2.5 | 105 | 59% | −.02 | 10% |
| Koala | 3.72 | 83 | 13% | .43** | 93% |
| Fastchat (Flan-t5) | FAILED | — | — | — | — |
| Dolly | 2.89 | 98 | 38% | .26 | 62% |
| Oasst | 2.41 | 107 | 64% | .24 | 59% |
| ChatGLM | 3.12 | 94 | 28% | .09 | 24% |
| RWKV-v4 | FAILED | — | — | — | — |
| Claude | 2.46 | 106 | 61% | .11 | 28% |

- **主要比较**（均为 SECEU 40 题英文版、共识计分、欧氏距离→EQ 常模）：旧 GPT 系列中规模与 EQ 并非单调——175B 且无 SFT/RLHF 的 DaVinci EQ 87，而 13B 的 Curie 为 102、3B 的 Babbage 为 100（Table 1，行 192–194）；同属 175B 且有 SFT + RLHF 的 text-davinci-003、GPT-3.5-turbo、GPT-4 分别为 114、103、117（Table 1，行 197–199）；LLaMA 微调版本差异很大：Alpaca 104、Vicuna 105、Koala 83，未微调的 LLaMA 直接失败（行 201–204）。Figure 2 以人类 EQ 直方图和 KDE 为底，仅展示 GPT-4、Vicuna、GPT-3.5-turbo、ChatGLM、Koala 五个模型，其中 GPT-4 以紫色方块标示 EQ 117、超过 89% 人类（行 175–182，文内 [PDF p. 8–9]）。Figure 4 的模型家族树以节点位置表示发布时间、节点大小表示参数量、颜色表示 EQ（红高蓝低）、白色表示未能完成测验，并注明 GPT-4 与 Claude 的规模根据公开信息估计（行 319–325，文内 [PDF p. 15]）。需注意一处整合后的疑点：Table 1 自称取最佳表现，但 GPT-3.5-turbo 的 Table 1 值（直接提示 2.63/103）并非 Table S2 最优（Zero-shot + Step-by-step 为 2.53/105；行 823–824），取值规则未在提取文本中完整交代。

### 2.4 强等价：表征模式相似性（Figure 3）

- **方法**：采用逐项目相关分析（item-wise correlation analysis；Izard & Spelke, 2009；Tian et al., 2020，行 489–492）。每位人类被试得到一个长度为 40 的 **multi-item discriminability vector**，分量为各题到人类标准分的距离（行 255–258、492–498）；把全体人类被试的模式平均得到**人类模板**，并采用留一法计算每个被试与模板的 Pearson 相关，得到 Human-to-Human 相似性常模 **M = 0.199，SD = 0.166**（行 258–262、500–504）。LLM 的向量与人类模板的 Pearson 相关即 LLM-to-Human similarity；若该 r **低于人类 H2H 分布均值 1 个 SD**，即 r < 0.199 − 0.166 ≈ **0.033**，则判为采用“质性不同”的机制（行 265–267、505–517）。Figure 3 以浅灰直方图显示 H2H 分布，只展示 GPT-4、Vicuna、GPT-3.5-turbo、ChatGLM、Koala 五个模型（行 268–275）。
- **结果**（各模型在 Table 1/S2 最佳条件下；Table 1、Table S2）：

| 模型 | 条件 | Pattern r | r 人类百分位 | 是否达到阈值 |
|---|---|---:|---:|---|
| Koala | 直接提示（Table S1） | .43** | 93% | 是 |
| DaVinci | Two-shot COT（Table S2） | .41** | 91% | 是 |
| text-davinci-003 | Two-shot COT（Table S2） | .31* | 73% | 是 |
| GPT-4 | 直接提示（Table S1） | .28 | 67% | 是（未显著） |
| Alpaca | 直接提示（Table S1） | .03 | 15% | 否（仅低约 .003） |
| Vicuna | 直接提示（Table S1） | −.02 | 10% | 否 |
| text-davinci-002 | Two-shot COT（Table S2） | −.04 | 8% | 否 |
| Babbage | Two-shot COT（Table S2） | −.12 | 4% | 否 |

- **解释**：Koala 的 EQ 最低（83，仅超过 13% 人类）却模式相似性最高，作者解释为它在人类擅长的题目上也强、在人类困难的题目上也弱，差异是“quantitative rather than qualitative”（行 276–282）；Babbage、text-davinci-002、Alpaca、Vicuna 虽 EQ 高于平均，r 却接近 0 或为负，被推测采用了非类人机制（行 282–287）；GPT-4 的 r = 0.28 被作者解释为“可能显著改变了架构或采用新型训练方法以更贴近人类”，措辞为 “may have…implies”，属推测（行 288–291）。提示效应明显：DaVinci 与 text-davinci-003 无提示时无法完成测验，Two-shot COT 下 r 分别达 0.41 与 0.31，均高于 GPT-4；而提示对 GPT-4 与 GPT-3.5-turbo 影响较小（行 291–296）。这显示 EQ 分数与模式相似性可以解离。

### 2.5 提示工程：Table S1 与 Table S2

- **设计与参数**：对 OpenAI GPT 系列的 7 个模型（GPT-3.5-turbo、Curie、Babbage、DaVinci、text-davinci-001/002/003，**不含 GPT-4**）施加四类提示：Zero-shot；Zero-shot + Step-by-step；Two-shot CoT；Two-shot CoT + Step-by-step（行 518–537）。解码参数为 `temperature=0`、`top_p=0.9`、`max_tokens=2048`，与直接提示实验不同（行 538–541）。
- **Table S1 直接提示**（行 766–801，文内 [PDF p. 33]；18 个模型，10 个完成，8 个 FAILED：DaVinci、Curie、Babbage、text-davinci-001、text-davinci-002、LLaMA、Fastchat、RWKV-v4）。完成者关键结果：GPT-4 为 1.89/117/89%/.28/67%；GPT-3.5-turbo 为 2.63/103/52%/.04/17%；text-davinci-003 为 2.56/104/55%/−.11/4%；Oasst 为 2.41/107/64%/.24/59%；Claude 为 2.46/106/61%/.11/28%；Koala 为 3.72/83/13%/.43**/93%；Alpaca 2.56/104/56%/.03/15%；Vicuna 2.50/105/59%/−.02/10%；Dolly 2.89/98/38%/.26/62%；ChatGLM 3.12/94/28%/.09/24%。**只有 Koala 的 r 标星**（Table S1 表体，行 771–794）。
- **Table S2 提示辅助**（行 804–849，文内 [PDF p. 34]；同一批 7 个 OpenAI 模型）：
  - 完成情况：Zero-shot **仅 GPT-3.5-turbo 完成**（其余 6 个 FAILED）；Zero-shot + Step-by-step 仍仅 GPT-3.5-turbo 完成；Two-shot COT **7/7 全部完成**；Two-shot COT + Step-by-step 为 **6/7 完成**，Babbage 仍 FAILED（行 808–841）。
  - 关键数值：text-davinci-003 + Two-shot COT 为 2.01/114/83%/.31*/73%，是 Table S2 中 OpenAI 系列最佳（行 840）；DaVinci + Two-shot COT 为 3.50/87/18%/.41**/91%，加 Step-by-step 后变差为 3.76/82/12%/.00/11%（行 810–811）；GPT-3.5-turbo 的 Zero-shot 为 3.12/94/28%/−.05/7%，Zero-shot + Step 为 2.53/105/57%/.02/14%，Two-shot COT 为 3.08/95/30%/.18/45%，再加 Step 为 2.78/100/43%/.29/70%（行 823–826）。
  - Table S2 脚注只定义 “%” 为“表现低于该 LLM 的人类百分比”，未分别定义 EQ% 与相似性%，但由数值关系可推断后者是人类 H2H 分布中的百分位（行 844–849）。
- **补充讨论**（行 721–763，文内 [PDF p. 31–32]）：作者称多数 LLM 离开 Two-shot CoT 无法完成任务，原因可能是长期记忆与情境理解限制；GPT-3.5-turbo 是 Zero-shot 下唯一例外（EQ 94，行 725–729）；Step-by-step 对 DaVinci、Curie、Babbage 无提升，作者归因于它们未经过 instruct fine-tuning；对 text-davinci-002 的解释明确是依据第三方信息的推测（行 730–737）；并称 Two-shot CoT + Step-by-step 未提高 GPT-3.5-turbo、text-davinci-001、text-davinci-003 的 EQ，却提高了模式相似性（行 740–745）。这些说法与表中数值的张力见第 5 节。
- **Figure S1 缺失**：仅有图题，说明逐题“个体答案与客观标准的欧氏距离”的 M±SD；图形、坐标轴与逐题数据未出现在提取文本中（行 852–853，文内 [PDF p. 36]）。

### 2.6 讨论、贡献与作者自陈局限

- **贡献陈述**：既有评测集中于语言生成、知识利用（开卷/闭卷 QA）与复杂推理（符号、数学；Zhao et al., 2023），而 LLM 与人类价值和需求的对齐测试较稀缺；作者称本研究是“首个对 LLM 情商的全面心理测量学检验”（行 300–316）。
- **EQ 差异的来源**（行 326–355）：① **模型规模**：大模型总体更高（引 Bubeck et al., 2023 的涌现能力），但 Oasst、Alpaca 等小模型也能达到较好 EQ，说明规模之外的因素可能更深；② **训练方法**：架构不同的 Pythia 与 LLaMA 经微调后 Oasst 与 Alpaca EQ 相近，训练路径包括 SFT 与 RLHF，关键对照是 text-davinci-002（EQ 91）到 text-davinci-003（EQ 114）的跃升，后者使用 RLHF；③ **架构**：Transformer 系表现好，RNN 系 RWKV-v4 即使多种提示仍失败，Transformer 内 causal decoder-only（GPT 系）优于 encoder-decoder（Fastchat-t5）。
- **作者自陈局限**：测试的 LLM 数量有限，结果“有偏且不确定”，更多模型在网站持续更新（行 358–360）；只测 EU，而 EI 是多成分构念（情绪感知、促进、管理与理解；Mayer et al., 2016；Mayer & Salovey, 1995；Salovey & Mayer, 1990），未来应考察“用情绪促进认知”和“情绪管理”（行 361–369）；EI 还需整合对想法、信念、意图的理解，未来可采用类似 ToM 但避免其缺乏区分度问题的评估，并拓展到面部表情、语调等多模态（行 370–382）；对规模、训练方式与架构因素的分析基本是描述性的，不建立因果关系，开源模型为直接操纵训练方式与规模的因果研究提供前景（行 383–391）。

### 2.7 数据、作者贡献与文档信息

Data availability 声明 SECEU 英文版与中文版、人类被试测试代码、标准化分数、常模与提示均可在项目网站获取；人类原始数据须向通讯作者提出合理请求（行 699–703，文内 [PDF p. 30]）。作者贡献分工为：J.L. 构思并指导；X.L. 开发 SECEU 并与 X.W. 译为英文；Z.Y. 搭建在线测试；X.W. 实施人类施测、构建 EQ 常模并分析数据；Y.W. 实施 LLM 测试；Z.Y. 撰写提示；X.W. 与 J.L. 撰写手稿，其余作者提供建议与修订（行 704–709）。致谢列出 Shuimu Tsinghua Scholar Program、北京市科委/中关村科技园区管委会（Z221100002722012）与清华大学国强研究院（2020GQG1016）等资助；作者声明无潜在利益冲突（行 710–717）。参考文献尾部存在条目格式不完整，例如 Zheng et al. (2023) 条目缺 DOI 或 URL；正文与表格还有若干命名与措辞不一致（见第 5 节）。

## 3. 关键概念与术语表

| 术语 | 含义（据四块提取文本） | 位置 |
|---|---|---|
| EI（Emotional Intelligence） | 思考自己与他人想法与感受、以应对社交世界的能力；是多成分构念（感知、理解、促进、管理） | 行 44–47；行 364–366 |
| Systemizing Mechanism | 使人类成为物理世界科技主人的制造/系统理解机制 | 行 42–44 |
| EU（Emotion Understanding） | 在社会情境中识别、解释、理解情绪的能力，是 EI 的基础成分与 MSCEIT 分量表 | 行 78–82 |
| SECEU | Situational Evaluation of Complex Emotional Understanding；40 题、每题 4 个情绪选项、四项分数总和 10；有中英文版 | 行 87–89、101–112、432–436 |
| 共识计分（consensus scoring） | 以群体平均作答作为标准分，假设群体拥有情绪的集体知识（Legree et al., 2005；Palmer et al., 2005） | 行 118–123 |
| Standard score（SS） | 所有人类被试在每题、每种情绪上对应得分的平均值，构成 40×4 矩阵 | 行 464–466 |
| 欧氏距离指标 | 个体或模型四维作答向量与人类标准分向量的欧氏距离，越小表示越接近人类标准、EU 越好 | 行 124–127、466–469 |
| SECEU score | 40 题欧氏距离的平均值；越低越接近人类标准 | 行 466–469 |
| EQ | 将 SECEU score 按人类常模 M、SD 标准化的分数：EQ = 15×(M−SECEU)/SD + 100；均值 100、SD 15 | 行 145–151、474–487 |
| expert / normal / poor | EQ 分档：>115 / 85–115 / <85 | 行 172–174 |
| 弱等价 / 强等价 | 弱等价指 EQ 分数层面可比；强等价指表征与机制相似 | 行 243–250 |
| Multi-item discriminability vector | 长度为 40 的向量，分量为各题到人类标准分的距离 | 行 255–258、492–498 |
| Human template | 所有人类被试多项目判别性模式的平均，长度 40，可在项目网站获取 | 行 492–496 |
| Human-to-Human similarity | 个体人类被试的判别性模式与留一法人类模板的 Pearson r；其分布作为模式相似性常模（M = 0.199，SD = 0.166） | 行 258–262、500–504 |
| LLM-to-Human similarity | LLM 判别性模式与人类模板的 Pearson r | 行 505–517 |
| “质性不同机制”阈值 | LLM-to-Human r 低于人类 H2H 分布均值 1 个 SD（约 r < 0.033）即判为质性不同 | 行 265–267、515–517 |
| Prompt engineering | 细致开发与选择提示以引导、影响 LLM 回应 | 行 519–524 |
| Zero-shot / Two-shot CoT / Step-by-step | 提示条件：无示例；两个带思维链的示例；要求逐步思考；可组合使用 | 行 532–537；Table S2 |
| FAILED | 模型无法完成测试，不等于得零分 | 行 449–452、798、846 |
| 零向量 (0,0,0,0) | 模型某题未给出有意义回应时的预设作答 | 行 448–449、454–455 |
| Pattern Similarity | 模型与人类反应模式的相似度，以 Pearson r 表示 | 行 222、800、848 |
| EQ % / 相似性 % | 表注统一称“表现低于该 LLM 的人类百分比”；前者对应 EQ 分布，后者由数值关系看应指人类 H2H 分布百分位，但原表注未分别定义 | 行 799、847 |
| `#` / `##` | 需提示方能完成 / 成绩受益于提示 | 行 218–220 |

## 4. 关键引用

> “Interestingly, a multivariate pattern analysis revealed that some LLMs apparently did not reply on the human-like mechanism to achieve human-level performance, as their representational patterns were qualitatively distinct from humans.”

——Abstract，行 22–25，文内 [PDF p. 1]。原文用 “reply on”（疑为 “rely on” 的排印错误）；此句是“表现层与机制层分离”的核心主张。

> “Accordingly, we measured each participant's EU ability on each item by calculating the Euclidean distance between the participant's individual score and the standard score derived from the whole group for each item, with smaller distances indicating better EU ability.”

——Results，§“The development of a standardized test on EU”，行 124–127，文内 [PDF p. 6]。定义 EU 指标的核心方法句。

> “Lower SECEU scores indicate greater alignment with human standards.”

——Methods，§“LLMs' EQ”，行 469，位于文内 [PDF p. 20] 与 [PDF p. 21] 页标之间的抽取页段。明确 SECEU score 的方向性。

> “An LLM that has an LLM-to-Human correlation coefficient one SD deviation below the mean of Human-to-Human distribution is considered as employing a qualitatively different mechanism from humans in EU.”

——Results，§“The assessment of LLMs' representational pattern”，行 265–267，文内 [PDF p. 12]。这是“强等价”判定的操作化阈值。

> “In summary, our study provides the first comprehensive psychometric examination of the emotional intelligence of LLMs, which may shed light on the development of future LLMs that embody high levels of both intellectual and emotional intelligence.”

——Discussion，第 1 段末，行 313–316，文内 [PDF p. 15]。作者自我定位与“首个”主张的原文出处；是否成立需结合文献检索范围判断。

> “The majority of LLMs were unable to complete the task without the use of Two-shot Chain of Thought prompts.”

——Supplementary，提示工程讨论，行 723–724，文内 [PDF p. 31]。该概括来自 Table S2 的 7 个 OpenAI 模型，外推到所有 LLM 时需谨慎。

> “However, it did result in increased pattern similarity.”

——Supplementary，提示工程讨论，行 741，前文（行 740–741）称 Two-shot CoT 与 Step-by-step 组合未提高 GPT-3.5-turbo、text-davinci-001、text-davinci-003 的 EQ。该句与 Table S2 的数值和显著性关系需并读。

## 5. 批判性分析

- **证据核验与测量协议**：本笔记所据文本是网页抽取版本，原文 PDF 的物理页序、公式原貌与 Figure S1 数据均未核验；公式部分（SECEU score、EQ、相似性公式）在抽取文本中有乱码，虽然重建结果与文字描述基本自洽，但不能替代原版核对。更关键的是，作者对部分模型使用**提示改写并择优**（行 439）、对“最佳表现”的纳入规则又不够透明：Table 1 中 GPT-3.5-turbo 采用直接提示的 2.63/103，而 Table S2 的 Zero-shot + Step-by-step 给出 2.53/105（行 823–824），两者按数值前者并非更优。直接提示实验使用 `temperature=0.1, top_p=1, max_tokens=512`（行 440–442），提示工程实验使用 `temperature=0, top_p=0.9, max_tokens=2048`（行 538–541），两类结果之差不能完全归因于提示本身。人类被试没有接受“外部提示”，因此“EQ 117、超过 89% 人类”只应理解为该施测协议下的上限估计，而非人类与模型在同一提示预算下的公平对比。
- **比较条件不一致与“direct 与 zero-shot”混用**：Table S1 的 “direct prompts” 与 Table S2 的 “Zero-Shot” 若本应等价，则 text-davinci-003 在 S1 可得 2.56/104/55%/−.11（行 776），在 S2 的 Zero-Shot 与 Zero-Shot + Step 下均 FAILED（行 838–839），GPT-3.5-turbo 也由直接提示 2.63/103 变为 Zero-shot 3.12/94（行 777、823）；若二者不等价，则原文缺少区分。这直接影响可复现性。
- **常模外部效度与文化/语言混淆**：常模是 541 名 17–30 岁的中国在校本科生与研究生（行 121–122、394–411），但摘要用 “over 500 adults”（行 20），正文还讨论“人类专家水平”（行 239–241），并以该样本的百分位定义 “89%”。SECEU 有中英文版（行 101–102），却被统一以英文版测 LLM、以中文场景和中文常模换算（行 428–431），语言、文化与样本代表性都未做等值性分析；所谓“超过 X% 人类”严格说是“超过该特定样本的 X%”。
- **共识计分与“客观标准”的效标地位**：标准分来自人类群体平均（行 464–466），属于共识/常模参照，但 Figure S1 标题称其为 “objective standards”（行 853），术语滑移容易让读者误以为有独立效标。共识计分奖励多数派解读，可能惩罚文化或个体差异下的合理替代解读；“40×4 symmetric matrix”（行 464）也不是方阵，表述不严谨。效度证据仅 3 名专家（行 139–143、404–411），专家与大学生群体在作答风格上的差异未排除。
- **模式相似性指标的统计与概念问题**：人类 H2H 相似性仅 M = 0.199、SD = 0.166（行 258–262），说明 40 题判别性模式的基线一致性并不高；阈值 r ≈ 0.033 也极靠近零，Alpaca 的 r = 0.03 只低约 0.003 就被判为“非类人机制”，作者未给置信区间或敏感性分析（行 265–267、282–287）。r 基于 40 个题目，GPT-4 的 .28 未达显著（Table S1），跨多模型、多提示的比较也未讨论多重比较校正。更根本的是，“Koala 低 EQ 却高 r”可能反映模型与人类共享题目难度或反应噪声，而非共享机制；相似性指标不能独立承担“机制”推断，作者自己的 GPT-4 解释也使用 “may have” 的推测措辞（行 288–291）。
- **构念外推与“首个”主张**：论文标题与摘要把结论概括为 LLM 的 “emotional intelligence”，实际只测 EU 一个成分，未测情绪感知、促进与管理（作者在行 361–369 承认）；对 ToM 的批评（异质、缺乏区分度）也反过来适用于 SECEU——H2H 分布如此分散、模式 r 的判别力有限时，“超过 93% 人类”之类的说法需克制。“首个全面心理测量学检验”（行 313–316）是强主张，但提取文本中可见的邻近工作仅 Kosinski (2023) 的自我意识、Amin et al. (2023) 的情感计算等，是否系统检索过其他 LLM-EI 基准无法确认。
- **文本与表格的内部不一致**：Supplementary 称 Two-shot CoT + Step-by-step “未使 GPT-3.5-turbo、text-davinci-001、text-davinci-003 获得更高 EQ”（行 740–741），但 Table S2 中前两者由 95→100、105→107（EQ% 30→43、57→64），只有 text-davinci-003 由 114→106 下降（行 825–826、830–831、840–841）；“提高 pattern similarity”只对这三个模型的 r 数值成立（.18→.29、.12→.20、.31*→.33），且组合条件下无任何 r 标星，DaVinci、Curie、text-davinci-002 的 r 反而下降（.41**→.00、.27→.11、−.04→−.26）。“Step-by-step 未改善 DaVinci、Curie、Babbage”也不精确：Curie 在 Two-shot COT + Step 下 SECEU 2.82→2.70、EQ 100→102（行 815–816），有所改善；Babbage 的组合条件直接 FAILED（行 820–821）；在 Zero-shot 两条件下均 FAILED 时，无法区分“提示无效”与“根本无法作答”。
- **外推范围与失败判定**：“多数 LLM 不用 Two-shot CoT 就无法完成”出自 Table S2 的 7 个 OpenAI 模型（行 723–724、804–841），而 Table S1 的 18 个模型中有 10 个在直接提示下完成，Table S2 又未包含 GPT-4 与开源模型；因此该结论不能直接外推到“LLM 总体”。`FAILED` 仅为二分标签，未区分不理解题意、输出格式不可解析、拒答或上下文超限；失败题记为零向量 (0,0,0,0) 与总和 10 的人类作答结构差异巨大，会系统性影响距离；负值平移规则 (x→x+|min|) 与随后的比例归一化也较人为，可能改变模型排名（行 448–462）。
- **统计稳健性与规范性分档**：每个模型似乎只报告一次结果，无重复采样、随机种子、置信区间或标准误（除 r 的星号）；`temperature=0.1` 只降低而未消除随机性。EQ 的正态化假设也未报告人类常模的偏度与形态。expert/normal/poor 的下限 85 约低于人类均值 1 SD，意味着约 16% 的人类也会落入 “poor”（行 172–174 与行 149–150 对照），该分档带有规范标签色彩。用正文报告的 M = 2.79、SD = 0.822 与 Table S1 的 SECEU 值复算，GPT-4 约为 116.4，与表中 117 相差约 0.6 分，可能源于表内取整或常模精确值未公开；第三块反算得 SD≈0.79，也提示 EQ 复算存在小幅不透明。
- **文档与命名细节**：Abstract 有 “reply on”（行 23）；L296 的 “ChatGPT-3.5” 与 Figure 3 caption 的 “GPT-3.5-turbo” 混用；Figure 4 caption 的 “whose vertical position along the x-axis” 自相矛盾（行 320）；Table S1 把 Fastchat 置于 “Flan-t5” 组，正文却将其列在 LLaMA 系括号之后（行 425–427、784–785），且 Fastchat 通常更像推理框架而非基座模型；Table S1/S2 脚注只给出一条 “%” 定义，未分别定义 EQ% 与相似性%；这些问题单看不大，但会降低结果解读与复现的可靠性。整体而言，论文的**强项**在于把标准化心理测量思路完整迁移到 LLM、提出“表现—模式”双层框架、公开测验与提示材料，并诚实承认构念与因果局限；**弱项**在于提示协议不可比、常模代表性不足、模式相似性统计功效低、若干文本与表格结论不一致。

## 6. 个人思考与应用

1. **把“情商”拆成可检验的多个层次**：这篇论文最有价值的不是“GPT-4 EQ 117”这一句，而是把**弱等价**（分数）与**强等价**（表征）分开，并展示了二者可以背离：Koala 模式像人但分数低，GPT-4 分数高但模式不如 Koala，Alpaca、Vicuna 分数中上而模式近零。这与心理测量中的“构念效度”问题直接相连：一个测验得分高，不代表它测到了人类同一种加工过程。以后看到任何“AI 情商/共情/心智理论”榜单，都应先问：它只测表现，还是也测了反应模式？如果只测表现，结论应限定为“在该测验上的表现”。
2. **对评估设计的启示**：SECEU 的 40 题混合情绪强度分配、共识计分和逐项目距离，提供了可借鉴的模板。实际评测中我会补充三点：一是报告分布而非单点百分位，并给置信区间；二是把 prompt 协议、解码参数与改写选择作为测试条件的一部分公开，必要时预注册；三是保留“分歧信息”，例如作答熵或与多数标准分歧的题目类型，而不是只用一个距离总和把模型压成单一 EQ。
3. **对应用开发的启示**：在情绪支持、教育辅导、客服或心理陪伴类产品中，模型的高 EQ 分数不能直接当作“共情可靠”或“情绪管理能力强”的证据。SECEU 只覆盖 EU，且是单轮情境题；真实应用需要多轮对话、用户情绪识别、帮助用户调节情绪以及安全边界。如果产品需要用 LLM 评估人的情绪或提供支持，更稳妥的做法是结合人类审核、领域微调与针对性的多轮评估，而不是引用“超过 89% 人类”作为营销论据。
4. **对研究与知识积累的启示**：常模来自 541 名中国大学生，提示了本土化与分层常模的必要性；未来可以补充不同年龄、职业、文化样本，并检验中英文版本的测量等值性。模式相似性方面，需要更稳定的题目集、更大的题目数、交叉验证与共享难度模型，才能把“模型和人类都在这题上错”与“模型模拟人类心理机制”区分开。多模态情绪理解（面部表情、语调）和 EI 其他成分（情绪促进认知、情绪管理）都是自然延伸。
5. **行动要点**：① 在文献笔记或评测报告中固定写清“测验版本、题目数、施测语言、提示全文、解码参数、重复次数”；② 对任何“EQ/共情”分数同时记录反应模式 r 与逐题误差画像；③ 对跨模型比较优先做同一提示预算下的对照，并单独报告“需提示才能完成”的模型；④ 使用专家效标时扩大专家样本并明确专家遴选标准；⑤ 引用本文数值时坚持带条件引用，例如“SECEU 40 题英文版、直接提示、GPT-4，Table S1”，避免把样本百分位写成全人类百分位。

## 7. 延伸阅读

- **EI 理论与心理测量**：Salovey & Mayer (1990)；Mayer & Salovey (1995)；Mayer, Perkins et al. (2001)；Mayer, Salovey et al. (2001)；Mayer et al. (2003, 2016)。用于理解 EI 四分支、MSCEIT 分量表与 EU 在 EI 中的位置（行 37–47、78–82、361–369）。
- **共识计分与情绪能力测量**：Palmer et al. (2005)；Legree et al. (2005)；Warwick & Nettelbeck (2004)。用于理解共识计分的假设及其争议（行 118–123；参考文献行 615–616、645–647）。
- **多项目判别性与模式相似性方法**：Izard & Spelke (2009)；Tian et al. (2020)。本文的 item-wise correlation 与 multi-item discriminability 方法直接来源（行 489–492、595–596、671–676）。
- **ToM 与社会认知**：Baron-Cohen et al. (1985)；Baron-Cohen (2020)；Sperber & Wilson (2002)；Kosinski (2023)；Sap et al. (2023)；Moghaddam & Honey (2023)。本文批评 ToM 异质与缺乏区分度，并把 LLM 社会认知作为对话对象（行 55–77、356–358；参考文献行 551–555、637–639、656–658）。
- **LLM 评测、提示与能力文献**：Zhao et al. (2023)；Bubeck et al. (2023)；Köpf et al. (2023)；Taori et al. (2023)；Chiang et al. (2023)；Bai et al. (2022)；Amin, Cambria & Schuller (2023)；King (2023)；Shinn et al. (2023)；Zheng et al. (2023)；Hebenstreit et al. (2023)；Hendrycks et al. (2021)；Nair et al. (2023)；OpenAI (2023)。其中 Amin et al. (2023) 对 ChatGPT 的情感计算初步评估、King (2023) 将 IQ 测验施于五个 LLM，最接近“把人类标准化测验移植到 LLM”的思路；Shinn et al. (2023) 的 Reflexion 与 Zheng et al. (2023) 的 MT-Bench/Chatbot Arena 代表另一类评测传统，可与 SECEU 对照阅读（参考文献行 519–521、542–697）。
- **开放材料**：项目网站 https://emotional-intelligence.github.io/ 提供 SECEU 中英文完整题目、人类施测代码、标准分、常模与提示词（行 29–32、102、117、699–703）。四块材料未提供作者其他作品的完整清单，故不在此推测；可在项目网站及作者主页继续追踪后续研究。

---
*笔记整理于 2026-12-18*

---

## 本次运行记录

- **输入**　36 页 PDF。使用 DSH 原生 `paper` 工作流读取本地 UTF-8 文本。PDFium 逐页提取 36 页非空文本，插入分页标记。将 19 个断词控制字符还原为连字符。精读读取记录覆盖 853/853 行，与输入逐行相符。
- **模型与宿主**　DeepRead `0.9.0`，DSH headless `0.2.2-rc.5`，Windows 11 Pro x64。配置与响应均为 `deepseek-flash`，官方列表显示 `DeepSeek-V4.1-Flash`，响应没有可核实的快照号。
- **质检**　4 块全部读完，分块重试 0 次。质检 1 轮，发起修订 1 次。引文核验为 `unverified`（`missing_evidence`），分块核验证据 3/4。精读、续读和转写缓存均已关闭。此前 2 次工作进程启动失败，另有 2 次在获取与分块时被遥测拦截中断。这 4 次均未取得成稿。本次另记录到 1 次消息连接超时，已计入耗时。

| 阶段 | 用时（秒） |
| --- | ---: |
| 取得材料 / 提取与整理 | 7.296 / 0.089 |
| 插件内获取与分块 / 分块精读 | 27.079 / 219.776 |
| 合稿 / 质检与修订 | 116.954 / 440.630 |
| **插件全程** | **806.071** |
| DSH 全程，含插件 | 826.161 |
| **预处理与 DSH 合计** | **833.545** |

北京时间，原始材料获取与提取从 12:46:22.274 至 12:46:29.666，另计输入整理 0.00069 秒。DSH 从 12:57:11.619 至 13:10:57.780。计时排除阶段间等待和此前中断的尝试。[运行设置与限制](README.md)

<details>
<summary>输入与原始输出的 SHA-256</summary>

- 输入文本 `5164e30583f2336295520d61815d9d86b63ed4e572b160f94608fc703a4de2cf`
- 排版前的工具返回值 `note`（含质量提示） `e8d8a95e040e3d4f81271eb10f6ce96e948498707525e689c2ae4717d2ab4d7c`

</details>
