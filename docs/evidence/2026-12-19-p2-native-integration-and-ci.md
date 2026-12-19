# 验收证据：P2 飞牛原生整合与 CI/Release（`cindy 0.3.0`，2026-12-19）

## 版本与产物

- 上游锁定：`makecindy/cindy@1387bd356f1a3b21d3d7a3a6e50fecc3fcbab036`（`v0.1.192`，`upstream.lock` 显式锁定 `version=0.1.192`）
- 补丁集：`0003`、`0004`、`0005`、`0007`、`0008`（启动黑幕 + `deviceLink.getPeerLinks` / `getWolStatus`）、`0009`（Linux 祖先目录 `O_PATH` 回退）
- 构建产物：`build/fpk/cindy-0.3.0-amd64.fpk`（412 MiB，经 `scripts/lib/check-renderer.py`、锁定区域安装向导、`fnos-bridge` + `@trimjs/web-app@0.6.0` 与 Cindy 官方 Logo 打包）

## 自动化测试验证

- 本地全套测试：`node --test 'adapter/test/**/*.test.mjs' 'bridge/test/**/*.test.mjs' 'tests/**/*.test.mjs'`：**178/178 通过**（0 失败、0 跳过），覆盖：
  - Adapter 代理、完整 Origin 校验、严格 CSP + 每次请求独立 nonce、`/_fnos/handoff` 交接页与 XSS 防护、`/_fnos/path-label` 与 `trim.file.convertPath` Unix Socket 客户端；
  - `fnos-bridge.js` 目录/单文件权限分离（`pickSharedFile` vs `pickUserFile({ directory: false })`）、`$on('os/theme' | 'os/language')` 监听、`resolveDisplayPath`、`consumeHandoffPath`；
  - 打包与构建防呆（`tests/packaging.test.mjs`、`tests/native-login.test.mjs`、`tests/startup.test.mjs`）；
  - 卸载向导默认保留与同卷私有目录防呆（`tests/uninstall.test.mjs`，16/16）及 64×64 / 256×256 官方 Logo RGBA PNG 尺寸断言；
  - GitHub Actions `ci.yml` / `release.yml` 校验（`tests/ci-workflow.test.mjs`，8/8；`actionlint v1.7.12` 通过，浅拉 `upstream.lock` 顺序应用 6/6 补丁通过）。
- 脚本语法与 Python 校验：`bash -n` 全部 `.sh` 与 `fpk/cmd/*` 通过、`python3 -m py_compile scripts/lib/check-renderer.py` 通过。
- WSL2 上游集成与门禁：`web-shim.test.mjs` 36/36、非 root `nobody` 运行 `maintenanceDirectory.test.ts` 3/3、`@cindy/host` `tsc --noEmit` 0 错误、`check:engineering-guards` 15 条严规 0 违例、`check:test-hygiene` 通过。

## 开发 VM 实测（`fnOS-dev`，fnOS 1.2.1011，x86_64，btrfs `/vol1`）

1. **安装与升级保留**：
   - `cindy 0.2.2` → `uninstall` → `--dry-run` → `cindy 0.3.0`（`status: running`、`microApp: true`），原有登录态、凭据密钥与对话历史完好保留。
2. **真实浏览器（Ego Lite）飞牛桌面端到端验收**：
   - **Cindy 官方 Logo**：飞牛桌面双入口（「Cindy」「Cindy（新标签页）」）、任务栏与窗口标题栏均正常显示 Cindy 官方图标。
   - **已登录主界面 + 严格 CSP**：直接进入 `#/cc-agent/new`，左下角显示 **`CN · 0.1.192`**，「状态与设备」弹窗正常打开不崩溃；`235` 个资源全部在 `/app/cindy/` 内，**0 静态 404、0 403、0 越界、0 条 `securitypolicyviolation` 违规**。
   - **`fnos-bridge` 联动**：`window.__fnosBridge.active === true`，实时读到 `fnosTheme: "light"`、`fnosLanguage: "zh-CN"`、`systemVersion: "1.2.1011"`。
   - **右键交接页（`/_fnos/handoff?path=/vol1/1000/demo-note.md`）**：正常渲染「交给 Cindy」卡片，带随机 `scriptNonce` 与复制/打开操作；`/_fnos/path-label` 在未注入 `TRIM_API_TOKEN` 时按设计静默回退原路径（后端 Open API 路径转换待排查 `TRIM_API_TOKEN` 传递后复验）。

## 尚未验证（留待后续或真机）

- 飞牛文件管理器真实右键菜单「打开方式 → 交给 Cindy」及 `trim.file.convertPath` 在 `TRIM_API_TOKEN` 透传后的语义化返回。
- 已登录态自定义供应商（DeepSeek Key）添加与模型拉取、退出重登、VM 重启自动恢复、图形界面卸载向导（保留/删除两路）、ext4 64KB 簇体积测量。
- GitHub Actions 远端首跑（含 `ubuntu-24.04-arm` 原生构建）与 x86 真机 NAS 验收（留到最后）。
