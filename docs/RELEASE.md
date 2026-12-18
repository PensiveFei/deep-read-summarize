# Release 模板

发布新版本时，把下面内容填好贴到 GitHub Releases 的 Release Notes 里。
不要直接抄 commit message（"fix bug"、"update deps" 没人看得懂），要写**结果**：修了什么场景的问题、新增能力解决什么需求、升级要不要改配置。

---

## vX.Y.Z（版本号规则：主版本=不兼容变更，次版本=新功能，修订号=修复）

**锁定的 DeepSeek Harness 版本**：`<版本号或 commit>`
**兼容性变化**：<有破坏性变更？是否影响已有配置？能否回退？>

### 新增

- <新功能，说明解决什么需求>
- ...

### 修复

- <修复了什么场景下的问题>
- ...

### 升级提醒

- <升级后要不要改配置 / 输入格式 / 输出路径>
- ...

### 已知问题

- <未解决的问题或限制>
- ...

### 贡献者与致谢

- @<GitHub 用户名>：<代码、报告、复现、复测或文档等具体贡献>（<对应 Issue/PR 的完整链接>）。
- <没有外部贡献时如实说明；需要匿名时按贡献者意愿记录，不猜测真实姓名或邮箱。>

**归属清单（维护者发布前后各核对一次）**：

- [ ] 对照已合并 PR、已解决 Issue 和复测记录，核对用户名与贡献，保留作者/共同作者信息。
- [ ] 在目标版本的 **CHANGELOG.md 小节**中填好致谢；`npm run release` 从该小节原样生成 Notes，仅修改此模板不会进入发布说明。
- [ ] GitHub Generate release notes 可用 `.github/release.yml` 分类并列出 PR 作者；人工补齐报告者和复测者，不覆盖已有署名。
- [ ] 发布后核对公开 Release 的用户名、贡献说明和来源链接；遗漏时补记，保留原有说明、资产和 tag。
- [ ] 按 [贡献指南](../CONTRIBUTING.md) 在相关讨论中说明结果并及时致谢；敏感报告先确认披露范围。

---

## Core v1 候选验收与回退

