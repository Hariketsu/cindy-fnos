# 架构

> 本文回答：系统如何工作？为什么这样设计？做了哪些重要的技术取舍？
> 当架构或取舍发生变化时，必须同步更新本文。
> 当前未完成项与验收进度见 [TODO.md](../TODO.md)。

## 1. 一句话

**Cindy 桌面版 = 前台 Renderer（React 界面）+ 后台 Electron 主进程。**
飞牛版保留前台不动，把后台换成 Cindy 官方的无界面 Host，再用一层 fnOS Adapter 接入飞牛的网关、窗口和原生能力。

```mermaid
flowchart LR
  subgraph desktop["Cindy 桌面版（Electron）"]
    direction TB
    R1["Renderer（React 界面）"] -- "preload / IPC" --> M1["Electron 主进程"]
  end
  subgraph fnos["Cindy 飞牛版"]
    direction TB
    R2["同一份 Renderer<br/>（在用户浏览器中运行）"] -- "Web shim / HTTP · SSE" --> A2["fnOS Adapter"] --> H2["Cindy Host<br/>（Node，常驻 NAS）"]
  end
  R1 -. "界面不变" .-> R2
  M1 -. "后台替换" .-> H2
```

## 2. 组件

```mermaid
flowchart TB
  subgraph browser["用户浏览器：飞牛 Web 桌面"]
    E1["iframe 入口：Cindy"]
    E2["url 入口：Cindy（新标签页）"]
    E3["打开方式：交给 Cindy"]
  end

  GW["飞牛统一网关<br/>校验 NAS 登录态，附加 X-Trim-* 请求头"]

  subgraph app["Cindy 应用（包用户运行）"]
    AD["fnOS Adapter<br/>adapter/"]
    HOST["Cindy Host<br/>上游 apps/host + patches/"]
    MAIN["cmd/main<br/>生命周期、登录编排"]
  end

  subgraph data["应用目录"]
    VAR[("$TRIM_PKGVAR/profile<br/>数据库、凭据、令牌")]
    ETC[("$TRIM_PKGETC<br/>credential.key、region")]
  end

  E1 & E2 & E3 -- "/app/cindy/..." --> GW
  GW -- "Unix Socket：app.sock" --> AD
  AD -- "loopback + Host bearer" --> HOST
  AD -- "host-login" --> MAIN
  MAIN -- "启动、停止、cindy-host login" --> HOST
  HOST --- VAR
  HOST --- ETC
```

| 组件 | 来源 | 职责 | 状态 |
|---|---|---|---|
| Renderer | 上游 `apps/desktop/src/renderer`，界面代码不改 | 全部界面与交互；构建时 `vite build --base /app/cindy/` | 已实现 |
| Web shim | 上游 `apps/web/shim.js` + `patches/0004,0008,0011` | 在浏览器中提供 `window.electronAPI`，转发到 Host；`0004` 适配子路径前缀，`0008` 补齐设备状态与启动通知兜底，`0011` 接入 Web IPC 并对齐全部设置页与桌面降级契约 | 已实现 |
| Cindy Host | 上游 `apps/host` + `patches/0003,0005,0007,0009,0010,0012` | Agent Runtime（只打包 Pi）、任务与消息、凭据密钥文件、原版网页登录（含托管回调轮询）、自定义供应商、Linux `O_PATH` 目录遍历、安全 Web IPC 桥接（`POST /api/web-ipc`）与随包无头 Chromium 启动 | 已实现 |
| fnOS Adapter | 本项目 `adapter/` | 飞牛网关与 Host 之间的身份、完整 Origin、无内联脚本严格 CSP、白名单路由边界；提供 `/_fnos/base.js`、右键交接页（`/_fnos/handoff`）、路径语义化接口（`/_fnos/path-label`）、未就绪/错误页与可选 CLI 登录页 | 已实现 |
| `cmd/main` | 本项目 `fpk/cmd/main` | 启停 Host 与 Adapter、设置 `PATH`、生成凭据密钥、20 秒启动探针与 `TRIM_TEMP_LOGFILE` 可读报错、优先读取 `release.json` 确定构建区域、提供可选 CLI 登录回退 | 已实现 |
| 安装与卸载向导 | 本项目 `fpk/wizard/{install,uninstall}`、`fpk/cmd/{install_callback,uninstall_init}` | 安装向导锁定 `release.json` 对应版本；卸载向导默认保留数据与凭据，仅明确选择删除时安全清空同卷私有目录 | 已实现 |
| fnos-bridge | 本项目 `bridge/fnos-bridge.js` | 在飞牛 iframe 中用 `@trimjs/web-app` 覆盖目录/文件选择器、打开产物与 `canRevealChatFile`、窗口标题与主题/语言联动；兜底桌面专属 Proxy 属性（`unattendedService`、`firstServiceConnection`、`theme.attachedMode`、`localAgent.notifyConfirmationReady`、`composerClipboard`）；提供展示路径解析与交接路径读取；独立浏览器静默降级（见第 5 节） | 已实现 |

