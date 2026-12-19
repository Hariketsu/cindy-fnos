# 阶段验收证据：2026-12-20 `fnOS-dev` 补充实测与发布前审计

- **被测包**：`cindy 0.3.2`（上游 Cindy `v0.1.192` / `1387bd356f1a3b21d3d7a3a6e50fecc3fcbab036`，`region=cn`，`amd64`）
- **环境**：KVM `fnOS-dev`（fnOS 1.2.1011 x86_64，`/vol1` btrfs），桌面浏览器实测使用 Ego Browser

## 1. 飞牛文件管理器右键「交给 Cindy」与 `trim.file.convertPath`

- **真机浏览器实测（PASS）**：在飞牛文件管理器中上传 `nas-guide.md`，右键 → **打开方式** → **交给 Cindy**，正常弹出 Cindy 交接 iframe（`/_fnos/handoff?path=...`），展示文件名、路径、复制路径/提示词按钮；点击 **在 Cindy 中打开** 后成功写入 `sessionStorage.cindy_fnos_handoff_path` 并跳转至 `/app/cindy/#/cc-agent/new`。
- **Open API 路径语义化根因定位与修复（FINDING → FIXED）**：
  - 实测进程环境完整（`TRIM_API_TOKEN` 存在、`TRIM_APPNAME=cindy`、`TRIM_SYS_LANGUAGE=zh-CN`）。
  - 直接通过 `/var/run/trim_open_gateway_apiscope.socket` 发送 `trim.file.convertPath`，飞牛 1.2.1011 返回：
    - `{"code":0,"data":[{"path":"/vol1/@appshare/cindy","semanticPath":"存储空间 1/应用文件/cindy"}],"msg":""}`
    - `{"code":0,"data":[{"path":"/vol1/1000/1/nas-guide.md","semanticPath":"存储空间 1/cindy-fnos 的文件/1/nas-guide.md"}],"msg":""}`
  - 原 `adapter/lib/path-convert.mjs` 校验 `reply.data.status === 0 && Array.isArray(reply.data.result)` 导致回退原始路径。已在 `de9487f` 中以红→绿单测修复，同时兼容直接数组与嵌套结构（`adapter/test/path-convert.test.mjs` 10/10 通过）。

## 2. HTTPS（5667）与 `Origin` 校验

- `curl -skI https://127.0.0.1:5667/` 返回 `HTTP/2 200`，nginx 同时监听 `5666` 与 `5667 ssl http2` 并转发至 `com.trim.app.center.web.sock`。
- 通过 `app.sock` 以飞牛网关相同的 `X-Trim-*` / `Host` / `X-Forwarded-*` 头实测：
  - `GET /app/cindy/events`（SSE）带合法 HTTP 5666 / HTTPS 5667 `Origin` → `200 text/event-stream`；
  - `POST /app/cindy/api/providers/presets` 带合法 `Origin` → `200 OK`；
  - 伪造 `Origin: https://evil.example`（`GET /events`、`GET /api/auth/state`、`POST /api/providers/presets`）→ 全部 `403 {"error":"origin_not_allowed"}`。

## 3. 非管理员 `0600` 文件隔离

- `/var/apps/cindy/etc/credential.key`、`/var/apps/cindy/var/profile/host-api-token` 与 SQLite 数据库文件权限均为 `0600 cindy:cindy`。
- 以非特权用户 `nobody` 尝试读取均返回 `Permission denied`（`exit=1`）。

## 4. 安装体积与 ext4（64 KB 簇）测算

- 目标目录 `/var/apps/cindy/target`（解析至 `/vol1/@appcenter/cindy`）：`19,930` 个常规文件、`3,743` 个目录。
- **btrfs 实占**：`1.1 GiB`（`1,073,471,044 bytes`）。
- **64 KB 簇 ext4 逐文件核算**：`2,510,749,696 bytes`（**2,394.44 MiB / 2.34 GiB**）。

## 5. 自定义模型供应商（DeepSeek BYOK）全链路

- `POST /api/providers/presets` → `200`（69 个预设，含 DeepSeek）
- `POST /api/providers/custom/create` → `200 {"ok":true}`
- `POST /api/providers/models-fetch` → `200`（拉回 2 个 DeepSeek 模型）
- `POST /api/providers/test-connection` → `200`，真实连通 DeepSeek 接口（测试 Key 余额不足返回 `402 QUOTA_EXCEEDED`）
- `POST /api/providers/custom/delete` → `200 {"ok":true}`，删除后复测 `test-connection` 返回 `409 PRECONDITION_FAILED` 确认已清理

## 6. VM 重启无人值守自恢复

- 执行 `sync; reboot` 重启 `fnOS-dev`：Web UI 恢复后 **24 秒**内 `cindy 0.3.2` 自动进入 `running` 状态。
- 无需人工干预：`GET /app/cindy/` 返回 `200`、`/health` 返回 `ready`、`POST /api/auth/state` 返回 `authenticated: true`，微信账号登录态完整恢复，`/var/backups/cindy-auth-2026-12-19/` 完整保留。

## 7. 发布前全历史安全审计（`w-release-audit`）

- 覆盖全部 145 个历史提交（含未推送的 40 个）的 commit message 与 diff：无密码、Token、API Key、本机路径或真实内网 IP 泄漏。
- 审计发现的缺口均已修复：补齐 Apache-2.0 `LICENSE` / `NOTICE` / `THIRD_PARTY_NOTICES.md` 并强制打入 `.fpk`（`app/legal/`）；在 `build-fpk.sh` 与 `release.yml` 固定 `@trimjs/web-app@0.6.0` SHA-256 校验；在 `build-host.sh` 校验 `upstream.lock` 并执行完整 `git clean -qfd`。

## 8. `0.3.3` 重装复验（圆角官方图标 + 中文路径语义化）

- 在 WSL2 整仓同步后打包 `cindy-0.3.3-cn-amd64.fpk`（412 MB，含 `de9487f` 路径修复、`b908faf` 圆角官方图标与 `app/legal/` Apache 法律文件），经应用中心图形界面默认「保留数据」卸载 `0.3.2` 后安装 `0.3.3`。
- 实测结果（PASS）：
  - 微信登录态与历史对话无损保留，启动即 `running`。
  - 飞牛 Dock 与窗口标题栏显示圆角官方 Cindy 图标，与飞牛系统图标圆角一致。
  - 文件管理器右键 `nas-guide.md` → **打开方式 → 交给 Cindy** 实时展示中文语义路径：`存储空间 1/cindy-fnos 的文件/1/nas-guide.md`（并保留下方原始路径 `/vol1/1000/1/nas-guide.md`）。

## 尚未验证

- 已登录 iframe 内调用 `pickSharedFile` / `pickUserFile({ directory: false })` 授权并读取真实文件
- 应用中心图形界面卸载向导 `wizard_remove_data=delete` 分支
- GitHub Actions Release 工作流（含 `ubuntu-24.04-arm`）与 x86 真机 NAS 终验
