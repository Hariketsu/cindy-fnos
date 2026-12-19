# TODO

> 本文回答：还有什么没完成？什么最重要？哪些决定暂缓？
> 完成一项就更新状态；阶段划分与验收标准见 [docs/plan.md](docs/plan.md)，最近一次交接见本机的 `handoff/`（不入库）。

## 当前阶段：P1 收尾 & P2 飞牛原生整合（已升级至上游 `v0.1.192`）

已完成：

- [x] **上游基线升级至 `v0.1.192`（`1387bd356f`）与本地补丁重构**（2026-12-19）：与上游确认门解耦，不再等待外部 PR 合入阻塞产品推进。重构补丁 `0003`、`0004`、`0005`（复用主干 `createHostLoginFlow` + `adoptCompletedLogin`，支持中国大陆版手机号验证码 / 微信 / Apple / SSO 与国际版邮箱 / Google / Apple）、`0007`（复用主干 `providerCustom` / `providerCatalog` / `providerFetchSources`，支持自定义供应商增删改、断开、模型发现、连接测试与跨标签页 SSE 刷新），删除已合入的 `0006`，新增修复 `v0.1.192` Web shim 启动黑幕死锁的 `0008`。WSL2 `typecheck` + 140/140 定向单测 + `web-shim.test.mjs` 34/34 + `engineering-guards`（15 严规 0 违例）+ `hold-classification` 3/3 全绿。`cindy-0.2.0-amd64.fpk`（412 MiB，19,927 文件 / 1.1 GiB）已在 KVM `fnOS-dev` 上完成安装、启停、端点安全边界与真实浏览器视觉验收，见 [证据](docs/evidence/2026-12-19-v0.1.192-upgrade-and-bridge.md)
- [x] **P2 飞牛原生桥接 `bridge/fnos-bridge.js`**（2026-12-19）：通过 Proxy 包裹 `window.electronAPI` 接入 `@trimjs/web-app@0.6.0`（`dialog.showOpenDirectory/File/Resource`、`openPath`、`showItemInFolder`、`setTitle`），`fpk/manifest` 开启 `micro_app=true`、`fpk/config/resource` 声明文件开放 API scope；iframe 中实测 `window.__fnosBridge.active === true`，独立新标签页静默降级为 `false`。31 个测试（`node --test adapter/test/ bridge/test/`）全部通过
- [x] Adapter（`adapter/`）：网关 Unix Socket → Host；管理员校验、前缀剥离、Origin 自检后丢弃、bearer 注入、白名单、iframe 头、503/403 页、从 `host-endpoint.json` 发现端口；支持 `bridge/` 注入与 `.png`/`.webp` 品牌图；`build-fpk.sh` 默认启用原版网页登录（`CINDY_FNOS_ADAPTER_LOGIN=0`，设 `1` 可回退 Adapter CLI 登录页）
- [x] 构建脚本与生命周期适配 `v0.1.192`：`scripts/build-host.sh` 支持 `CINDY_HOST_REGION`（默认 `cn`，可选 `global`）并同步传给 Vite 与 `@cindy/host build --region`；`fpk/cmd/main` 优先读取 `release.json` 区域避免 `HOST_REGION_MISMATCH`；`scripts/dev-vm/kvm.sh` 与 `vm-ssh.sh` 支持运行时端口覆盖（`FNOS_VM_PORT`）
- [x] **离线打包与网页入口回归测试**：`node --test adapter/test/ bridge/test/ tests/`，检查 Host 构建参数、fpk 暂存内容、原版登录默认值、首页全部脚本与链接的前缀及实际响应、桥接注入与请求头边界。模拟 Host 和 fnpack，未验证真实 SDK 授权。
- [x] Host 构建使用 `upstream.lock` 的版本号，校验 `CINDY_HOST_VERSION` 后传给上游打包命令。已离线验证构建参数，实际 `release.json` 和界面页脚待下次构建验收。
- [x] 安装向导按 Host `release.json` 显示唯一版本，保留 `wizard_region`。两种区域均已离线验证，应用中心的向导显示待实测。
- [x] `cmd/main start` 检查凭据密钥、Host 端点和 `app.sock`，失败时通过 `TRIM_TEMP_LOGFILE` 提示原因及处理办法。已用真实 Adapter 和模拟 Host 离线验证，应用中心提示及慢盘启动时间待实测。
- [x] 产物瘦身：`scripts/prune-host.mjs`（`v0.1.192` 裁剪后仅剩 19,906 文件）