## 3. 一次请求经过什么

浏览器里所有 Cindy 请求都走同一条路。Adapter 是唯一能接触 Host 的入口，Host 只监听 loopback。

```mermaid
sequenceDiagram
  autonumber
  participant B as 浏览器（Renderer + shim）
  participant G as 飞牛网关
  participant A as fnOS Adapter
  participant H as Cindy Host

  B->>G: /app/cindy/api/...（带 NAS 会话）
  G->>G: 校验 NAS 登录态
  G->>A: 经 app.sock 转发，附加 X-Trim-Userid / X-Trim-Isadmin
  A->>A: 只放行管理员（X-Trim-Isadmin=true）
  A->>A: 校验完整 Origin（协议/主机/端口）必须是 NAS 自身，检查后丢弃
  A->>A: 去掉 /app/cindy 前缀（实测网关不剥离），按白名单匹配路由
  A->>H: loopback，改写 Host 头，注入 Host bearer
  H-->>A: 响应（JSON / SSE 流）
  A->>A: 下发严格 CSP 与 SAMEORIGIN；首页 HTML 注入前缀、shim 与 fnos-bridge
  A-->>B: 响应
```

- **白名单**（`adapter/lib/routes.mjs`）：只转发首页、`/boot.js`、`/shim.js`、`/assets/`、`/events`、`/chat`、`/api/`、`/health` 和 Renderer 的静态文件。`/control`、`/connect`、`/web` 等配对与控制接口一律不转发。
- **端口发现**：Host 每次启动的端口可能不同，Adapter 从 Host 写出的 `host-endpoint.json` 读取，Host 重启后重新读取。
- **启动检查**：`cmd/main start` 预留 20 秒等待服务就绪。`adapter/check-startup.mjs` 验证 `app.sock` 可连接，并复用 Adapter 的端点校验，确认令牌可读、Host 回环端口可连接。探针不发送令牌。命令行登录暂停 Host 时只检查 Adapter。失败时仅停止此次启动的进程，将中文原因和处理建议写入 `TRIM_TEMP_LOGFILE`，返回 1。
- **首页与 CSP**：`/` 和 `/index.html` 都请求 Host 的 `/`，由 Host 注入外链 `<script src="/boot.js">` 与 `<script src="/shim.js">`（不内联脚本）并下发 `HOST_WEB_APP_CSP`（含 `frame-ancestors 'none'`，禁止内联脚本）。Adapter 请求未压缩的 HTML，将 `/boot.js` 与 `/shim.js` 改写为带前缀路径，在其前注入外链 `/_fnos/base.js`（设置 `window.__CINDY_BASE__`、`Cross-Origin-Resource-Policy: same-origin`），并在 `/shim.js` 后插入 `/_fnos/fnos-bridge.js`，全程无内联 `<script>`。响应头中，Adapter 剥离上游 `frame-ancestors` 后将自身的 `RENDERER_CSP`（`script-src 'self' 'wasm-unsafe-eval'` 无 `'unsafe-inline'`、`connect-src 'self' blob:`、`frame-ancestors 'self'`）与上游策略并列下发，确保既允许飞牛同源 iframe 嵌入，又保留上游其余限制；转发 `/boot.js` 时透传 `Sec-Fetch-Site` 供 Host 校验同源加载。
- **Web IPC 桥接**（`patches/0010` + `patches/0011`）：上游 Host 已在 `HOST_IPC_ENTRIES` 中实现大量业务绑定（计费、用量历史、记忆/压缩设置、模型供应商排序、定时自动化、内置工具与自定义 MCP、存储目录与数据库统计、伙伴与 IM 默认设置等），但原生 `/api/ipc/<channel>` 仅限带实例固定头与窗口证明的 `local-api:` 桌面端调用。`0010` 新增独立的 `POST /api/web-ipc`，仅放行显式白名单内的 172 个非原生、无 `documentScope` 绑定，经 `runHostRequest` 封装执行并独立校验进程 `webIpcRuntime`、当前 `owner`、入参/出参 schema（fail-closed）与桌面占用/账号切换状态，同时在 Web SSE 中对对应推送做严格 owner 归属过滤；原生 `/api/ipc/` 与 `0007` 的 `/api/providers/*` 保持隔离不变。
- **Host 未就绪或请求被拒**：Adapter 返回自己的 503 / 403 页面，而不是白屏。

