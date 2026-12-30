# TODO

> 本文只保留**尚未完成**的事项与**暂缓的决定**；阶段定义见 [docs/plan.md](docs/plan.md)，验收记录见 `docs/evidence/`，最近一次交接见本机的 `handoff/`（不入库）。

## 当前待办（P2 收尾 → P3 发布）

### 1. 开发 VM（`fnOS-dev`）最后 1 项交互补齐
- [ ] **飞牛 iframe 选文件/目录 & 卸载删除分支实测**：在已登录主界面实测 `pickSharedFile`（目录）与 `pickUserFile({ directory: false })`（单文件）授权后包用户实际读取；在应用中心图形界面实测卸载向导 `wizard_remove_data=delete` 分支（确认清除三个私有目录且不碰共享工作区，测后恢复凭据备份）；顺手测一轮页面内退出后原页重新登录。

### 2. 上游遗留体验项（不魔改 Renderer，留待上游或独立评估）
- [ ] 左下角账号菜单因上游 `apps/web/shim.js` 写死 `mutationAllowed: false` 而显示「当前开发窗口与另一个 Cindy 实例共用账号数据…」，待上游区分 Web 单账号态与桌面开发版提示。
- [ ] `scripts/dev-vm/create-vm.sh` 从零建机尚未复验；VM 重启后 SSH 公钥登录失效（低优先级，日常用 `fnos-cli`）。

### 3. P3 · CI / Release 与真机发布（需维护者同意）
- [x] **CI / Release 流水线与公开版本发布**：`v0.4.0`、`v0.4.1` 与 `v0.5.0`（上游 `v0.1.214`，Plan B）已公开发布，`.github/workflows/ci.yml` 与 `.github/workflows/release.yml`（含 `ubuntu-24.04-arm` 原生 ARM64 构建、`GITHUB_TOKEN` 透传防限流与 `cn`/`global` × `amd64`/`arm64` 四包发布）已验证通过。
- [ ] **真机 NAS 终验**：经维护者同意后，在真实 x86 NAS（以及有条件时的 ARM64 实机）上完成 P1 + P2 终验。

## 上游事项（策略：与确认门解耦，被动等待）

| 事项 | 本地补丁 | Issue | PR | 状态 |
|---|---|---|---|---|
| 从文件读取凭据密钥 | `0003` | [#10417](https://github.com/makecindy/cindy/issues/10417) | [#10429](https://github.com/makecindy/cindy/pull/10429) | 确认门 [#15881](https://github.com/makecindy/cindy/issues/15881) 已自动关闭（`not_planned`）；本地已迁至 `v0.1.214`（保留 `unattendedCodec` 优先级，飞牛无 systemd `LoadCredential` 仍需密钥文件） |
| Web 子路径部署 | `0004` | [#10614](https://github.com/makecindy/cindy/issues/10614) | [#11047](https://github.com/makecindy/cindy/pull/11047) | 确认门 [#21420](https://github.com/makecindy/cindy/issues/21420) 已自动关闭（`not_planned`）；本地已迁至 `v0.1.214` |
| Web 首次登录 | `0005` | [#10600](https://github.com/makecindy/cindy/issues/10600) | [#11048](https://github.com/makecindy/cindy/pull/11048) | 确认门 [#21652](https://github.com/makecindy/cindy/issues/21652) 已自动关闭（`not_planned`）；本地已按 `v0.1.214` 适配，并按 Plan B 恢复托管回调轮询（上游 `#26957` 改为仅 `127.0.0.1` 回环回调） |
| 网页端自定义模型供应商 | `0007` | [#10644](https://github.com/makecindy/cindy/issues/10644) | [#11050](https://github.com/makecindy/cindy/pull/11050) | 确认门 [#21653](https://github.com/makecindy/cindy/issues/21653) 已自动关闭（`not_planned`）；本地已按 `v0.1.214` 适配并在 `providersPageSource.tsx` 放开 9 项已接通的自定义供应商操作 |
| Web shim 设备状态与启动兼容 | `0008` | 待提 | — | `v0.1.214`（`#23227`/`#23873`）已修启动遮罩死锁，精简为 4 项仍缺失的兼容兜底（`deviceLink.getPeerLinks`/`getWolStatus`、`cindyMediaStorage.reportDraftUrls`、`mainConfirmation.notifyReady`） |
| Linux 仅穿越祖先目录 `O_PATH` 回退 | `0009` | 待提 | — | 已迁至 `v0.1.214`（兼容 `#24325` 符号链接根校验），修复 `openMaintenanceDirectory` 在飞牛 `/vol1`（`0000 root:root`）报 `EACCES` |
| Host Web IPC 桥接与 SSE 归属过滤 | `0010` | 待提 | — | 已迁至 `v0.1.214`：显式白名单 `POST /api/web-ipc` 暴露 172 个非原生 Host 绑定、对齐 `#26372` `runHostRequest` 隔离、过滤 Web SSE 并修 `/api/sessions/update` `deleteTarget` |
| Web shim 全设置页契约对齐与崩溃修复 | `0011` | 待提 | — | 已迁至 `v0.1.214`：接入 172 个 Web IPC 操作，对齐上游 `applyAuthState`/`ownerGeneration`，补充 `unattendedService`/`firstServiceConnection` 兜底及设置页崩溃修复 |
| Host 内置浏览器接入随包 Chromium 与无头 Linux 回退 | `0012` | 待提 | — | 已迁至 `v0.1.214`（适配 `#24068` `pluginChromium.executablePath`），传入 `createHostPlatformTools` `managedLaunch` 并在无头 Linux 下默认启用无头模式 |

## 暂缓的决定

| 决定 | 暂缓原因 |
|---|---|
| 多用户（每个飞牛用户一个 Host） | 资源与复杂度翻倍；v1 只给管理员用 |
| 开机解锁口令（替代应用自管密钥） | v1 优先保证无人值守恢复 |
| 支持无账号的本地模式 | 依赖上游 Host 支持（[#10601](https://github.com/makecindy/cindy/issues/10601)） |
| 上架飞牛官方应用中心 | 等首个正式 Release 稳定 |
