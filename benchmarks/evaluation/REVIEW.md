# 生成离线人工复核页

解压同一次或已对齐的公开语料实跑结果，每个输入目录应直接包含 `run.json`、`receipts.json` 和各样本 JSON。下面的命令只读取本地文件，输出文件必须尚不存在。

```sh
node benchmarks/evaluation/review.cjs paired.html quality-baseline quality-managed
node benchmarks/evaluation/review.cjs direct.html quality-direct
```

保留生成的原始页面。浏览器打开 HTML 后，逐篇对照原文完成事实和结论判断，再确认整篇。离开前导出进度，下次用同一页导入。浏览器本地存储可能被禁用或清理，请以导出的 JSON 为准。请勿提交人工记录、个人信息或含私有资料的页面。

```sh
node benchmarks/evaluation/review.cjs paired-progress.json paired.html quality-baseline quality-managed
node benchmarks/evaluation/review.cjs direct-progress.json direct.html quality-direct
```

复算时按输入目录顺序输出独立报告。页面随机排列成对笔记，遮蔽头部状态、版本及生成日期，保留正文风格。不会根据运行时分数推荐答案。缺单边结果时跳过该对并提示，跨批次或变更过的笔记不能直接套用。草稿不计入已复核样本。

为便于阅读，页面会将可完整解码的单行 JSON 笔记模板还原为多行，再遮蔽头部和日期。哈希、运行时结果和引文评分始终以原始交付为准。

工具检查语料、来源回执、笔记哈希、宿主、模型名和设置。相同模型别名仍可能指向不同修订。尚未完成的复核、缺失的模型修订号和未配对样本都应如实披露。用量和运行时检查与语义评审分开解读。详见[复核规则](../quality/README.md)。
