# 阶段验收证据：2026-12-20 内置浏览器打通与 Chromium 无损瘦身（`0.4.1`）

- **被测包**：`cindy-0.4.1-cn-amd64.fpk`（**383 MiB**，相比 `0.4.0` 的 412 MiB 减少 29 MiB）
- **上游基线**：`makecindy/cindy@1387bd356f1a3b21d3d7a3a6e50fecc3fcbab036`（`v0.1.192`）+ 顺序应用全部 9 个补丁（`0003`–`0012`，tree 与集成分支 `fnos-integration-v192` 逐字节一致：`7bc6960bf927dfbfc6724181cda5c3d957a96105`）
- **环境**：WSL2 `cindy-build-amd64`（Debian 12 / Node `v22.22.3`）+ KVM `fnOS-dev`（fnOS 1.2.1011 x86_64）+ Ego Browser

## 1. 自动化测试与工程门禁

- **本仓库单测**（含新增 `tests/prune-host.test.mjs`）：`node --test 'adapter/test/**/*.test.mjs' 'bridge/test/**/*.test.mjs' 'tests/**/*.test.mjs'` → **184/184 PASS**（0 失败，0 跳过）。
- **WSL2 `@cindy/host` 类型检查**：`pnpm --filter @cindy/host typecheck` → **0 errors PASS**。
- **WSL2 `@cindy/host` 套件**（`src/platform/tools.test.mjs` 含新增 2 项受管浏览器解析与无头链路回归、`src/browser-backend-native-parity.test.ts`、`src/web-ipc-route.test.ts`、`src/web-shim.test.mjs`、`src/web-shim-contracts.test.mjs`）：**92/92 PASS**（0 失败，0 跳过）。
- **上游工程门禁**：`node scripts/check-engineering-guards.mjs` → **PASS**（15 strict rules 0 violations，8 ratcheted rules within baseline）；`node scripts/check-test-hygiene.mjs` → **PASS**（468 files）。

## 2. Chromium 精简实测

`scripts/prune-host.mjs` 在构建 `0.4.1` 时的真实输出：

- `Chromium Widevine DRM plugin`：移除 **3 个文件 / 21 MiB**
- `unused Chromium locales`（仅保留 `en-US.pak`、`zh-CN.pak`、`zh-TW.pak`）：移除 **217 个文件 / 47 MiB**
- 合计移除 **20,165 个文件（221 MiB）**，保留 **19,686 个文件**，并重建 `SHA256SUMS.json` 与 `pruned.json`。
- `.fpk` 体积：`412 MiB` → **`383 MiB`**（`401,419,525 bytes`）。

## 3. `fnOS-dev` 真机内置浏览器端到端验收

- 经飞牛应用中心图形界面默认「保留数据」卸载 `0.3.3` 后安装 `cindy-0.4.1-cn-amd64.fpk`，微信登录态与历史对话完整保留，`status: running`。
- 在 Ego Browser 打开飞牛桌面 → **Cindy** 窗口，发起真实任务：要求必须使用内置浏览器工具（禁用 `curl`/`web_fetch`）访问 `https://example.com` 并读取页面标题和正文第一句。
- **实测结果（PASS）**：
  - Cindy 实际调用 `cindy_browser`，成功拉起随包精简后的 Chromium（包用户 `cindy`，默认开沙箱，`--headless=new`、`--password-store=basic`、`--disable-dev-shm-usage`）：
    - 进程：`cindy ... /vol1/@appcenter/cindy/host/resources/chromium/chrome --remote-debugging-port=18800 --user-data-dir=/vol1/@appdata/cindy/profile/browser-runtime/browser/Cindy/user-data ... --headless=new ...`
    - Host 日志：
      - `[mcp/cindy_browser] [browser/service] Browser control service ready (profiles=1)`
      - `[mcp/cindy_browser] [browser/chrome] browser runtime browser discovered (custom) profile "Cindy" on 127.0.0.1:18800`
  - Cindy 准确返回页面标题 `Example Domain` 与正文首句 `This domain is for use in documentation examples without needing permission.` 及多语言内容，任务正常结束。
  - 前端页面监控：**0 `pageErrors`、0 `unhandledrejection`、0 CSP 违规**（另捕获 1 条非阻塞控制台提示 `localDb.sessionsPush.onCreated` 在新建会话事件缺少 `parsed.session` 时解构报错，已记录至 `TODO.md` 待后续微调）。

## 尚未验证

- `v0.4.1` 推送后 GitHub Actions CI & Release（`amd64` + `arm64` × `cn` + `global` 四包）首跑
- ARM64 实机上的随包 Chromium 启动实测
- 真实 x86 NAS 终验