候选功能以 [中文 README](../README.md#本地文本精读与-node-cli) 和 [English README](../README.en.md#local-text-reading-and-the-node-cli) 中的共同本地文本范围为准。DSH 负责会话、文件权限和主代理交付，Model Provider 负责精读调用。两个维度可以独立替换。

### 固定候选与放行记录

1. 一起定稿源码、文档和目标包版本。记录提交 SHA、`npm pack --json` 清单、tarball SHA-256、Node 和包管理器版本。未提交工作区记录基线提交和文件快照哈希，供本地预验。源码、文档、包版本或归档字节变化后，在新候选上重新采证。
2. 记录 [CI 矩阵](../.github/workflows/ci.yml) 的七个作业。Ubuntu 上有 Node 18、20、22、24 四组，另有 Ubuntu、macOS 和 Windows 上的 Node 20 跨平台组。记录作业链接和 Node 22 的隔离覆盖率。对应的本地执行可提前定位问题，在放行记录中保留各自的执行环境。
3. 记录两处离线回归和双轴替换。错行引文须在运行时与离线评测都报告 `mismatch`，等长但字节不同的 ASR 缓存须使检查命令退出 1。宿主轴固定回放 Provider 比较 DSH 与 CLI。Provider 轴固定 DSH、来源快照和选项，分别装配托管与直连。详细用例见 [适配器矩阵测试](../tests/adapter-matrix.test.js)。
4. 对同一候选包实跑 DSH 托管、DSH 直连 DeepSeek 和 Node CLI 直连 DeepSeek。手动选择 [E2E 工作流](../.github/workflows/e2e-dsh.yml) 的 `v1`，或在具备凭据和授权的环境中执行 `node benchmarks/evaluation/live-smoke.cjs --live`。每条通过记录须绑定宿主版本、调用或会话、包和输入哈希、所选 Provider 与可取得的实际模型信息、期望物理行号、`qualityPassed=true`、笔记和交付回执。旧装配检查使用同一工作流的 `legacy` 选项。
5. 按 [16 样本质量基准](../benchmarks/quality/README.md) 准备来源和复核表。记录完成样本数、事实覆盖和引文的实际分母、已审结论中无依据的条数、未复核项、可取得的用量及耗时。两版对照要求相同语料、已运行样本、固定模型身份、宿主和设置，并完成两类人工复核。比较条件不足时填写待比对及缺项。

放行记录随候选独立留存，包含各项证据的路径或运行链接。缺少凭据、授权或实际通过记录的组合保持待验。七项 CI、确定性契约、两处回归和三条真实组合证据齐备后，才能放行 Core v1 首版。

### 组合回退

- DSH 将受信 profile 的 `coreLocalText` 设为 `false` 并重启该 profile。使用原来的工具名、`input`、`type` 和 `options` 复测一份本地文本，核对已恢复兼容 workflow，且插件未发出新的直连请求。继续由主代理写入和确认文件。
- 仅停用 DSH 直连时，从该 profile 移除直连配置。若已验的托管路线适用，可显式设为 `true` 后复测。需要回到兼容 workflow 时设为 `false`。
- CLI 停止调用受影响的组合。复测时使用新路径，或让同名冲突和读取、模型错误走失败路径，检查退出状态、stderr 和原文件。只有确实要替换原文件时才传 `--overwrite`。已交付但质量需复核的笔记会带质量提示。
- 需要撤回实现时按依赖逆序撤回受影响的变更。保留独立通过的引文和 ASR 回归修复，用已验证的旧配置和候选记录复测。来源、模型或缓存版本变化时按各自校验规则复核。

## npm 发布流程

### 首选：`npm run release`（自动化，2026-10-19 起）

```bash
# 1. 先在 CHANGELOG.md 顶部写好这一版的小节，日期必须是今天：
#      ## [X.Y.Z] — YYYY-MM-DD
# 2. 看计划（不做任何写操作）
npm run release
# 3. 真发
npm run release -- --yes            # 或 --minor / --major / --version X.Y.Z
```

脚本逐条校验：工作区干净（**只允许 `CHANGELOG.md` 未提交**，它会并进发布 commit）、在 `main`、与 `origin/main` 一致、CHANGELOG 里已有目标版本**且日期等于今天**、`docs/RELEASE.md` 与本地/远端 tag 都没有该版本。

然后依次：跑门禁 → bump `package.json` → 更新版本表 → commit → tag → push → dispatch（**先 dry-run 再真发**）→ **只认日志里的 `+ 包名@版本`** → 用 npm 同字节建 Release。

发布说明从 CHANGELOG 对应小节**原样生成**，不再手写，因此说明与变更日志不会各说一套。

它存在的理由：手工流程曾踩过三次坑 —— 发布日期写错两次（0.3.12、0.3.16）、`docs/RELEASE.md` 没更新导致 publish 被 tag 校验拦下一次（0.3.13）。

### 手工路径（脚本不可用时）：npm Trusted Publishing（OIDC，无 token、无 OTP）

```yaml
.github/workflows/publish.yml  ←  手动 dispatch（首选，可靠）/ Release 被发布 / 历史 tag 补发
```

凭据由 GitHub OIDC 在运行时现场换取，仓库里不存任何 npm token，也不会触发 npm 的 2FA 提示。

```bash
# 1. 本地全绿
npm run lint && npm test && npm run test:node && npm run validate

# 2. 打 tag 并推送（publish.yml 只接受 tag ref）
git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z

# 3. 触发发布：手动 dispatch（可靠）。先干跑一次也行：加 -f dry_run=true
gh workflow run publish.yml --ref main -f publish_ref=refs/tags/vX.Y.Z
gh run watch

# 4. 建 Release（记录用；见下方「别把建 Release 当主路径」）
gh release create vX.Y.Z --title "vX.Y.Z" --notes-file <notes 文件> <从 npm 拉回的 tgz>
```

> ⚠️ **别把「建 Release」当发布主路径**：`release: published` 事件的投递**不稳**
> （实测：同一天里，给一个历史 tag 补建 Release 没触发，另一个又正常触发）。
> Release 仍然要建——用户看的是它——但**发布动作交给第 3 步的 dispatch**。
> 两条都跑时 workflow 是幂等的：第二次会跳过发布步骤并留一条 warning，不会变红。

**怎么算发成功了（判据，2026-09-24 实测）**：

1. **只看运行日志**：出现 `+ deep-read-summarize@X.Y.Z` 与 `Signed provenance statement`
   （另有一条 sigstore 透明日志链接）。
2. **不要用 `npm view` 的即时结果判断**：registry 要 **1–2 分钟**才对外可见，
   当场查必然是 **E404**、看着像失败（实测 t+40s 仍是 404，t+120s 才可见）。
3. **`--dry-run` 全绿不等于发布成功**：npm 的 OIDC 换票失败会被 CLI 静默吞掉，
   真正的校验发生在写 registry 的那一刻（未配 Trusted Publisher 时报 404）。
4. 最后再 `npm view deep-read-summarize dist-tags --json --prefer-online` 复核 `latest`。

**发完别忘了**：用 `npm pack <包>@<版本>` 拉回 registry 那一份字节，挂成 Release 资产
（本地构建的 tarball 与 CI 的不保证同字节），并把 SHA-256 写进 release notes。

**前置（每个包一次性，只能在网页上配）**：
`https://www.npmjs.com/package/<包名>/access` → Trusted Publishers → Add，填
Provider `GitHub Actions` / Organization or user `PensiveFei` / Repository `deep-read-summarize` /
Workflow filename `publish.yml` / Environment 留空。

**历史 tag 里没有这个 workflow 时**（workflow 定义从 main 取，包内容从 tag 取）：

```bash
gh workflow run publish.yml --ref main -f publish_ref=refs/tags/vX.Y.Z
gh run watch
```

### 回退：本地发布（需要交互式 2FA）

> ⚠️ 2026-07 起 npm 已限制「绕过 2FA 的 granular access token」用于**直接发布**，
> 所以本地发布只能靠交互式 OTP —— 不再有「建个长期 token 一劳永逸」这条路。

```bash
cd <项目目录>
npm run lint && npm test && npm run test:node && npm run validate   # 先本地全绿
npm publish --otp=<6位码>                                            # prepublishOnly 自动跑门禁
npm view deep-read-summarize --prefer-online                         # 验证线上（首次查询可能索引延迟）
```

- 本沙箱环境 npm 默认缓存目录可能被拒（EPERM），用 `npm publish --cache <可写目录>`
- 版本号：功能增强 → minor（0.x → 0.y）；修复 → patch；不兼容 → major

## 当前版本速览

| 版本 | 状态 | 说明 |
|------|------|------|
| v0.1.0 / v0.1.1 | git tag | 早期迭代，未上 npm |
| v0.2.x | npm 已发布 | 首个 npm 版本，含发布门禁 |
| v0.3.0 – v0.3.7 | npm 已发布 | 解析器插件化、幂等缓存、视频转写流水线 |
| v0.3.8 | **仅 GitHub** | 打了 tag 与 Release 但漏发到 npm（Trusted Publishing 迁移期的缺口；修复已随 0.3.9 交付） |
| v0.3.9 | npm 已发布 | macOS / Linux 支持（转写链路跨平台） |
| v0.3.10 | npm 已发布 | 修：失效的 uv 镜像、空转写被当成成功、发布文档过时 |
| v0.3.11 | npm 已发布 | 文档：README 补「支持平台」；CI：三平台跑全套门禁 |
| v0.3.12 | npm 已发布 | 文档：定位改为「标准 Markdown」；删 dsh.so 一节；macOS 真机验证转写通过 |
| v0.3.13 | npm 已发布 | 声明：补 `engines.dsh`（此前的 `dsh.minVersion` 非公开字段，市场不读，判定一直是 `undeclared`） |
| v0.3.14 | npm 已发布 | 修：路径尾分隔符、本地日期、config 白名单；README 测试数 |
| v0.3.15 | npm 已发布 | 工程卫生：锁定 LF、脚本正文独立成文、lint 扩检查、包瘦身、提示词改「标准 Markdown」 |
| v0.3.16 | npm 已发布 | 新增 `options.frontmatter` 三档（obsidian / generic / minimal），解决 Hugo 保留键冲突；默认档不变 |
| v0.3.17 | npm 已发布 | 修 `resolve()` 原型链回退与质量清单 required；新增发布脚本 `scripts/release.js` |
| v0.3.18 | npm 已发布 | 修复自动解析器分流、并发临时文件串稿和分块上限导致的全文遗漏 |
| v0.3.19 | npm 已发布 | 修复 B04–B10，并让质量检查结合程序门禁和可回查的原文证据（O01）。 |
| v0.4.0 | npm 已发布 | 保留完整精读与独立原文核验，减少脚本搬运、并发空等和无效修订，并修复来源质量判断与视频分P等问题。 |
| v0.5.0 | npm 已发布 | 无字幕视频新增逐字稿内容缓存、转写阶段计时和 CPU 线程配置，保留默认精读与原文核验门槛。 |
| v0.6.0 | npm 已发布 | 新增可配置并发、字符均衡分块与可选的并行原文核验和跨次精读缓存，保留原有默认核验路径。 |
| v0.6.1 | npm 已发布 | 修复普通执行路径的结果序列化错误，避免已生成的精读笔记在返回宿主时被丢弃。 |
| v0.6.2 | npm 已发布 | 修复成稿包含前言或外层 Markdown 围栏时，笔记被误判为格式、篇幅和引用不合格的问题。 |
| v0.6.3 | npm 已发布 | 修复获取阶段把「子代理没有返回结构化结果」误报成内容获取失败的问题，并让获取提示词的 JSON 示例合法、可被结构化输出接受。 |
| v0.6.4 | npm 已发布 | 让未通过核验的笔记保留清晰状态与原因，并支持直接请求简洁精读笔记。 |
| v0.6.5 | npm 已发布 | 区分来源状态、由宿主核对逐字引文，并提供质量基准。 |
| v0.6.6 | npm 已发布 | 修复关键引用核验把 Markdown 引用块里的署名误算为引文的问题。 |
| v0.6.7 | npm 已发布 | 修复新安装环境的语音转写失败，并增加失败分块重试与续跑。 |
| v0.7.0 | npm 已发布 | 新增博客文章与代码仓库精读，并为论文的关键结果保留实验条件和原文位置。 |
| v0.8.1 | npm 已发布 | 修复引文行号、预算分块回退、覆盖核验、行内代码和自定义解析器。 |
| v0.8.2 | npm 已发布 | 修正字符分块的漏读与越界问题，逐块核对质检摘录，减少断点续跑时的重复解码。 |
| v0.9.0 | npm 已发布 | 新增可选的本地文本精读和 Node CLI，DSH 默认工作流保持不变。 |
| **v0.9.1** | **npm 已发布（当前）** | 改善论文和视频的引文核验，减少分块质检误判，并允许在剩余次数内重试无效修订。 |
| v0.8.0 | npm 已发布 | 新增模型感知的上下文预算分块，修复笔记结构核验、缓存续跑和 Windows 测试工具。 |
| v1.0.0 | 计划 | API 稳定后发布 |

> 早期迭代用 0.x 表达不稳定；API 稳定后再发 1.0.0。
> Tag 发布后保持稳定，出问题发修复版，不要反复改同一个 Tag。