进行中 / 下一步（按顺序）：

1. [x] **集成构建并装进 VM**（2026-11-15）：fpk 装进 volume 2，飞牛桌面两个入口都打开原版界面（未登录状态），请求全部留在前缀内，见 [证据](docs/evidence/2026-11-15-p1-integration-install.md)
2. [x] **网页首次登录**（2026-11-15）：安装向导选择版本（中国大陆版：微信；国际版：Google、Apple）；Adapter 的 `/_fnos/login`（原版风格）运行 `cmd/main host-login <方式>`（停 Host → `cindy-host login --no-open` → 重启 Host），`/connect` 也转到登录页。国际版 Apple 登录成功进入主界面，见 [证据](docs/evidence/2026-11-15-p1-integration-install.md)；中国大陆版微信登录受上游限制失败（见「上游事项」）
3. [ ] **0.2.0 登录态全链路真机验收（需维护者账号）**：在 KVM `fnOS-dev`（已装好 `cindy 0.2.0` 运行中）用中国大陆版手机号 / 微信完成真实登录，验证流式对话、权限确认、自带 DeepSeek Key 创建自定义供应商与模型拉取、退出后原页重登、在已登录界面点选目录触发飞牛原生 `pickSharedFile` 对话框、以及 ext4（64KB 簇）实测体积
4. [ ] **P2 其余飞牛原生整合**：右键文件「交给 Cindy」与交接页、卸载向导（询问是否保留数据/凭据）、严格 CSP
5. [ ] **P3 真机与发布**：在维护者 x86 真机 NAS 验收；配置 GitHub Actions 发布 x86 + ARM Release

Adapter 集成时要验证 / 加固：

- [ ] 在飞牛 iframe 中实际选择单个文件，确认 `pickUserFile({ directory: false })` 授权后包用户能读取文件，取消操作不会申请目录权限；检查带扩展名的目录被 `showOpenResource` 识别为目录。
- [ ] 真实网关在 GET 和 SSE 请求上是否带 Origin
- [x] ~~Host 意外退出后端口被他人占用时发送 `X-Cindy-Host-Instance`~~（2026-12-19 核实 `v0.1.192` `server.mjs:221`：发送 `x-cindy-host-instance` 配合 loopback 无 Origin 和 Bearer 会使请求被视作 `isTrustedNativeClient`，不得为普通 Web 请求附加该头，继续由 `CLIENT_DROP` 丢弃）
- [x] Adapter 按协议、主机和端口校验 Origin。网关省略 Host 端口时仅兼容 HTTP 80/5666 或 HTTPS 443/5667；已离线验证，HTTPS 网关仍待实测。

其他未决：

