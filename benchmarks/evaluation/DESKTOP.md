# Desktop 本地文本验收

验证 DSH Desktop 的托管路径时，记录桌面版本、候选 tarball 的 SHA-256 和安装后文件树的 SHA-256。只使用独立的测试 profile 和公开样本。按宿主支持的方式初始化 profile，退出应用后使用 Desktop 自带的插件管理器安装候选包。在该 profile 的 DeepRead 配置中启用 `coreLocalText: true`，将输出限定在工作目录下的 `./output`，关闭读取缓存和续读。

1. 将 `tests/fixtures/e2e/source.md` 按原始字节复制到空工作目录下的 `input.md`。在桌面界面选择该目录，使用官方托管模型。记录实际的权限提示、授权范围及选择。如果沿用了已有授权，请单列这一点。
2. 新建专用会话，要求以 `input="./input.md"`、`type="auto"`、`options={"lengthMode":"concise","minWords":1}` 调用一次 `deep_read_summarize`。请主代理将返回的 `note` 用 `write` 原样新建到 `filePath`，再用 `read` 从第一行完整回读一次。保留质量提示。
3. 选取**仅本次**会话的完整 JSONL 日志。日志应位于对应的 `session-…` 目录内。使用以下命令在本地核对。日志缺失、压缩、格式不兼容或包含其他任务的会话均不作为此检查的通过证据。

```sh
node benchmarks/evaluation/desktop.cjs <测试工作目录> <本次会话JSONL路径>
```

检查器只读指定的测试输入、输出、日志和仓库内公开样本。它校验单一会话内的调用顺序、成功回执、托管路由、来源、质量门槛、引文行号和回读内容。换行符和末尾一个换行按现有 smoke 规则归一化。正常退出只证明这份日志与落盘结果相符。

**另外核对**实际 GUI 授权、Desktop 版本、安装文件与候选一致性，以及退出测试实例后原 profile 和插件的状态。检查器将前三项保留为 `pending`。应将界面观察和安装、恢复记录与结果一起保存。请勿将个人日志、配置、凭据或未经脱敏的记录提交到仓库。
