# TODO

> 本文只保留**尚未完成**的事项与**暂缓的决定**；阶段定义见 [docs/plan.md](docs/plan.md)，验收记录见 `docs/evidence/`，最近一次交接见本机的 `handoff/`（不入库）。

## 当前待办（P2 实测收尾 → P3 发布）

### 1. 开发 VM（`fnOS-dev`）实测补齐
- [ ] **已登录全链路交互实测**：自带 Key 创建自定义供应商（如 DeepSeek）与模型拉取、退出登录后原页重新登录、重启 VM 后自动恢复。
- [ ] **飞牛原生文件与交接实测**：在飞牛 iframe 中实际选择目录（`pickSharedFile`）与单个文件（`pickUserFile({ directory: false })`），确认包用户读取权限与带扩展名目录识别；在飞牛文件管理器右键文件点击「打开方式 → 交给 Cindy」验证交接页和路径语义化（`trim.file.convertPath`）。
- [ ] **卸载向导实测（删除分支）**：保留数据路径已在 `0.3.0 -> 0.3.1 -> 0.3.2` 重装中走通（登录态与历史无损恢复）；仍需在图形界面验证 `wizard_remove_data=delete` 路径。
- [ ] **ext4（64 KB 簇）存储空间体积实测**：确认裁剪后（约 19,927 文件）在 ext4 存储空间上的真实占用。

### 2. 安全与边界待确认
- [ ] 真实网关在 GET 和 SSE 请求上是否带 `Origin`；HTTPS（5667）与自定义端口下的行为。
- [ ] 非管理员账号能否读取应用目录里的 `0600` 文件（管理员可以，见 [docs/fnos-platform-notes.md](docs/fnos-platform-notes.md) `trimacl`）。

### 3. 上游遗留体验项（不魔改 Renderer，留待上游或独立评估）
- [ ] 左下角账号菜单因上游 `apps/web/shim.js` 写死 `mutationAllowed: false` 而显示「当前开发窗口与另一个 Cindy 实例共用账号数据…」，待上游区分 Web 单账号态与桌面开发版提示。
- [ ] `scripts/dev-vm/create-vm.sh` 从零建机尚未复验；VM 重启后 SSH 公钥登录失效（低优先级，日常用 `fnos-cli`）。

### 4. P3 · 真机验收与公开发布（最后执行）
- [ ] **CI 首跑验证**：推送后验证 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml`（含 `ubuntu-24.04-arm` 原生 ARM64 构建、磁盘空间与 Release 产物校验）。
- [ ] **x86 真机 NAS 验收**：经维护者同意后在真实 x86 NAS 上跑通全部 P1 + P2 验收项，按实测结果更新 [README.md](README.md) 功能可用性清单并发布正式 Release。

## 上游事项（策略：与确认门解耦，被动等待）

| 事项 | 本地补丁 | Issue | PR | 状态 |
|---|---|---|---|---|
| 从文件读取凭据密钥 | `0003` | [#10417](https://github.com/makecindy/cindy/issues/10417) | [#10429](https://github.com/makecindy/cindy/pull/10429) | 确认门 [#15881](https://github.com/makecindy/cindy/issues/15881) `OPEN`（被动等待；本地已迁至 `v0.1.192`） |
| Web 子路径部署 | `0004` | [#10614](https://github.com/makecindy/cindy/issues/10614) | [#11047](https://github.com/makecindy/cindy/pull/11047) | 确认门 [#21420](https://github.com/makecindy/cindy/issues/21420) `OPEN`（被动等待；本地已迁至 `v0.1.192`） |
| Web 首次登录 | `0005` | [#10600](https://github.com/makecindy/cindy/issues/10600) | [#11048](https://github.com/makecindy/cindy/pull/11048) | 确认门 [#21652](https://github.com/makecindy/cindy/issues/21652) `OPEN`（被动等待；本地已按 `v0.1.192` 重构） |
| 网页端自定义模型供应商 | `0007` | [#10644](https://github.com/makecindy/cindy/issues/10644) | [#11050](https://github.com/makecindy/cindy/pull/11050) | 确认门 [#21653](https://github.com/makecindy/cindy/issues/21653) `OPEN`（被动等待；本地已按 `v0.1.192` 重构） |
| Web shim 启动遮罩与设备状态兼容 | `0008` | 待提 | — | 修复 `v0.1.192` 启动黑幕死锁与 `deviceLink.getPeerLinks`/`getWolStatus` 崩溃 |
| Linux 仅穿越祖先目录 `O_PATH` 回退 | `0009` | 待提 | — | 修复 `openMaintenanceDirectory` 在飞牛 `/vol1`（`0000 root:root`）报 `EACCES` |
| Host Web IPC 桥接与 SSE 归属过滤 | `0010` | 待提 | — | 通过显式白名单 `POST /api/web-ipc` 暴露 168 个非原生 Host 绑定、过滤 Web SSE 并修 `/api/sessions/update` `deleteTarget` |
| Web shim 全设置页契约对齐与崩溃修复 | `0011` | 待提 | — | 接入 168 个 Web IPC 操作，修复计费/语音/存储/Pi扩展/SSH密钥崩溃、旧插件横幅、Pi-only 404 及桌面降级形状 |

## 暂缓的决定

| 决定 | 暂缓原因 |
|---|---|
| 多用户（每个飞牛用户一个 Host） | 资源与复杂度翻倍；v1 只给管理员用 |
| 开机解锁口令（替代应用自管密钥） | v1 优先保证无人值守恢复 |
| 支持无账号的本地模式 | 依赖上游 Host 支持（[#10601](https://github.com/makecindy/cindy/issues/10601)） |
| 上架飞牛官方应用中心 | 等版本稳定 |