- [ ] Host 登录遇到「需绑定手机号／选择账号」时失败（`no refresh token`）：登录页已提示用户先在 Cindy 桌面版用同一方式登录并完成设置。上游 [#10704](https://github.com/makecindy/cindy/pull/10704) 已让 CLI 报错说明缺哪一步（待 `upstream.lock` 前移）；在网页上完成绑定要靠 [#10600](https://github.com/makecindy/cindy/issues/10600)
- [ ] Adapter 的登录页（包装 `cindy-host login` CLI）与 #11048 的原版网页登录取舍：#11048 合入后，正式包是否去掉 `CINDY_FNOS_MAIN`、直接用原版登录页
- [ ] 只打包 Pi 时，账号默认模型（如 `claude-sonnet-4-6`）不属于已打包的 Agent，新输入框显示「模型信息暂不可用」，需手动换模型；页面还会请求未打包 Agent 的 `/api/capabilities`（404）。属于 #10640 同类问题，待决定是否提上游 issue
- [ ] 非管理员账号能否读取应用目录里的 600 文件（管理员可以，见平台笔记 `trimacl`）


- [ ] Web 端误显「与另一个 Cindy 实例共用账号数据」。上游 shim 的 `authListAccounts` 用 `mutationAllowed: false` 限制账号操作，需上游区分 Web 只读和桌面实例冲突。保留限制，暂不在桥接层伪造权限或隐藏提示。
- [ ] 应用图标：目前是 fnpack 默认图标；Cindy logo 属品牌素材，是否使用待用户决定
- [ ] 后端开放 API `trim.system.getPlatformConfig` 返回 403（不阻塞，前端接口可用）
- [ ] 重启后 SSH 公钥登录失效（优先级低，主要用 fnos-cli）
- [ ] `scripts/dev-vm/create-vm.sh` 尚未从零验证

## 下一阶段

- P2 飞牛原生整合：fnos-bridge（目录选择器、主题/语言、打开产物、标题、路径语义化）、右键交给 Cindy、卸载向导、严格 CSP
- P3 x86 真机验收（用户的 NAS）、CI 发布（x86 + ARM）

## 上游事项

| 事项 | 本地补丁 | Issue | PR | 状态 |
|---|---|---|---|---|
| 构建时可选 harness | 已删除 | [#10404](https://github.com/makecindy/cindy/issues/10404) | [#10418](https://github.com/makecindy/cindy/pull/10418) | **已合入**（2026-11-13，`a54e488`）；`upstream.lock` 已移到 `b975dc3`，补丁已删除 |
| 依赖复制去重 | 已删除 | [#10406](https://github.com/makecindy/cindy/issues/10406) | [#10419](https://github.com/makecindy/cindy/pull/10419) | **已合入**（2026-11-15，`88941ba`）；lock 已移到 `fe0daea`，补丁已删除 |
| 从文件读取凭据密钥 | `0003` | [#10417](https://github.com/makecindy/cindy/issues/10417) | [#10429](https://github.com/makecindy/cindy/pull/10429) | 确认门 [#15881](https://github.com/makecindy/cindy/issues/15881) `OPEN`（被动等待维护者 Approve；上游 12-18 `#22117` 合入导致 PR 冲突，暂不追 main）。本地 `0003` 已迁至 `v0.1.192` |
| Host 发行包缺 semver／picomatch | 已删除 | [#10587](https://github.com/makecindy/cindy/issues/10587) | [#10589](https://github.com/makecindy/cindy/pull/10589) | **已合入**（2026-11-15，`e1f4b6a`） |
| 网页端启动检查要求 Claude Code+Codex | 已删除 | [#10597](https://github.com/makecindy/cindy/issues/10597) | [#10598](https://github.com/makecindy/cindy/pull/10598) | **已合入**（2026-11-15，`6b0baae`） |
| Web 子路径部署 | `0004` | [#10614](https://github.com/makecindy/cindy/issues/10614) | [#11047](https://github.com/makecindy/cindy/pull/11047) | 旧确认门 `#12792` 12-10 超期关闭；12-17 重建新确认门 [#21420](https://github.com/makecindy/cindy/issues/21420)（`dash-s-cindy` 建议直接 Approve，被动等待）。本地 `0004` 已迁至 `v0.1.192` |
| Web 首次登录（第一阶段） | `0005` | [#10600](https://github.com/makecindy/cindy/issues/10600) | [#11048](https://github.com/makecindy/cindy/pull/11048) | 12-17 重建新确认门 [#21652](https://github.com/makecindy/cindy/issues/21652)（`dash-s-cindy` 认可方向并指向主干 `#15606` 的 `withHostOwnerCommit` / `adoptCompletedLogin`，被动等待）。本地 `0005` 已按 `v0.1.192` 新机制重构 |
| Host 登录结果非 ok 时失败 | — | [#10599](https://github.com/makecindy/cindy/issues/10599) | [#10704](https://github.com/makecindy/cindy/pull/10704) | **已合入**（2026-11-16，`a3028c0`）；`upstream.lock` 已升至 `v0.1.192` 包含此修复 |
| Host 手机号／邮箱登录 | `0005` | 并入 [#10600](https://github.com/makecindy/cindy/issues/10600) | — | `v0.1.192` 主干 `login-flow.ts` 已支持手机号/邮箱验证码、账号选择与绑定，本地 `0005` 已向网页端打通 |
| Host 本地模式（无账号） | 已删除 | [#10601](https://github.com/makecindy/cindy/issues/10601) | [#11049](https://github.com/makecindy/cindy/pull/11049) | `#11049` **已合入**（`cf427d2`），`upstream.lock` 升至 `v0.1.192` 后已删除 `0006` |
| 只打包部分 agent 时模型目录失败 | 已删除 | [#10640](https://github.com/makecindy/cindy/issues/10640) | [#10642](https://github.com/makecindy/cindy/pull/10642) | **已合入**（2026-11-15，`ae78647`） |
| 模型选择器崩溃（`modelGroups.get` 返回 null） | 已删除 | [#10641](https://github.com/makecindy/cindy/issues/10641) | [#10643](https://github.com/makecindy/cindy/pull/10643) | **已合入**（2026-11-15，`dcecfa5`） |
| 网页端添加自带 Key 的供应商 | `0007` | [#10644](https://github.com/makecindy/cindy/issues/10644) | [#11050](https://github.com/makecindy/cindy/pull/11050) | 12-17 重建新确认门 [#21653](https://github.com/makecindy/cindy/issues/21653)（`dash-s-cindy` 建议 Approve，被动等待）。本地 `0007` 已按 `v0.1.192` 的 `#16245`/`#19639` 重构，覆盖预设/CRUD/模型拉取/连接测试 |
| Web shim 启动遮罩死锁（`v0.1.192` 回归） | `0008` | 待提 | — | `v0.1.192` `apps/web/shim.js` 对 `authGetOrgSplashSync` 与 `localDb.migration.observeHost` 返回 truthy Promise 导致黑幕遮罩永不退出；本地已补丁修复并验证 |

2026-12-19：上游策略调整为**与确认门解耦**：4 个待审 PR（`#10429`、`#11047`、`#11048`、`#11050`）按上游 12-17 提示进入纯被动等待，等人类维护者正式 Approve / Request Changes 再响应；本仓库按自身发版节奏主动将 `upstream.lock` 升至 `v0.1.192`（`1387bd356f`），在本地维护薄补丁 `0003`、`0004`、`0005`、`0007`、`0008` 并继续推进 P2/P3 产品交付。

流程：先写 issue，再提关联 issue 的 PR；草稿放在 `docs/upstream/<序号>-<主题>/`（已合入或关闭的移到 `archive/`），经用户审阅后才提交。PR 分支在本地 `.upstream/cindy`，从用户的 fork `Hariketsu/cindy` 提交；本地补丁由 `.upstream/cindy` 的集成分支从 `upstream.lock` 的 commit 起按补丁编号依次合入 #10429（`0003`）、#11047（`0004`）、#11048（`0005`）、#11049（`0006`）、#11050（`0007`），逐段导出每个合并提交，必须与 PR 代码一致。几个 PR 都改了网页 shim，合并时的冲突解法写在集成分支的合并提交里；任何一个 PR 合入后，其余的变基并重新导出。

## 暂缓的决定

| 决定 | 暂缓原因 |
|---|---|
| 多用户（每个飞牛用户一个 Host） | 资源与复杂度翻倍；v1 只给管理员用 |
| 开机解锁口令（替代应用自管密钥） | v1 优先保证无人值守恢复 |
| 支持无账号的本地模式 | 依赖上游 Host 支持（[#10601](https://github.com/makecindy/cindy/issues/10601)） |
| 上架飞牛官方应用中心 | 等版本稳定 |

## 已完成：P0 · 环境与平台探针

ARM 飞牛开发 VM（btrfs）与干净基线、官方 fnos-cli、OrbStack 构建机、平台探针（`tools/fnos-probe/`，结论见 [docs/fnos-platform-notes.md](docs/fnos-platform-notes.md)）、Host 在飞牛上启动、打包形态（文件树 + 去重 + 裁剪）。详见 git 历史与 [docs/plan.md](docs/plan.md)。
