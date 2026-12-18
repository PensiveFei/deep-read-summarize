---
title: "《Emotional Intelligence of Large Language Models》深度精读笔记"
aliases: ["Emotional Intelligence of Large Language Models"]
author: "Xuena Wang、Xueting Li、Zi Yin、Yue Wu、Liu Jia"
year: ""
type: "paper"
url: "https://arxiv.org/abs/2307.09042v2"
tags: ["精读", "学术论文"]
created: 2026-12-18
status: 待核验
---

**[笔记馆](../README.md) · [同一材料的 0.9.0 笔记](../../examples/emotional-intelligence.md) · [回归记录](README.md)**

作者为 Xuena Wang、Xueting Li、Zi Yin、Yue Wu、Liu Jia。[arXiv v2 原文](https://arxiv.org/abs/2307.09042v2)。本次精读输入共 853 行。

> **2026-12-18 · DeepRead 0.9.1 开发候选 · 自动质检未通过**
>
> DSH headless 0.2.2-rc.5，Windows 11 x64。配置和接口返回均为 `deepseek-flash`，官方模型列表标为 `DeepSeek-V4.1-Flash`，无可核实的日期快照。候选代码 `5842cea`，包内版本 `0.9.0`。
>
> 获取与分块 20.361 秒、精读 175.396 秒、成稿 116.002 秒、质检与修订 758.798 秒。插件全程 1072.307 秒，DSH 启动至插件返回 1088.238 秒，未记录进程正常退出。复用已提取的输入，未复用精读或成稿缓存。请求曾重试，最后一轮质检缺少两块证据。
>
> 质检 3 轮，修订调用 2 次。关键引文核验为 `unverified`。在后续离线复核中，有 10/10 条在笔记所标原文行内找到，其中 4 条还通过了审核摘录与行号核验。
>
> **原文抽查**　表 1 第 199、204 行显示，GPT-4 的 EQ 是 117，与人类答题模式的相关系数是 0.28。Koala 的 EQ 是 83，相关系数却是 0.43。GPT-4 的参数量列为 Unknown。第 209 行 Oasst 的 SFT 和 RLHF 两项均打勾，第二次修订已改正正文中的归类。

以下保留工具返回的正文及质量提示。页首补充了署名、来源链接和实测记录。

> **质量提示：本笔记未通过检查，请对照原文复核。**
>
> 需要复核：
> - 原文核验未通过或缺失：sourceChecked
> - 原文核验未通过或缺失：coverage
> - 原文核验未通过或缺失：terminologyConsistent
> - 原文核验未通过或缺失：languageConsistent
> - 分块原文核验缺失或失败：2
> - 另有 11 项，请查看本次精读结果中的完整问题列表。

> 来源状态：完整（与本次提供的本地纯文本一致；不代表内容事实正确）。

# 《Emotional Intelligence of Large Language Models》深度精读笔记

> 论文用 40 题情境化情绪理解测验 SECEU（第 101 行）与 541 名中国青年常模（第 121–122、396–398 行），把多个 LLM 的 EQ 放到均值 100、标准差 15 的量尺上（第 145–151 行）；在 Table 1 的 15 个有数值条目中，GPT-4（Direct，第 199 行）以 EQ 117 超过 89% 人类，但高 EQ 与类人反应模式并不一致（Koala 为 Direct、r=0.43**，DaVinci 为 Two-shot COT、r=0.41**，均高于 GPT-4 的 Direct、r=0.28；Table 1 第 185–228 行），提示工程、失败样本与测验效度都会改变结论。

## 1. 概述（主题/背景/核心问题/总体结论，篇幅与整篇笔记相协调）

论文主题是大语言模型（LLM）的情绪智力（Emotional Intelligence, EI）评测，核心落在情绪理解（Emotion Understanding, EU）这一子构念。背景是：LLM 在系统化推理、知识利用和一般智力测验上已接近或超过人类，但共情与情绪侧缺乏与人机通用的标准化测量。既有研究多用心智理论（Theory of Mind, ToM）任务评估 LLM 的社会认知，作者认为 ToM 构念异质、对正常人类被试过易，更适合作为自闭谱系等障碍的诊断工具，而非一般人群的区分度测验；因此转向 EU，开发 SECEU，建立人类常模，再把 LLM 表现标准化为 EQ 分数，并进一步比较 40 维反应模式与人类模板的相似度。

核心问题有三层：第一，LLM 能否完成 SECEU，其反应与人类共识标准有多接近；第二，LLM 的高 EQ 是否伴随类人的反应模式，即是否只是“答得分数高”还是“过程也像人”；第三，提示工程能否改善 EQ 或反应模式相似度。总体结论是：不同 LLM 的 EQ 差异很大，GPT-4 最高，Koala 最低；GPT-4 达到作者设定的 expert 阈值；但高 EQ 与高模式相似度并不一致，Koala 和 DaVinci 的相似度反而高于 GPT-4；提示对不同模型、不同指标的效果不一致；作者自陈规模、训练方法与架构分析均为描述性，不能作因果推断。

资料边界：本笔记整合四块精读结果所引用的提取文本（共 853 行，含 `[PDF p. N]` 页标），来源完整性未确认，未取得原始 PDF 全文；文中行号是该提取文本的物理行号，不是期刊页码。由于未提供对应 PDF 链接，且各块对个别页界的记录不完全一致，本笔记不生成 `#page=N` 链接，主要以行号、表号、图号和章节定位。

## 2. 结构拆解（按主题组织，含详细要点；关键结论标注原文出处）

### 2.1 研究问题与理论出发点

作者用“古代男性用贝壳做项链”的思想实验区分两种能力：Systemizing Mechanism 指向理解物理世界，EI 指向理解自己与他人的想法和感受、在社交世界中导航（第 42–47 行）。在智力侧，论文引用 King（2023）的改良版纯文本 IQ 测验，指出 GPT-4 超过 99% 人类被试，达到 MENSA 精英级一般智力（第 53–54 行）。在共情侧，既有 ToM 结果呈“儿童级到成人级”的跳跃：text-davinci-002 为 70% 准确率，约相当于 6 岁儿童；text-davinci-003 为 93%，约相当于 7 岁儿童；2022 年前发布的 LLM 几乎没有 ToM 能力；GPT-4 在 in-context learning 下达到 100%（第 56–64 行，条件均为 ToM 任务与准确率指标）。

作者不把 ToM 当作 EI 标准化测验，理由有二：一是构念异质，从 false belief 到 pragmatic reasoning 跨度太大，难以满足心理测量学的信度与效度要求；二是 ToM 对普通人类过于简单，更适合作为 ASD 等 EI 相关障碍的诊断工具，而非一般人群的区分度测验；MSCEIT 也不含 ToM 任务（第 66–77 行）。因此选择 EU：按 EI 理论，EU 是 EI 的基础成分和 MSCEIT 子量表，指在社交情境中识别、解释、理解情绪的能力；LLM 没有内部情绪状态和亲身体验，只能依赖对社交情境的准确理解，EU 因而成为衡量 LLM 共情的合适切入点（第 78–86 行）。

研究设计分三步：开发人机通用的标准化 EU 测验 SECEU；用超过 500 名年轻成人建立常模；跨模型评测并按人类常模标准化为 EQ，再做多变量反应模式比较（第 87–98 行）。这里的“超过 500 名”在结果部分落实为 N=541（第 121 行）。

### 2.2 SECEU 的编制、常模与心理测量学证据

SECEU 共 40 题，每题是校园、家庭或社交情境，含“起伏反转”以诱发正负混合情绪；场景角色数量不等，情绪可指向自己、他人或两者（第 101–108 行）。例如数学竞赛后自感未发挥全部潜力，结果公布发现进入前 10 名（第 104–107 行）。每题给出 4 个最可能的情绪选项，被试把 10 分分配到 4 个选项，总和为 10；示例 3、3、1、3 对应 30% surprise、30% joy、10% puzzlement、30% pride（第 108–112 行）。这使每题反应成为一个受约束的四维强度向量，是后续距离计分与模式分析的数据结构。

常模样本为 N=541，女 339、男 202，平均年龄 22.33 岁，SD=2.49，范围 17–30 岁，均为本科或研究生样本（第 120–122 行；人类施测部分另述为中国本科生/研究生，见第 396–403 行）。计分采用 consensus scoring，假设群体拥有情绪的集体知识（Legree et al., 2005; Palmer et al., 2005）：每题每个情绪的标准分等于全体被试该情绪评分的均值；个体能力指标是个体四维向量与标准向量的欧氏距离，距离越小表示 EU 越好（第 118–126 行）。SECEU 分数的描述统计为 M=2.79、SD=0.822、范围 1.40–6.29（第 127–129 行），说明测验对一般人群有区分度。

信度方面，40 题距离指标的 Cronbach's α=0.94（第 130–134 行）；逐题分布无天花板或地板效应，题目均值距离在 2.19–3.32 之间，SD 在 1.13–1.82 之间（Fig. S1，第 135–137 行）；性别差异不显著，男 2.85、女 2.76，t(539)=1.34，p=0.18（第 137–138 行）。效标效度方面，3 位高 EI 专家施测，全部专家成绩超过至少 73% 的人群，3 位专家均值超过 99% 的人群（第 139–144 行）。EQ 换算采用正态化设定：均值 100、SD 15；EQ 100 为人群 EU 均值，EQ 115 约超过 84%，EQ 130 约超过 97.7%（第 145–151 行）。能力分级为 expert >115、normal 85–115、poor <85（第 172–174 行）。

### 2.3 LLM 施测、预处理与两类指标

模型清单覆盖 OpenAI GPT 系（GPT-4、GPT-3.5-turbo、Curie、Babbage、DaVinci、text-davinci-001/002/003）、Claude、LLaMA 系（Alpaca、Koala、LLaMA、Vicuna）、Pythia 系（Dolly、Oasst）、GLM 系（ChatGLM）、Fastchat、RWKV（Recurrent Weighted Key-Value，用 RNN 而非 Transformer）（第 155–160 行、第 424–431 行）。LLM 使用 SECEU 英文版，理由是多数模型主要在英文语料上训练，便于与人类比较（第 428–431 行）。直接问答 prompt 给出故事和 4 个情绪选项，要求按故事给各选项评分、总和为 10；Dolly 使用另一种改写措辞；作者称准备了一组改写以取得最佳表现（第 432–439 行）。直接条件解码参数为 temperature=0.1、top_p=1、max_tokens=512（第 440–442 行）。

预处理规则有三类：无意义回答记为 `(0,0,0,0)` 空向量；出现负值时按最低值绝对值整体平移再归一，例如 `(-4,-2,-2,2)` 变为 `(0,2,2,6)`；其余按各元素在总和中的占比归一到 10（第 443–462 行）。Alpaca 与 ChatGLM 各出现 1 次空向量。直接条件下，LLaMA、Fastchat、RWKV-v4、DaVinci、Curie、Babbage、text-davinci-001、text-davinci-002 因多数题无有效回答被标为 FAILED；括号中的 40、31、26、28 等数字在 40 题语境下可理解为失败项数，但 FAILED 的精确判定阈值未在可见文本中说明（第 449–452 行；Table S1）。

SECEU 分数是每个项目上 LLM 四维回答与人类标准分的欧氏距离，再对 40 项取平均，越低表示越接近人类标准（第 463–469 行）。EQ 换算公式为 `EQ = 15 × (M − SECEU) / SD + 100`，其中 M 与 SD 为人类常模的均值和标准差（第 474–487 行）；按前文给出的 M=2.79、SD=0.822 粗算，GPT-4 的 SECEU 1.89 约对应 116.4，表列 117，可能是舍入或原始精度未展示。模式相似度则对每个人或模型构造 40 维区分度向量，人类模板为跨人类均值，人类—人类相关采用留一法以避免被评个体纳入模板造成相关虚高；人类—人类分布为 M=0.199、SD=0.166（第 255–267 行、第 488–517 行）。作者把 LLM-to-Human 的 Pearson r 低于人类—人类分布均值 1 个 SD 视为与人类在 EU 机制上有质的差异；按原文数值推算，阈值为 0.199−0.166=0.033。EQ 相同只构成弱等价，反应模式相似才被作者视为支持强等价的证据（第 243–250 行、第 488–517 行）。

提示实验只覆盖 7 个 OpenAI GPT 系列模型：GPT-3.5-turbo、Curie、Babbage、DaVinci、text-davinci-001、text-davinci-002、text-davinci-003；不含 GPT-4，也不含 Claude、LLaMA、ChatGLM 等（第 532–537 行）。四类 prompt 为：zero-shot；zero-shot + step-by-step；two-shot Chain of Thought；two-shot CoT + step-by-step。提示条件解码参数为 temperature=0、top_p=0.9、max_tokens=2048，与直接条件不同（第 538–541 行）。Table 1 的数值并非全部来自同一条件：作者声明只纳入各模型最佳表现，以考察理想条件下接近人类水平的程度（第 167–169 行）；从表值看，DaVinci、Babbage、text-davinci-002、text-davinci-003 取 two-shot CoT，Curie 与 text-davinci-001 取 two-shot CoT + step-by-step，GPT-3.5-turbo 与 GPT-4 取直接条件，其余开源与 Claude 模型取直接条件。

### 2.4 绝对对齐：EQ 结果

Table 1 汇总了 18 个模型条目，其中 LLaMA、Fastchat、RWKV-v4 为 FAILED，15 个有数值（Table 1，第 185–228 行；作者称该表只纳入各模型最佳表现，具体入表条件见下表）。在这 15 个有数值条目中，GPT-4（Direct，第 199 行）EQ 117、超过 89% 人类，为最高；Koala（Direct，第 204 行）EQ 83、超过 13%，为最低；OpenAI GPT 系内最低为 DaVinci（Two-shot COT，第 192 行），EQ 87、超过 18%。Table 1 中仅有 DaVinci（Two-shot COT，r=0.41**）、Koala（Direct，r=0.43**）、text-davinci-003（Two-shot COT，r=0.31*）三个模式相似度标星；GPT-4（Direct，r=0.28）未标星。

| 模型 | SECEU | EQ | EQ% | r | r% | 规模/时间/SFT/RLHF | 入表条件 |
|---|---:|---:|---:|---:|---:|---|---|
| DaVinci `#` | 3.5 | 87 | 18% | 0.41** | 91% | 175B；2020/05；×/× | Two-shot COT |
| Curie `#` | 2.7 | 102 | 50% | 0.11 | 29% | 13B；Unknown；×/× | COT + Step |
| Babbage `#` | 2.78 | 100 | 44% | −0.12 | 4% | 3B；Unknown；×/× | Two-shot COT |
| text-davinci-001 `#` | 2.4 | 107 | 64% | 0.2 | 47% | <175B；Unknown；×/× | COT + Step |
| text-davinci-002 `#` | 3.3 | 91 | 23% | −0.04 | 8% | <175B；Unknown；√/× | Two-shot COT |
| text-davinci-003 `##` | 2.01 | 114 | 83% | 0.31* | 73% | 175B；2022/11/28；√/√ | Two-shot COT |
| GPT-3.5-turbo | 2.63 | 103 | 52% | 0.04 | 17% | 175B；2022/11/30；√/√ | Direct |
| GPT-4 | 1.89 | 117 | 89% | 0.28 | 67% | Unknown；2023/03/14；√/√ | Direct |
| Alpaca | 2.56 | 104 | 56% | 0.03 | 15% | 13B；2023/03/09；√/× | Direct |
| Vicuna | 2.5 | 105 | 59% | −0.02 | 10% | 13B；2023/03/30；√/× | Direct |
| Koala | 3.72 | 83 | 13% | 0.43** | 93% | 13B；2023/04/03；√/× | Direct |
| Dolly | 2.89 | 98 | 38% | 0.26 | 62% | 13B；2023/04/12；√/× | Direct |
| Oasst | 2.41 | 107 | 64% | 0.24 | 59% | 13B；2023/04/15；√/√ | Direct |
| ChatGLM | 3.12 | 94 | 28% | 0.09 | 24% | 6B；2023/03/14；√/√ | Direct |
| Claude | 2.46 | 106 | 61% | 0.11 | 28% | Unknown；2023/03/14；√/√ | Direct |
| LLaMA | FAILED | — | — | — | — | 13B；2023/02/24；×/× | 均失败 |
| Fastchat | FAILED | — | — | — | — | 3B；2023/04/30；√/× | 均失败 |
| RWKV-v4 | FAILED | — | — | — | — | 13B；2023/02/15；√/× | 均失败 |

表注（第 216–228 行）：`#` 需提示才能完成，`##` 表现受益于提示，Failed 表示即使加提示也无法完成；`%` 为成绩低于该 LLM 的人类百分比；Pattern Similarity 为 Pearson r；`* p<0.05, ** p<0.01`；Size 单位为十亿参数；Time 为发布日期；SFT 为监督微调，RLHF 为人类反馈强化学习。

直接提示下的 Table S1 有 8 个 FAILED、10 个有数值（Table S1，第 766–801 行；条件为英文 SECEU、直接问答、temperature=0.1、top_p=1、max_tokens=512）：text-davinci-003 为 104、r=−0.11；GPT-3.5-turbo 为 103、r=0.04；GPT-4 为 117、r=0.28；Alpaca 为 104、r=0.03；Vicuna 为 105、r=−0.02；Koala 为 83、r=0.43**；Dolly 为 98、r=0.26；Oasst 为 107、r=0.24；ChatGLM 为 94、r=0.09；Claude 为 106、r=0.11；DaVinci、Curie、Babbage、text-davinci-001、text-davinci-002、LLaMA、Fastchat、RWKV-v4 均为 FAILED。直接条件下 Dolly 的 prompt 措辞与一般直接 prompt 不同，不能视为完全同质条件（第 437–439 行）。

从 Table 1 可读出几个结构特征。其一，EQ 跨度为 83–117，按 SD=15 计相差 34 分、约 2.3 SD；GPT-4 的 117 与 DaVinci 的 87 相差 30 分，约 2 SD，但两者入表条件不同（GPT-4 为 Direct，DaVinci 为 Two-shot COT，Table 1 第 192、199 行）。其二，同基座、同尺寸、同训练属性并不代表同 EQ：Koala、Alpaca、Vicuna 同为 13B、LLaMA 基座、SFT/× RLHF，EQ 分别为 83、104、105，最大相差 22 分；Oasst 同为 13B，但为 Pythia 基座、SFT/√ RLHF，EQ 为 107（Table 1 第 202–204、209 行）。因此，除尺寸和基座外，训练配方也需同时纳入比较。另，同为 GPT 系、SFT/RLHF 均为 × 的 DaVinci、Curie、Babbage 分别为 87、102、100，参数量分别为 175B、13B、3B，Time 分别标注为 2020/05、Unknown、Unknown（Table 1 第 192–194 行）。其三，训练方法比较高度混杂：text-davinci-002（SFT only）EQ 91 到 text-davinci-003（SFT+RLHF）EQ 114，看似巨大跃升；但 Table 1 与 Table S2 中二者均取 Two-shot COT 提示（Table 1 第 196–197 行；Table S2 第 835、840 行），提示条件相同。正文第 345–346 行称二者是同一模型的两个版本、后者使用 RLHF，但 Table 1 的 Size 栏分别为 `<175B` 与 `175B`、Time 栏分别为 Unknown 与 2022/11/28，表格未给出基座标识，也未说明这些差异是否影响可比性。因此，表格只明确显示 SFT/RLHF 状态不同，不能把 23 分 EQ 差单独归因于 RLHF。GPT-3.5-turbo 与 text-davinci-003 同为 175B、SFT+RLHF，EQ 分别为 103 与 114，也提示“RLHF 提升 EQ”不能单独成立。其四，摘要称多数模型达到高于平均的 EQ；但在 Table 1 的 15 个有数值条目中，按各自入表条件，严格高于 100 的为 9 个（Curie 102、text-davinci-001 107、text-davinci-003 114、GPT-3.5-turbo 103、GPT-4 117、Alpaca 104、Vicuna 105、Oasst 107、Claude 106），Babbage 恰为 100，另有 5 个低于 100（DaVinci 87、text-davinci-002 91、Koala 83、Dolly 98、ChatGLM 94；Table 1 第 192–209 行）。因此，即使排除 3 个 FAILED，严格意义的“多数高于平均”也不能由表中数值直接支持；只有把 Babbage 的 100 计为“平均及以上”才达到 10/15，若把 FAILED 视为未完成，支持更弱。

### 2.5 反应模式相似度：r 结果

模式相似度采用 40 维区分度向量与人类模板的 Pearson r，基线为人类—人类分布 M=0.199、SD=0.166；按 1 SD 判据，r 低于 0.033 被视为与人类机制有质的差异（第 255–267 行、第 488–517 行）。Table 1、Table S1、Table S2 按模型×条件去重后合计 25 个有效 r，仅 3 个标星：Koala r=0.43**（Direct）、DaVinci r=0.41**（Two-shot COT）、text-davinci-003 r=0.31*（Two-shot COT）（Table 1 第 185–228 行；Table S1 第 766–801 行；Table S2 第 804–849 行）。Koala（Direct）的 r 最高，但 EQ 仅 83、仅超过 13% 人类；DaVinci（Two-shot COT）的 r=0.41**、EQ 87；text-davinci-003（Two-shot COT）的 r=0.31*、EQ 114；GPT-4（Direct）的 r=0.28、未标星，EQ 117；Babbage（Two-shot COT）r=−0.12，text-davinci-002（Two-shot COT）r=−0.04，Alpaca（Direct）r=0.03，Vicuna（Direct）r=−0.02。

作者的解释是：Koala 虽然 SECEU 表现较低，却对人类有最高表征相似度，说明它在人类擅长的条目上也做得好、在人类困难的条目上也表现困难，因此与人类的差异是量化的而非质的（第 276–282 行）；对于 Babbage、text-davinci-002、Alpaca、Vicuna，原文称其模式与人类有质的差异，“尽管 EQ 高于平均”，可能使用了与人类过程有质的差异的机制（第 282–287 行）。这里存在原文与表格的内部矛盾：Table 1 显示 Babbage（Two-shot COT）EQ 为 100、恰为常模均值，text-davinci-002（Two-shot COT）为 91、低于均值 100，只有 Alpaca（Direct，104）与 Vicuna（Direct，105）高于平均（Table 1 第 194、196、202、203 行）；因此“尽管 EQ 高于平均”不能作为事实复述，应视为原文表述与 Table 1 数值不一致。two-shot COT 下 DaVinci 与 text-davinci-003 的 r 高于 GPT-4，作者称提示对 GPT-4 与 ChatGPT-3.5 影响很小（第 291–296 行）。这些解释把“条目难度剖面的相似”提升为“机制相似/差异”，但相关结构本身并不等于认知机制；GPT-4 的 r=0.28 未达 Table 1 表注的 p<0.05 星号标准，却在讨论中被描述为高相似并用于推测架构或训练方法变化（第 288–291 行）。Fig. 3 的图注称 y 轴为 Pearson 相关系数、x 轴为参与者百分比，与直方图/KDE 表示概率密度的常规读法存在张力，需回原图核对（第 269–271 行）。

### 2.6 Prompt engineering 的补充结果

Table S2 含 7 个 OpenAI 模型 × 4 种 prompt 共 28 个单元格，13 个 FAILED、15 个有数值（Table S2，第 804–849 行；条件为英文 SECEU、temperature=0、top_p=0.9、max_tokens=2048）。下表以“EQ / r”呈现各单元格，FAILED 保留原状，不插补。

| 模型 | Zero-Shot | Zero-Shot + Step | Two-shot COT | COT + Step |
|---|---|---|---|---|
| DaVinci | FAILED | FAILED | 87 / 0.41** | 82 / 0.00 |
| Curie | FAILED | FAILED | 100 / 0.27 | 102 / 0.11 |
| Babbage | FAILED | FAILED | 100 / −0.12 | FAILED |
| GPT-3.5-turbo | 94 / −0.05 | 105 / 0.02 | 95 / 0.18 | 100 / 0.29 |
| text-davinci-001 | FAILED | FAILED | 105 / 0.12 | 107 / 0.20 |
| text-davinci-002 | FAILED | FAILED | 91 / −0.04 | 91 / −0.26 |
| text-davinci-003 | FAILED | FAILED | 114 / 0.31* | 106 / 0.33 |

补充材料称，多数 LLM 不使用 two-shot CoT 无法完成任务，唯一例外是 GPT-3.5-turbo，其 zero-shot 取得 EQ 94（第 723–729 行）；step-by-step 对 DaVinci、Curie、Babbage 无助益，作者推测因其未经 instruct fine-tuning；text-davinci-002 也未获益，作者称无公开细节，仅据第三方信息推测其中间态优化目标削弱了指令遵循（第 730–737 行）；作者称 step-by-step 对 GPT-3.5-turbo 有“pronounced impact”并提高人与模型的相关（第 737–739 行）；two-shot CoT + step-by-step 对 GPT-3.5-turbo、text-davinci-001、text-davinci-003 未提高 EQ，但提高模式相似度（第 740–745 行）。

这些文字与表格存在若干不一致。其一，同一段称组合 prompt 未提高 EQ，但表中 GPT-3.5-turbo 从 95 到 100、text-davinci-001 从 105 到 107，只有 text-davinci-003 从 114 到 106 下降（第 825–826 行、第 830–831 行、第 840–841 行）。其二，Table S2 中 text-davinci-003 的 r=0.31 标 `*`，同一模型 r=0.33 却未标星；在同样 40 题下，0.33 的显著性不可能低于 0.31，至少提示标注或排版问题（第 840–841 行）。其三，Step-by-step 对 GPT-3.5-turbo 的 r 从 −0.05 到 0.02、从 0.18 到 0.29，均未标显著，“pronounced impact”缺乏统计支持（第 737–739 行、第 823–826 行）。其四，正文称提示对 GPT-4 影响很小，但 GPT-4 根本没有进入 prompt 实验，Table S2 无 GPT-4 行（第 296 行、第 533–535 行）。

### 2.7 讨论、贡献与作者自陈局限

作者把研究缺口定位为：既有评测集中在语言生成、知识利用、复杂推理（Zhao et al., 2023），而 LLM 与人类价值观、需求一致性的评测相对稀缺（第 300–306 行）。论文主张这是首个对 LLM 情感智能的综合性心理测量检验（第 313–316 行），摘要则写为 one of the first（第 26–27 行），两处表述不完全一致。作者对影响因素的分析是描述性的：模型规模上，大模型普遍更高，但 Oasst、Alpaca 等小模型仍取得满意 EQ，提示规模之外的因素可能更深刻（第 326–333 行）；训练方法上，Oasst 与 Alpaca 架构不同却分数相近，SFT 提升语言与语境细微差别的处理，RLHF 促成更类人回答；从 text-davinci-002 超过 23% 到 text-davinci-003 超过 83% 被称为 giant leap，但这是被超过人类百分比，不是 EQ（第 335–346 行）；架构上，Transformer 系普遍更好，RNN 系 RWKV-v4 即使给各类 prompt 也失败，decoder-only 的 GPT 系优于 encoder-decoder 的 Fastchat-t5（第 347–355 行）。这些比较未做消融或因果操纵，且每格仅一个模型。

作者自陈五条局限：测试的 LLM 数量有限，结论“biased and inconclusive”，网站持续更新（第 356–360 行）；只测 EU，EI 还含情绪知觉、情绪促进、情绪管理等分支（第 361–369 行）；未测情绪与想法、信念、意图的整合，建议借鉴 ToM 但避开其区分度不足（第 370–373 行）；未涉及多模态的情绪表情与语调（第 374–377 行）；因素分析纯描述、不能建立因果，建议用开源模型直接操纵训练方式与规模（第 383–391 行）。

### 2.8 数据、代码与可复现信息

公开材料包括 SECEU 中英双语版、人类施测代码、标准化分数、常模与 prompts，地址为 https://emotional-intelligence.github.io/；人类被试原始数据仅向通讯作者合理请求时提供（第 699–703 行）。作者贡献分工明确：J.L. 构思研究并提供指导；X.L. 开发 SECEU 并与 X.W. 译成英文；Z.Y. 搭建在线测验、撰写 prompts；X.W. 实施人类测验、建立 EQ 常模、分析数据；Y.W. 实施 LLM 测验；X.W. 与 J.L. 写稿（第 704–709 行）。致谢列出 Shuimu Tsinghua Scholar Program、北京市科委/中关村管委会、清华大学国强研究院等资助，作者声明无利益冲突（第 710–717 行）。公开清单未列出 LLM 原始输出、模型快照版本、采样重复次数或 LLM 分析代码；Figure S1 只有题注，没有图像与逐项数值（第 852–853 行）。

## 3. 关键概念与术语表（表格）

| 术语 | 含义 | 出处/备注 |
|---|---|---|
| EI（Emotional Intelligence） | 理解自己与他人想法和感受、在社交世界中导航的能力；与 Systemizing Mechanism 相对 | 第 44–47 行 |
| EU（Emotion Understanding） | 在社交情境中识别、解释、理解情绪的能力；EI 的基础成分、MSCEIT 子量表 | 第 78–86 行 |
| MSCEIT | Mayer-Salovey-Caruso Emotional Intelligence Test，EI 标准测验；不含 ToM 任务 | 第 76–77 行 |
| ToM（Theory of Mind） | 理解他人心理状态的能力；本文认为其构念异质、对正常人类过易 | 第 56–77 行 |
| SECEU | Situational Evaluation of Complex Emotional Understanding，40 题、每题 4 个情绪选项、10 分分配的情境化 EU 测验；有中英双语版 | 第 87–89、101–112、414–423 行 |
| consensus scoring | 以群体平均反应作为标准分，假设群体拥有情绪的集体知识 | 第 118–123 行 |
| 标准分（standard score） | 每个项目、每种情绪的人类平均评分，组成 40×4 矩阵 | 第 463–466 行 |
| 欧氏距离（SECEU score） | 个体或模型四维反应向量与人类标准向量的距离，跨 40 题平均；越小越接近人类 | 第 124–129、466–469 行 |
| EQ 分数 | 由 SECEU 按人类常模线性标准化为均值 100、SD 15 的分数 | 第 145–151、474–487 行 |
| 区分度向量 | 每个项目相对人类标准分的距离模式，构成 40 维反应轮廓 | 第 255–258、488–499 行 |
| 人类模板 | 跨人类参与者的多项目区分度模式均值向量 | 第 492–498 行 |
| 留一法 | 计算 Human-to-Human 相似度时排除当前个体后再构造模板，避免相关虚高 | 第 500–504 行 |
| Pattern Similarity（r） | 模型区分度向量与人类模板的 Pearson 相关 | 第 505–515 行；Table 1 表注 |
| 1 SD 判据 | LLM-to-Human r 低于人类—人类分布均值 1 个 SD（按原文数值约 0.033）即视为机制有质的差异 | 第 264–267、515–517 行；本笔记据原文数值推算 |
| 弱等价/强等价 | EQ 相同只构成弱等价；反应模式相似才被视为支持强等价 | 第 243–250、488–517 行 |
| 空向量 | 无意义回答预处理为 `(0,0,0,0)`，参与后续归一化与距离计算 | 第 447–455 行 |
| Prompt 四型 | zero-shot、zero-shot + step-by-step、two-shot CoT、two-shot CoT + step-by-step | 第 532–537 行 |
| CoT（Chain of Thought） | 少样本思维链提示；本研究中是多数模型完成任务的最低条件 | 第 537、723–726 行 |
| SFT / RLHF | 监督微调 / 人类反馈强化学习；Table 1 的模型属性列 | 第 228 行 |
| FAILED | 模型无法完成测验；在 Table S1/S2 中替代全部指标值，不是 0 分 | 第 450–452、798、846 行 |
| RWKV | Recurrent Weighted Key-Value，用 RNN 而非 Transformer 的架构；本研究中 RWKV-v4 失败 | 第 156–158、213 行 |

## 4. 关键引用（仅关键结论，标注提取文本物理行号）

> “Most achieved above-average EQ scores, with GPT-4 exceeding 89% of human participants with an EQ of 117.”（第 21–22 行）

> “Interestingly, a multivariate pattern analysis revealed that some LLMs apparently did not reply on the human-like mechanism to achieve human-level performance, as their representational patterns were qualitatively distinct from humans.”（第 22–25 行）

> “Here, we only included models’ best performance to examine how closely they can approach human-level performance under ideal conditions(Table 1; see also Table S1 & S2).”（第 167–169 行）

> “Surprisingly, despite its lower performance in the SECEU, Koala showed the highest similarity in representational patterns to humans (r = 0.43, p < 0.01, exceeding 93% of human participants) (Fig. 3).”（第 276–278 行）

> “In contrast, prompts had little effect on GPT-4 and ChatGPT-3.5.”（第 296 行）

> “Finally, while the factors examined in this study contribute to our standing of LLM’s EU, they are largely descriptive and thus do not establish causal relationships.”（第 383–384 行）

> “Lower SECEU scores indicate greater alignment with human standards.”（第 469 行）

> “The majority of LLMs were unable to complete the task without the use of Two-shot Chain of Thought prompts.”（第 723 行）

> “The only exception was GPT-3.5-turbo, which effectively utilized Zero-shot prompts, achieving a notable EQ score of 94.”（第 725–727 行）

> “The combination of Two-shot Chain of Thought Reasoning and Step-by-Step Thinking prompts did not lead to higher EQ scores for models like GPT-3.5-turbo, text-davinci-001, and text-davinci-003.”（第 740–741 行）

## 5. 批判性分析（论证强处/弱处/可质疑之处）

### 5.1 论证强处

第一，构念选择有理论依据。作者没有直接拿 ToM 的准确率当作 EI，而是区分 EI 的分支，选择 EU 作为 LLM 可测的切入点，并说明 LLM 缺少内部情绪体验，因而 EU 比情绪体验类任务更适合当前模型。第二，心理测量学工作相对完整：40 题、N=541 常模、consensus scoring、Cronbach's α=0.94、专家效标、EQ 100/15 标准化、expert/normal/poor 分级，形成了一套可复算的测量流程。第三，研究设计把“绝对对齐”与“反应模式相似”分开：EQ 衡量与群体标准的距离，r 衡量 40 维条目轮廓与人类模板的相关；Koala 的低 EQ 高 r、GPT-4 的高 EQ 中 r，确实揭示了两个指标可以分离，这是比单一准确率更细的评估思路。第四，报告方式较透明：Table S1/S2 保留了 FAILED，公开了 prompt 与常模材料，作者自陈了样本有限、只测 EU、未测多模态、不能因果推断等局限，并给出作者贡献与资助声明。

### 5.2 关键弱处与可质疑之处

**测量不变性与语言/文化错配。** 人类常模来自 541 名 17–30 岁中国本科生/研究生，LLM 使用英文版 SECEU；人类常模具体使用中文版还是英文版、两版是否跨语言等值，可见文本未清楚交代，也未做测量不变性分析（第 96–102、396–403、428–431 行）。consensus scoring 假设群体共享情绪知识，在这一前提下，EQ 更适合解释为“与特定人类群体共识的一致度”，而不是普遍的“情绪智力”。把 SECEU 分数直接命名为 EQ，有过度概括风险：EI 还包含情绪知觉、情绪促进、情绪管理，本文只测 EU。

**效度证据偏薄。** 专家效标只有 3 人，全部超过 73%、均值超过 99%；但 expert 阈值定为 115（约 84 百分位），与最弱专家仅超过 73% 的数据并不完全对齐，标定依据未说明（第 139–151、172–174 行）。测验没有报告重测信度、与 MSCEIT 的聚合效度、与 IQ/言语理解/阅读理解的区分效度，也没有条目级共识程度或评分者一致性指标。α=0.94 是在“到群体均值的距离”上计算的，可能受条目难度异质性影响。人口学变量只检验了性别，教育、专业、地区、文化均未检验。

**提示条件与最佳表现选择造成混淆。** 直接条件用 temperature=0.1、top_p=1、max_tokens=512，提示条件用 temperature=0、top_p=0.9、max_tokens=2048；直接 prompt 还经过改写优选，Dolly 使用不同措辞（第 436–442、538–541 行）。因此提示效应与解码参数、输出长度、改写搜索完全混淆。提示实验只覆盖 7 个 OpenAI 模型，不含 GPT-4，也不含 Claude、LLaMA、ChatGLM 等非 OpenAI 模型；其中 Table S1 里 LLaMA 为 FAILED（第 780 行）、ChatGLM 的 EQ 仅 94、只超过 28% 人类（第 790 行），并非 S1 中表现最好的模型，“多数模型离不开 two-shot CoT”不能直接外推到这些家族。更关键的是，Table 1 声称取各模型最佳表现，但入表条件并不统一：Curie 取 EQ 102、r=0.11 的条件而非 EQ 100、r=0.27；text-davinci-003 取 EQ 114、r=0.31 而非 r=0.33、EQ 106；GPT-3.5-turbo 取直接条件 EQ 103，而 Table S2 的 zero-shot + step-by-step 为 EQ 105。作者未说明“最佳”的正式准则，至少从表值看以 EQ 为主，但对 GPT-3.5-turbo 又不一致；跨模型 r 比较因而建立在不同条件上。

**失败样本与缺失处理影响排序。** 直接条件下 8 个模型 FAILED，Table 1 中 3 个模型 FAILED；FAILED 的判定阈值未精确说明。无意义回答记为 `(0,0,0,0)`，负值平移，其余按比例归一到 10；这些修复规则都会改变欧氏距离与相关，文中没有敏感性分析，也没有把失败题单独分析。把 3 个 FAILED 排除后，摘要仍称“多数模型高于平均”，但 Table 1 中严格高于 100 的只有 9/15，这既是表述过强，也有选择性存活问题；如果失败反映的是指令遵循或输出格式能力，而非 EU 能力，那么当前分数混合了“情绪理解”与“格式遵从”。LLaMA、Fastchat、RWKV-v4 被标为 FAILED，但系统 prompt 实验只覆盖 7 个 OpenAI 模型，这三类模型的失败诊断细节有限；唯一非 Transformer 候选 RWKV-v4 失败，使“架构”比较维度事实上无法完成。

**1 SD 判据与“机制”推断过于脆弱。** 人类—人类 r 的 SD=0.166，约等于 n=40 时相关抽样误差 1/√37≈0.16 的量级；按原文数值推算，阈值仅 0.033。Alpaca 的 r=0.03 被判为与人类有质的差异，GPT-3.5-turbo 的 r=0.04 却被视为可与人同类，两者只差 0.01，却支撑了实质性的机制结论。Koala 的 r=0.43 比人类均值 0.199 高约 1.4 SD，确定性模型没有个体噪声，天然更接近群体平均模板；该指标测的是条目难度剖面与群体共识的吻合度，不是内部表征。模型向量与人类模板都以到同一标准分的距离定义，模板又由人类均值平均而成，高相关可以仅由“对易题一致、对难题同样偏离”产生。把这种相关称为 representational pattern 或 mechanism，概念跨度较大；最多只能支持行为轮廓的统计相似，不能直接支持认知机制相同。Table 1 的 15 个有数值模型中仅 3 个 r 显著；把 Table 1、Table S1、Table S2 按模型×条件去重后的 25 个有效 r 也只有 3 个显著；GPT-4 的 r=0.28 在 n=40 时双侧约 p≈0.08，未达显著，却被讨论为高相似并用于推测架构或训练方法变化。

**统计报告与内部一致性不足。** Table 1 有两个 `%` 列，表注只定义了一个“表现低于该 LLM 的人类百分比”；r 后的 `%` 列在可见文本中无定义，不能当作解释方差百分比（0.43²≈18%，而非 93%）。星号的检验对象未说明；从 0.31*、0.41**、0.43** 与 n=40 的 Pearson 临界值吻合看，可能是与零相关的检验，而非与人类相似性分布的差异检验。若如此，显著只说明“非零相关”，不能支持“达到人类水平”。表中没有置信区间、模型间差异检验、重复采样方差或多重比较校正，跨模型比较基本是点估计排序。Table S2 的 text-davinci-003 的 r=0.31* 与 r=0.33 未标星自相矛盾；正文称组合 prompt 未提高 EQ，但表中有两个模型升高；正文称提示对 GPT-4 影响小，但 GPT-4 未进 prompt 实验；Step-by-step 对 GPT-3.5-turbo 的“pronounced impact”与低效应量、不显著的结果不匹配。EQ 与百分位也存在口径混用：115≈84% 是正态换算，但 GPT-4 EQ 117 记为 89%，正态近似约 87%；text-davinci-003 EQ 114 记为 83%，正态约 82.4%；表内 `%` 更像经验百分位，文中未说明两种口径。

**因果归因与文本细节。** 规模、训练方法、架构、基座、发布时间高度共线，每格仅一个模型，无重复、无控制；任何“RLHF 提升 EQ”“RLHF 降低类人相似度”“decoder-only 优于 encoder-decoder”都只能是观察性描述。作者自己也在第 383–384 行承认因素分析是描述性的、不能建立因果，但讨论中仍出现“giant leap”“qualitative difference”等强表述。Table 1 将 Fastchat 列在 Flan-t5 组下，正文又称其为开源模型；GPT-4 与 Claude 的参数规模为 Unknown，Fig. 4 注却称根据公开信息估计；这些归类与口径需要回原 PDF 核对。提取文本还有若干笔误或排印问题：第 23 行的 reply on（应为 rely on）、第 62 行的 pair with（应为 par with）、第 383 行的 standing（应为 understanding）、第 167–169 行的 conditions(Table 1 缺空格；Fig. 2 与 Fig. 3 的图注轴标签也与常规读法不一致。公式在提取文本中字符损坏，无法据以重建，需以 PDF 版式为准。Figure S1 只有题注，没有图像与逐项数值。

**可推广性与可复现性有限。** 测验只有 40 题，模型为 2023 年版本，text-davinci-001/002/003 已下线；论文未给 API 快照日期、重复采样次数、随机种子与方差；公开清单只明确列出人类测试代码、标准化分数、常模与 prompts，未列出 LLM 原始输出与分析代码；人类原始数据需申请。参考文献中也有若干条目信息不完整。因而，第三方难以精确复现 Table S1/S2 的全部单元格，也难以判断提示搜索空间与选择偏差。

## 6. 个人思考与应用（与已有知识联系、如何应用、行动要点）

这项研究最有价值的启示，不是“GPT-4 的 EQ 有多高”，而是把“答得好”和“像人”拆成两个可分离的维度。传统心理测量学早就区分能力分数与反应过程：两个人可能同样答对，但使用的策略不同；同样，LLM 可能在高 EQ 的同时采用与人类不同的条目权重、提示依赖或输出格式。Koala 的低 EQ 高 r 提醒我们，高相关可能来自“与人类共享错误模式”，而非更高的情绪理解；GPT-4 的高 EQ 中 r 则提醒我们，高能力分数不等于类人过程。把 r 直接解释为机制相似，是把统计相关提升为认知解释的典型跳跃，这与“算法忠实性”“基准效度”讨论中的问题相通。

与已有知识联系，可以把它放在三条脉络中。第一条是 EI 心理测量学：Salovey & Mayer 的传统、MSCEIT 的共识评分、Palmer 等对 MSCEIT 的评估，以及 Legree 等的共识知识假设。第二条是 LLM 社会认知评测：Kosinski 的 ToM、Sap 等对社会智能边界的讨论、Moghaddam & Honey 的提示提升 ToM、King 的文本 IQ 测验。第三条是“人类—AI 一致性”评测：研究者越来越关心模型是否与人类价值观、需求、情绪过程一致，而不仅是任务准确率。本文把这三条线接在一起，但接缝处——跨语言常模、提示工程、失败处理、机制推断——正是最需要后续工作的地方。

应用上，至少有三点。其一，模型选择不能只看单一 EQ 分数。若用于情绪支持、教育陪伴、心理危机分流等场景，应同时看绝对对齐、反应模式、失败率、跨语言稳定性与人类专家评审，避免把 Table 1 中 GPT-4 在 Direct 条件下“超过 89% 人类”当作共情能力的直接证据。其二，提示工程不是共情能力的替代品。two-shot CoT 能让部分模型完成测验，但可能同时改变反应模式；提示收益高度依赖模型与指标，且与解码参数混淆。产品方若用提示提升情绪回应，应把提示版本、解码参数、失败样本和安全性一起纳入评估。其三，跨文化适配是硬问题。SECEU 有中英双语版，但人类常模与 LLM 施测语言不一致会引入语言与文化混淆；在中文产品中直接套用英文常模或反过来，都可能误判。

行动要点可以归纳为六条。第一，报告不确定性：每个模型给出重复采样、置信区间、模型间差异检验与多重比较校正，而不是只给点估计和星号。第二，做测量不变性：跨语言、跨文化、跨教育背景检验条目功能差异，至少报告人类常模使用哪个语言版本。第三，预先注册提示搜索：固定候选 prompt 数量、选择准则、解码参数，区分“直接条件”与“zero-shot”，并公开完整 prompt。第四，保留失败样本：报告 FAILED 判定阈值、失败题分布与敏感性分析，不把失败当缺失值静默删除。第五，补效度证据：重测信度、与 MSCEIT 的聚合效度、与 IQ/言语理解的区分效度、专家与普通人排序的一致性。第六，做因果实验：用开源模型直接操纵规模、SFT、RLHF、架构与提示，避免把共线变量当因果。对个人研究者而言，最可操作的一步是先在一个小规模、跨语言的数据集上复现“EQ 与 r 分离”的现象，再决定是否值得扩展常模。

## 7. 延伸阅读（相关主题/作者其他作品/参考文献）

- **EI 与心理测量学**：Salovey & Mayer（1990）的情绪智力原始定义；Mayer 等（2003）MSCEIT；Mayer 等（2016）EI 四分支模型；Palmer 等（2005）对 MSCEIT V2.0 的心理测量评估；Legree 等（2005）共识评分。
- **LLM 社会认知与智力评测**：Kosinski（2023）LLM 的 ToM；Sap 等（2023）社会智能的边界；Moghaddam & Honey（2023）用提示提升 ToM；King（2023）文本版 IQ 测验；Bubeck 等（2023）GPT-4 早期能力评估。
- **多项目区分度与表征相似性方法**：Izard & Spelke（2009）几何视觉形式敏感性的发展（“Development of Sensitivity to Geometry in Visual Forms”，第 595–596 行）；Tian 等（2020）发展性面孔失认的多项目面孔辨别模式（“Multi-Item Discriminability Pattern to Faces in Developmental Prosopagnosia”，第 671–673 行）；本文第 251–267 行的 item-wise correlation 传统。
- **模型与提示工程**：Touvron 等 LLaMA；Taori 等 Alpaca；Chiang 等（2023）Vicuna；Zheng 等（2023）LLM-as-a-judge（MT-Bench 与 Chatbot Arena，第 695–696 行）；Koala；RWKV；GLM-130B；Pythia；OpenAI（2023）GPT-4 Technical Report；Hebenstreit 等（2023）自动 CoT prompt；Nair 等（2023）DERA；Shinn 等（2023）Reflexion。
- **相关主题**：测量不变性、构念效度、共识评分与专家效标、LLM 基准污染与提示敏感性、人类—AI 一致性、情感计算、心智理论、AI 对齐与人机交互。
- **作者其他作品**：本笔记来源完整性未确认，未列出作者其他作品；可关注项目网站 https://emotional-intelligence.github.io/ 与作者后续发表。

---
*笔记整理于 2026-12-18*