## 4. 首次登录

默认启用原版 Cindy 网页登录（`patches/0005` 复用 `v0.1.214` 主干 `createHostLoginFlow` 与 `adoptCompletedLogin`，在同一个 Host 进程内完成手机号/邮箱验证码、微信/Google/Apple 社交登录、企业 SSO、账号选择、绑定与退出后原页重登，无需重启 Host）。上游 `v0.1.214`（`#26957`）移除了托管回调轮询并将社交/SSO 登录改为仅 `127.0.0.1` 回环回调；由于 NAS 用户通过局域网浏览器访问无法回跳 NAS 本机回环端口，`patches/0005`（Plan B）在 Host 网页登录与 `cindy-host login --no-open` 中恢复了托管回调轮询（`authDesktopCallbackUrl` / `pollDesktopAuthorization`），保持远程 NAS 扫码/社交登录无缝完成。

如需回退到旧的命令行登录包装页（`/_fnos/login`），构建 fpk 时设置 `CINDY_FNOS_ADAPTER_LOGIN=1`，Adapter 会调用 `cmd/main host-login` 停 Host → `cindy-host login --no-open` → 重启 Host。

```mermaid
sequenceDiagram
  autonumber
  actor U as 管理员
  participant A as fnOS Adapter
  participant M as cmd/main
  participant H as Cindy Host
  participant C as Cindy 账号服务

  U->>A: 打开 /app/cindy/
  A->>H: /health
  H-->>A: account.authenticated = false
  A-->>U: 转到 /_fnos/login（退出登录后的 /connect 也转到这里）
  U->>A: 选择登录方式
  A->>M: 运行 host-login「方式」
  M->>H: 停止 Host
  M->>M: cindy-host login --method=「方式」 --no-open
  M-->>A: 授权链接（stdout）
  A-->>U: 显示授权链接
  U->>C: 在新标签页完成授权
  C-->>M: 授权结果（cindy-host login 轮询取回）
  M->>H: 重启 Host（成功、失败、取消都会重启）
  A->>H: /health
  H-->>A: account.authenticated = true
  A-->>U: 进入 Cindy
```

