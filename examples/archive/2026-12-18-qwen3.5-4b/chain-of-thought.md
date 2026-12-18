---
title: "《Chain of Thought Prompting Elicits Reasoning in Large Language Models》深度精读笔记"
aliases: ["CoT Prompting", "思维链提示"]
author: "Jason Wei, Xuezhi Wang, Dale Schuurmans, Maarten Bosma, Ed Chi, Quoc Le, Denny Zhou"
year: 2022
type: "paper"
url: "https://arxiv.org/abs/2201.11903v2"
tags: ["精读", "论文"]
created: 2026-12-18
status: "自动质检未通过，已抽查"
---

# Chain of Thought Prompting Elicits Reasoning in Large Language Models

Jason Wei, Xuezhi Wang, Dale Schuurmans, Maarten Bosma, Ed Chi, Quoc Le, Denny Zhou（2022） · [arXiv:2201.11903v2](https://arxiv.org/abs/2201.11903v2) · [示例与运行方法](README.md)

> **2026-12-18 实测** · DeepRead 0.9.0 · 本地 Qwen3.5-4B（Q4_K_M） · 精读 1829.447 秒 · 自动质检未通过
>
> 下方是模型生成笔记的节选。核对记录和运行数据由整理者另列，未计入原始质检。

## 原文核对

**58.1% 用了外部计算器。** [第 2 页表 1](https://arxiv.org/pdf/2201.11903v2#page=2)的表注写明 “chain of thought prompting results here use an external calculator.”（输入第 124 行）。[第 4 页表 3](https://arxiv.org/pdf/2201.11903v2#page=4)与[第 17 页表 12](https://arxiv.org/pdf/2201.11903v2#page=17)可交叉核对。下表取 GSM8K 准确率，LaMDA 列的是均值。

| 模型 | 标准提示 | 思维链 | 思维链 + 外部计算器 |
| --- | ---: | ---: | ---: |
| PaLM 540B | 17.9% | 56.5% | 58.1% |
| LaMDA 137B | 6.3% | 14.8% | 19.5% |

原稿把 14.8% 到 19.5% 的变化归给了思维链。两组都用了思维链，后者另加计算器。[错误分析](https://arxiv.org/pdf/2201.11903v2#page=14)的样本是 LaMDA 137B 在 GSM8K 上答错的 50 题，其中 46% 的推理接近正确，54% 有较大的语义或连贯性问题。

## 1. 概述

研究提出通过少样本提示（Few-shot prompting）引入“思维链”示例，引导模型显式生成解题步骤。此外，外部计算器的引入虽能修正部分计算错误，但无法完全消除符号映射或步骤缺失等深层逻辑缺陷。

## 2. 结构拆解

研究进一步聚焦于 GSM8K 数学推理数据集，分析 LaMDA 137B 模型生成的正确与错误思维链，并引入外部 Python 计算器进行验证。

为了验证鲁棒性，研究测试了 GPT-3 及不同少样本数量下的表现。证据表明，CoT 对 137B LM 和 GPT-3 均有效，且在复杂任务上优势明显。然而，在简单任务上，CoT 与仅输出方程变体的差距缩小，且格式敏感可能导致保守估计。

## 3. 关键概念与术语表

| 术语 | 定义/说明 |
| :--- | :--- |
| **Chain of Thought (CoT)** | 一种提示工程方法，通过提供示例引导模型生成中间推理步骤。 |
| **GSM8K** | 一个包含多步数学问题的基准测试数据集。 |
| **Few-shot prompting** | 少样本提示，通过提供少量示例来指导模型行为。 |
| **External Calculator** | 外部 Python 计算器，用于验证模型生成的方程计算结果。 |
| **Step Omission** | 步骤缺失，模型跳过了必要的推理中间环节。 |

## 4. 关键引用

> “Chain of Thought Prompting Elicits Reasoning in Large Language Models”（原文第 1 行）

## 5. 批判性分析

关于外部计算器的使用，虽然提升了性能，但无法解决符号映射和步骤缺失等根本逻辑问题，且格式敏感可能导致保守估计。

## 6. 个人思考与应用

本研究将思维链提示视为一种低成本提升大模型推理能力的有效手段，适用于需要多步推导的场景。在实际应用中，应优先在大规模模型上测试 CoT 效果，并谨慎使用外部工具验证计算结果。需注意，CoT 并非万能，对于简单任务或格式敏感的任务，其优势可能不明显。未来工作可关注如何减少小模型上的逻辑错误，以及探索无需外部计算器的内部修正机制。

## 7. 延伸阅读

- 相关主题：提示工程优化、大模型推理能力增强、少样本学习。
- [同批精读 · 大语言模型的情绪智力](emotional-intelligence.md)

原论文采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。本文为中文阅读笔记，含节选及另行整理的对照表。

---

## 运行记录

| 项目 | 实测信息 |
| --- | --- |
| 来源 | 24 页 PDF，逐页提取文本。输入 2,276 行，分块行号为 1–482、483–970、971–1348、1349–1927、1928–2276 |
| 宿主 | Linux x64 CPU · Node.js v24.24.0 · DeepRead 0.9.0 CLI 文件适配器 → Core → 自建本地托管接口 |
| 配置 | `unsloth/Qwen3.5-4B-GGUF/Qwen3.5-4B-Q4_K_M.gguf` |
| 加载结果 | `Qwen3.5-4B`（GGUF 元数据） · `node-llama-cpp@3.22.4` · 权重 SHA-256 前 12 位 `00fe7986ff5f`。无云端返回 ID |
| 获取与提取 | 09:23:28.705–09:23:31.429，获取 2.594 秒，提取与写入 0.130 秒 |
| 精读 | 09:52:09.228–10:22:38.675，从打开本地输入至结果写入，共 1829.447 秒 |
| 合计 | **1832.171 秒**。北京时间，分项相加，不含排队、安装、加载模型或事后抽查 |
| 调用 | 8 次，含 5 次分块阅读、1 次合稿、2 次核验。此前在第 2 块中断过一次，09:52 从头重跑。表内只统计完整的一次，未复用中断时的生成内容 |
| 返回值 | `completed` · `sourceStatus=complete` · `coverageComplete=true` · `qualityPassed=false` · `citationVerification=verified` |
| 运行 ID | `95d51346-d1bb-4cfa-b81e-845716fe4d72` |

**原稿质检未通过。** 未通过的检查项为 `coverage, citationsReal`。第一组核验把两句肯定评语写进了问题列表，第二组没有返回分块核验记录。引文行号检查只验证了题名。以下是程序对原稿的提示。

- No issues found.
- All citations verified against original text.
- 原文核验未逐一覆盖全部分块
- 引用无法与笔记、原文摘录及分块行号对应

**公开版处理。** 署名按 v2 首页的七位作者列出。补充原文链接、核对表与运行数据，简化标题。保留原稿中的段落、句子及术语释义，删去计算器归因错误、过度概括、错位行号、残缺文献和术语表的行号列。第 4 节对照输入第 1 行核实，摘录仅为标题。

<details>
<summary>本地输入与原始返回笔记的 SHA-256</summary>

- 输入文本（UTF-8） `721f980b54ae1556b7b706b82ceed17d1f7060542f8d0a9b23a23aac65e813f9`
- 修改前的 `result.note`（UTF-8） `789dfbe6669d654bbf5c52c762b17ce071e74f4eed01c4aac5edb4c3ce681313`

</details>
