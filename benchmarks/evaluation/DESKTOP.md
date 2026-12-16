# Desktop 本地文本验收

验证 DSH Desktop 的托管路径时，记录桌面版本、候选 tarball 的 SHA-256 和安装后文件树的 SHA-256。只使用独立的测试 profile 和公开样本。按宿主支持的方式初始化 profile，退出应用后使用 Desktop 自带的插件管理器安装候选包。在该 profile 的 DeepRead 配置中启用 `coreLocalText: true`，将输出限定在工作目录下的 `./output`，关闭读取缓存和续读。

1. 将 `tests/fixtures/e2e/source.md` 按原始字节复制到空工作目录下的 `input.md`。在桌面界面选择该目录，使用官方托管模型。记录实际的权限提示、授权范围及选择。如果沿用了已有授权，请单列这一点。
2. 新建专用会话，要求以 `input="./input.md"`、`type="auto"`、`options={"lengthMode":"concise","minWords":1}` 调用一次 `deep_read_summarize`。请主代理将返回的 `note` 用 `write` 原样新建到 `filePath`，再用 `read` 从第一行完整回读一次。保留质量提示。
3. 选取**仅本次**会话的完整日志。日志应位于对应的 `session-…` 目录内。可直接使用宿主默认的 `.jsonl.zstd` 文件，也可以使用未压缩的 JSONL。日志缺失、截断、格式不兼容或包含其他任务的会话均不作为通过证据。

```sh
node benchmarks/evaluation/desktop.cjs <测试工作目录> <本次会话JSONL路径>
```

默认命令要求会话使用 `deepseek-official`。若单独测试桌面登录账号通道，在两个路径前加上 `--account`，只接受 `deepseek-account`。请按测试时选定的通道核对，分开记录两种回执，不能相互替代。`requestedProvider` 记录会话请求的通道，无法据此推断后端模型修订号。

读取压缩日志需要 Node 提供 `zstdDecompressSync`，可用 Node 24 执行。无需更改宿主的会话存储设置。检查器在内存中拼接所有压缩帧，解压前后各限 32 MiB。回执的 `storedJournalSha256` 对应磁盘文件，`journalSha256` 对应完整 JSONL。若提示 `zstd_unavailable`，请换用支持该函数的 Node 版本。

检查器只读指定的测试输入、输出、日志和仓库内公开样本。它校验单一会话内的调用顺序、成功回执、托管路由、来源、质量门槛、引文行号和回读内容。换行符和末尾一个换行按现有 smoke 规则归一化。正常退出只证明这份日志与落盘结果相符。

**另外核对**实际 GUI 授权、Desktop 版本、安装文件与候选一致性，以及退出测试实例后原 profile 和插件的状态。检查器将前三项保留为 `pending`。应将界面观察和安装、恢复记录与结果一起保存。请勿将个人日志、配置、凭据或未经脱敏的记录提交到仓库。