- **命令行回退页的登录方式按构建版本决定**（`cmd/main` 优先读取 `release.json`，旧包才回退到 `region` 文件）。中国大陆版提供微信，国际版提供 Google 和 Apple。
- **登录期间**，`status` 仍然报告应用在运行，避免应用中心把它当成崩溃。
- **应用停止时**，`cmd/main` 用 `SIGUSR1` 让进行中的登录直接放弃，不再重启 Host。
- **已知限制**：中国大陆版微信登录遇到「需绑定手机号 / 选择账号」时失败（上游 [#10599](https://github.com/makecindy/cindy/issues/10599)）。

## 5. 飞牛原生能力（`bridge/fnos-bridge.js`）

Renderer 中有一部分功能依赖 Electron 的系统能力，在 Web 版里显示为不可用。`bridge/fnos-bridge.js` 在 Cindy shim 之后加载（由 Adapter 自动注入 `/_fnos/fnos-bridge.js` 并提供 `/_fnos/sdk.js`），通过 `Proxy` 包装 `window.electronAPI`，在飞牛桌面 iframe（`window.top !== window` 且 `sdk.getPlatformConfig()` 成功）中启用以下原生能力：

| 能力 | 桌面版 | 飞牛版 | 状态 |
|---|---|---|---|
| 选择工作目录 / 文件 | Electron `dialog.showOpenDirectory/File/Resource` | `showOpenDirectory` 和 `showOpenResource` 用 `sdk.pickSharedFile` 授权目录，`showOpenFile` 用 `sdk.pickUserFile({ directory: false })` 仅授权选中的文件 | 已实现，文件授权待 VM 实测 |
| 打开文件 / 在文件夹中显示 | `openPath` / `showItemInFolder` / `canRevealChatFile` | `sdk.openFile`（降级 `sdk.openFileManager`，回退时透传附加参数）/ `sdk.openFileManager`；`canRevealChatFile` 在 SDK 就绪且为合法绝对路径时返回 `true`；HTTP(S) 链接在飞牛窗口内用 `window.open` | 已实现 |
| 窗口标题 | `BrowserWindow.setTitle` | `MutationObserver` 同步 `document.title` 至 `sdk.setTitle` | 已实现 |
| 主题、语言 | 跟随操作系统 | `sdk.getPlatformConfig()` + `sdk.$on('os/theme' \| 'os/language')` 实时更新 `data-fnos-theme`/`data-fnos-language` 与 `fnos:platform-change` 事件（不覆盖 Cindy 偏好） | 已实现 |
| 路径展示 | 本地路径 | 后端 `adapter/lib/path-convert.mjs` 经 Unix Socket 调 `trim.file.convertPath`，由 `GET /_fnos/path-label` 与 `/_fnos/handoff` 复用 | 已实现 |
| 右键文件「交给 Cindy」 | 系统打开方式 | `fpk/app/ui/config` 注册 `noDisplay` + `fileTypes` 入口，Adapter 提供 `/_fnos/handoff` 交接页与 `cindy_fnos_handoff_path` 交接键 | 已实现 |
| 桌面专属 Proxy 兜底 | Electron 主进程同步通道/属性 | 在 iframe 与独立标签页均显式覆盖 `unattendedService: undefined`、`firstServiceConnection: false`、`theme.attachedMode: undefined`、`localAgent.notifyConfirmationReady` 与 `composerClipboard.{prepare,register,resolve}`，防止上游 `shim.js` 兜底 Proxy 触发误报 UI 或 `unhandledrejection` | 已实现 |

如果当前环境不支持 JS SDK（系统版本低于 1.2.0401、在独立浏览器中打开、手机 App），则静默退回 shim 原本的行为。

## 6. 用户旅程

| 阶段 | 已实现 | 后续优化 |
|---|---|---|
| 安装 | 在应用中心确认锁定版本的安装向导（含 Cindy 官方图标）；首次启动生成 `$TRIM_PKGETC/credential.key` 并跨升级保留；已有 `host-api-token` 却缺密钥时拒绝覆盖并给出恢复提示 | 创建/引导默认 `cindy/workspace` 共享工作区说明 |
| 首次打开 | 默认直接进入 Cindy 原版网页登录页（手机号/微信/Apple/SSO 或国际版邮箱/Google/Apple），无需停机重启 Host | — |
| 日常使用 | 窗口里就是原版 Cindy，严格 CSP 保护同源 iframe；目录/文件选择器、产物打开、标题与主题/语言联动均走 `fnos-bridge` | 实测 `pickUserFile` 授权后包用户直读 |
| 右键文件 | 文件管理器「打开方式 → 交给 Cindy」打开 `/_fnos/handoff`，展示语义化路径、提供复制路径/提示词并一键跳转 Cindy 主界面 | 结合交接键自动填入输入框草稿 |
| 异常 | 启动探针 20 秒内校验密钥、Host 端点与 `app.sock`，失败输出可读中文至 `TRIM_TEMP_LOGFILE` 并回滚当次进程；运行中 Host 不可用显示 503 页 | — |
| 卸载 | `wizard/uninstall` 默认保留应用数据与凭据密钥（保留路径已在图形界面实测走通，重装无损恢复登录态与历史）；仅明确选择永久删除时，`uninstall_init` 校验同卷私有目录后安全清空并保留外部共享工作区 | 在图形界面实测删除路径 |

## 7. 重要取舍

| 取舍 | 选择 | 放弃了什么 / 代价 |
|---|---|---|
| Renderer + Host，而不是 Electron + 远程画面（Xpra） | 界面由用户浏览器原生渲染，NAS 负载低，适配移动端 | Host 尚未实现的后台功能暂时不可用，需要等上游从 Electron 中拆出 |
| 反向代理 Adapter，而不是修改 Host 的安全校验 | Host 保持只监听 loopback 的安全边界，上游代码改动最少 | 多一个进程、多一跳代理 |
| 上游优先，而不是 fork | 长期能跟随上游更新 | 部分能力要等上游合入 |
| 应用自管凭据密钥，而不是系统密钥环 | NAS 重启后可以无人值守恢复 | 拿到 root 或磁盘就能解密 |
| 默认使用 Cindy 原版网页登录（`patches/0005`），保留 CLI 登录页作为可选回退 | 同进程内支持手机号/邮箱/微信/Google/Apple/SSO 与登出重登，不中断服务 | 上游合入前需随基线同步维护薄补丁 |
| 仅管理员、单账号 | 安全边界简单清晰 | 家庭其他成员暂时不能各用各的 |
| 只内置 Pi | 包更小，依赖更少 | 不能直接使用 Claude Code / Codex |

## 8. 为什么 Host 的功能比桌面版少

Cindy 最初是纯桌面产品，业务逻辑大量直接调用 Electron API。上游 2026-11-04 的分析显示，桌面主进程中有 485 个文件直接 `import 'electron'`，Agent 装配入口 `getMaker()` 的 177 个直接依赖里，有 118 个在 6 层引用之内会碰到 Electron。
上游正在把这些依赖改成注入式装配，每拆出一块，Host 就多一块能力。本项目**不参与这项重构**，只跟随上游的进度。
详见上游的 `docs/host/architecture-and-status.md` 与 `docs/host/maker-assembly-extraction-plan.md`。

## 9. 安全边界

```mermaid
flowchart LR
  U["浏览器"] -- "① NAS 登录态" --> G["飞牛网关"]
  G -- "② 管理员 + Origin + 白名单" --> A["fnOS Adapter"]
  A -- "③ Host bearer（只在服务端）" --> H["Cindy Host<br/>只监听 loopback"]
  H -- "④ 包用户权限" --> F["工作区与授权目录"]
```

1. **飞牛网关**只校验「已登录 NAS」。
2. **Adapter** 再校验「是管理员」，并且只转发白名单内的路由。登录页和登录接口经过同样的校验。请求带 `Origin` 时，协议必须匹配 `X-Forwarded-Proto`，主机和端口必须匹配 `Host`，显式的 80/443 按协议默认端口归一化。飞牛网关可能省略 `Host` 端口，这时只能把范围限定在 HTTP 80/5666 或 HTTPS 443/5667。若有 `X-Forwarded-Host`，还须与来源匹配，不能扩大允许范围。若浏览器同时发送 `Sec-Fetch-Site`，则只接受 `same-origin`。缺少这些端口线索时，同一协议下的两个兼容端口无法进一步区分。
3. **Host bearer** 只保存在服务端，不暴露给浏览器。授权链接只含 PKCE challenge 和 `client_state`（哈希），取回授权码用的 `pollSecret` 留在 `cindy-host login` 进程内。
4. **Agent** 以包用户身份运行，不用 root，不加入额外的用户组；只能访问工作区和管理员授权的目录。

另外两条实测结论约束了设计（见 [fnos-platform-notes.md](fnos-platform-notes.md)）：

- **存储空间带 `trimacl` 挂载，飞牛管理员组可以读取应用目录中 600 权限的文件**（凭据密钥、Host API token）。这与「Cindy 只对管理员开放」的信任边界一致，但文件权限只能挡住非管理员。
- **Cindy 页面与飞牛桌面同源，iframe 也没有 sandbox**。Cindy 页面中的脚本可以访问飞牛桌面，相当于拿到了当前用户的飞牛会话。因此 Agent 生成的 HTML 必须继续使用上游的沙箱渲染，不能放宽；Adapter 已按响应类型下发严格 CSP（Renderer 响应剥离上游 `frame-ancestors 'none'` 并强制 `frame-ancestors 'self'` 与无 `'unsafe-inline'` 的 `script-src 'self' 'wasm-unsafe-eval'`，通过外链 `/_fnos/base.js` 与 `/boot.js` 注入启动数据；登录/交接页使用按请求生成的随机 `nonce`，403/503 错误页 `script-src 'none'`），且 Host 的 `POST /api/web-ipc` 拒绝所有原生证明头与 `nativeOnly` / `documentScope` 通道，不向浏览器开放桌面窗口级权限。

凭据与 API Key 只以加密形式保存在应用数据目录中，不进入日志、仓库或前端。
