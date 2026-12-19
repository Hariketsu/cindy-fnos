# 2026-12-19 Web IPC 桥接与全设置页验收证据（`cindy 0.3.2`）

- **上游锁定基线**：`1387bd356f1a3b21d3d7a3a6e50fecc3fcbab036`（`v0.1.192`）+ 本地补丁 `0003`、`0004`、`0005`、`0007`、`0008`、`0009`、`0010`、`0011`
- **打包产物**：`build/fpk/cindy-0.3.2-amd64.fpk`（412 MiB，`region=cn`，`CINDY_WEB_BASE=/app/cindy/`，Host `0.1.192`）
- **验证环境**：WSL2 `cindy-build-amd64`（Node v22.22.3）+ KVM `fnOS-dev` + 真实 Chromium（Ego Browser）

## 1. 自动化测试与工程门禁

| 检查项 | 结果 |
|---|---|
| 顺序 `git apply` 全部 8 个补丁树哈希一致性 | 通过（`TREE MATCH OK`） |
| 主仓单测 `node --test 'adapter/test/**/*.test.mjs' 'bridge/test/**/*.test.mjs' 'tests/**/*.test.mjs'` | **178/178 通过**（0 失败 / 0 跳过） |
| `@cindy/host` TypeScript 检查 (`tsc -p apps/host/tsconfig.json --noEmit`) | **0 错误通过** |
| 上游 `scripts/check-engineering-guards.mjs` | **通过**（15 项严格规则 0 违规，8 项基线规则全部在基线内） |
| 上游 `scripts/check-test-hygiene.mjs` | **通过**（468 文件在基线内） |
| 上游 `scripts/__tests__/host-server-hold-classification.test.mjs` & `host-aggregate-lists.test.mts` | **6/6 通过** |
| 上游 `@cindy/host` 核心回归与新增测试（`web-ipc-route`、`web-shim`、`web-shim-contracts`、`server`、`service`、`ipc-route`、`provider-web`、`events`） | **165/165 通过**（0 失败 / 0 跳过） |
| 逆向 TDD 红灯校验（`web-shim-contracts.test.mjs` 对原始未修 `shim.js`） | **23/23 失败 → 修复后 23/23 通过** |

## 2. 真实浏览器全页验收（`fnOS-dev`）

在已登录态下通过 `http://<fnos-dev>:5666/app/cindy/` 依次访问设置全部 18 个标签页及主侧栏入口：

- **设置全部 18 页**：通用、外观、个性化、模型供应商、用量和计费、用量历史、语音、IM 机器人、键盘快捷键、任务导入、远程连接、共享任务、插件、工具、自动操作、存储空间、帮助、关于。
  - **18/18 零崩溃**（此前崩溃的「用量和计费」「语音」「存储空间」全部正常渲染）
  - **18/18 零 `console.error`、零未捕获异常 / `UnhandledRejection`、零 CSP 违规**
  - **真实 Host 数据与状态确认**：
    - 用量和计费：`billing.getCatalog` / `getCurrentSubscription` / `getCreditUsage` / `listPaymentHistory` / `listPurchasedGiftCards` 全部 200 OK
    - 用量历史：`maker.usage.getHistory` 200 OK，真实展示当日与近 30 天 token（`107.5k`）、缓存命中率（`84.5%`）与已用模型数
    - 存储空间：`dialogueWorkspace.get` / `buddyWorkspace.get` / `projectsRoot.get` / `taskExportDirectory.get` / `databaseSizeWarning.{measure,getSettings}` 全部 200 OK，真实显示数据库大小（`1.4 MB` / 阈值 `10 G`）
    - 工具：`maker.plugins.list` / `maker.listCustomMcpServers` / `maker.listMcpDuplicates` 全部 200 OK，真实列出内置工具（浏览器、飞书机器人、个人微信、Slack、SSH 远程命令、文档工坊等）
    - 个性化：`maker.codexCompactionGet` / `memoryGetSettingsState` / `silentEncryptedRetryGet` / `chatEmbeddingGet` 与 `/api/terminal/{get-default-shell-pref,list-available-shells}` 全部 200 OK（未打包的 `claude-code` / `codex` 调用 `maker.memoryGet` 返回预期业务态 409 `PRECONDITION_FAILED`）
    - 模型供应商：`maker.setProviderOrder` / `maker.syncModelVisibility` 200 OK，不再弹「未能保存供应商顺序」报错
    - 插件：旧版恢复异常横幅已消除，正常显示「还没有安装任何插件」
    - 语音：同步读取历史与权限，不再崩溃，且全站不再循环打印全局快捷键错误
    - 关于：`maker.agent.getBinaryVersion` / `maker.piKernel.getState` 200 OK
- **主侧栏入口**：自动化（`maker.schedule.getRuntimeState` 200 OK）、插件、伙伴（`localDb.bots.list` 200 OK，显示官方默认伙伴）、状态与设备、新对话，全部 **0 崩溃、0 console 错误、0 未捕获异常**。
- **真实写路径验证（包用户 `cindy` 权限 + 目标存储卷）**：通过 `window.electronAPI.maker.silentEncryptedRetry{Get,Set,Reset}` 完成 `true -> false -> 重读 false -> reset -> 重读 true` 持久化往返验证。
- **卸载向导（保留数据）实测**：在应用中心图形界面先后从 `0.3.0 -> 0.3.1 -> 0.3.2` 使用默认「保留，重新安装时继续使用（推荐）」卸载并重装，微信登录态、对话历史与用量记录均完整保留。

## 3. 未在本次验证的事项

- 卸载向导「永久删除」分支的图形界面端到端实测
- 计费实际下单付款 / 充值跳转、IM 机器人真实扫码绑定与消息收发、自定义 MCP 真实连接、定时任务到点自动执行
- `fnos-bridge` 在真实 iframe 内调用 `pickSharedFile` / `pickUserFile({ directory: false })` 与右键「交给 Cindy」完整交互
- `x86` 真机 NAS 验收与 GitHub Actions CI/Release 首跑
