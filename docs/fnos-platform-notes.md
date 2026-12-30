# 飞牛平台行为实测记录

> 本文记录飞牛平台的**实测**行为，补充官方文档没写清楚的部分。Adapter 等设计以本文为准。
> 每条结论都注明测试环境；平台升级后，需要用 `tools/fnos-probe/` 重新验证。

## 测试环境

| 项 | 值 |
|---|---|
| 设备 | UTM 中的 ARM 飞牛 VM（`fnOS-dev`），HTTP 访问 `192.168.64.x:5666` |
| 系统 | 1.2.1010（用安装镜像 1.2.0701 安装后，手动升级） |
| 浏览器 | Ego Lite（Chromium 156），从飞牛 Web 桌面打开 |
| 探针 | `tools/fnos-probe/`（cindyprobe 0.1.0）；后端为 Python 标准库，通过 Unix Socket 接入统一网关 |
| 日期 | 2026-11-13 |

## 统一网关

| 问题 | 实测结果 | 对 Cindy 的影响 |
|---|---|---|
| 是否剥离 `/app/<name>` 前缀 | **不剥离**。应用收到的原始路径就是 `/app/cindyprobe/api/echo` | Adapter 需要自己去掉前缀，再转给 Host |
| 不带末尾斜杠的 `/app/<name>` | 能正常到达应用（200） | 页面里的资源必须用绝对路径；相对路径的解析基准会不一样 |
| 前缀以外的路径（如 `/api/echo`） | 由飞牛自己处理（返回飞牛的 404 页面），不会转发给应用 | 所有请求都必须带前缀 |
| 转发的请求头 | `Host: 192.168.64.x`（**没有端口**）、`X-Forwarded-Proto`、`X-Trim-Userid`、`X-Trim-Username`、`X-Trim-Isadmin`、`Referer`；POST 请求带 `Origin: http://192.168.64.x:5666`（**有端口**） | Host 和 Origin 的端口不一致。Cindy Host 的 loopback/Origin 校验通不过，所以 Adapter 必须改写这两个头 |
| 飞牛登录 Cookie | **不会转发**给应用；应用只能看到 `language` 和自己设置的 Cookie | 网关已经完成身份校验，应用不接触飞牛会话，这一点很好 |
| 应用自己设置的 Cookie（`Path=/app/<name>`） | 能写入，后续请求会带回来 | 可以用 Cookie 维持 Adapter 自己的会话 |
| 响应头 | 原样透传，包括 `X-Frame-Options`、`Content-Security-Policy`、自定义头；网关是 nginx | Adapter 设置的 CSP、iframe 策略都会生效 |
| SSE | **不缓冲**：每秒一个事件，客户端也是每秒收到一个；空闲 70 秒后连接仍然正常 | Cindy 的 SSE 事件流可以直接使用（Host 每 15 秒发一次心跳，远低于 70 秒） |
| Socket 文件 | 应用以默认 umask 创建，权限为 `0755`，网关能正常连接 | 不需要特别处理 |

## iframe 窗口

| 问题 | 实测结果 | 对 Cindy 的影响 |
|---|---|---|
| sandbox 属性 | **没有**。iframe 只设置了 `src` 和 `style` | — |
| 与飞牛桌面是否同源 | **同源**：应用页面可以读取 `window.top.location`，也能访问飞牛桌面的 DOM | **安全风险**：如果 Cindy 页面里执行了恶意脚本，它就能以当前用户的身份操作整个飞牛桌面。Agent 生成的内容必须继续在上游的沙箱中渲染，Adapter 也要设置严格的 CSP。见 architecture.md 的安全边界 |
| HTTP 下的安全上下文 | `isSecureContext=false`，因此没有 `crypto.randomUUID` 和 `navigator.clipboard` | Cindy 的 shim 已经为这两个功能提供了替代实现。HTTPS（5667 端口）还没有测试 |
| localStorage、BroadcastChannel | 都可以使用 | — |
| `window.open` 弹窗 | 应用页面在用户点击时调用 `window.open` 能正常打开新标签页，没有被拦截（2026-11-17，国际版 Apple 登录） | Cindy 原版登录页的浏览器授权可以直接在飞牛窗口里用 |

## 入口

| 入口类型 | 实测结果 |
|---|---|
| `iframe`（桌面图标） | 正常打开；窗口标题可以用 `setTitle` 修改 |
| `url`（新标签页） | 在浏览器新标签页打开同一个网关 URL；**不在 iframe 中，JS SDK 的宿主能力不可用**（见下文） |
| `fileTypes` + `noDisplay`（打开方式） | 不出现在桌面上；在文件管理器中右键 →「打开方式」子菜单里显示入口标题。点击后在新窗口打开，URL 附加 `?path=/vol1/1000/.../hello.txt`（URL 编码的绝对路径） |

还没有测试：`fileTypes` 能否用通配符、能否匹配文件夹、多选文件时的行为、`control.accessPerm` 的界面效果、飞牛手机 App 中的表现。

## JS SDK（`@trimjs/web-app` 0.6.0，manifest 中设置了 `micro_app=true`）

| 方法 | iframe 入口 | 新标签页入口 |
|---|---|---|
| `isWeb` / `isStandaloneWeb` | `true` / `false` | `true` / `false`（**和 iframe 中的值一样，没法用它判断宿主能力是否可用**） |
| `ready()` | ok | ok |
| `getPlatformConfig()` | ok：主题、语言、系统版本、日期格式 | 报错：`Host bridge is not available outside iframe or app runtime` |
| `setTitle()` | ok，窗口标题随之改变 | 报同样的错 |
| `pickSharedFile()` | ok：在飞牛窗口内弹出原生的「选择文件夹」对话框（可以新建文件夹）；返回 `{code:0, data:["/vol1/1000/cindy-workspace-test"]}`。后端随后用 `getSharedAccessibleFolders` 能查到这个路径 | 未测 |
| `openFileManager('/vol1')` | ok：打开飞牛文件管理器窗口，并定位到该路径 | 未测 |
| `getHostCapabilities()` | `{runtime:"unknown"}` | 同左 |
| `getHostSnapshot()`（文档未列出） | 不存在（`is not a function`） | — |
| `getSessionCredentials()`（文档未列出） | `NOT_SUPPORTED` | 同左 |

结论：fnos-bridge 应该以「`window.top !== window` 且 `getPlatformConfig()` 调用成功」作为启用飞牛原生能力的条件，不能只看 `isStandaloneWeb`。

## 后端开放 API（`/var/run/trim_open_gateway_apiscope.socket` + `TRIM_API_TOKEN`）

Socket 权限采用 POSIX ACL（2026-12-19 实测：`user::rwx`, `group:TrimApiUsers:rw-`, `other::---`）；安装应用后包用户会被系统加入 `TrimApiUsers` 附加组（如 `groups=AppUsers,TrimApiUsers,cindy`）。

| 接口 | 结果 |
|---|---|
| `trim.file.convertPath` | ok：`/vol1/1000` → 「存储空间 1/cindy-fnos 的文件」；`/vol1/@appshare/<app>` → 「存储空间 1/应用文件/<app>」 |
| `trim.file.getSharedAccessibleFolders` | ok |
| `trim.system.getPlatformConfig` | **403 Forbidden（code 200003）**。resource 中声明了这个 scope，安装时也通过 fnos-cli `--api-scope` 授予了，仍然被拒绝。原因不明，待查；前端的 `getPlatformConfig` 可以替代 |

## 运行环境

| 项 | 值 |
|---|---|
| 运行身份 | 包用户（uid 995，组 991，附加组 992），不是 root |
| 路径 | `TRIM_APPDEST=/vol1/@appcenter/<app>`、`TRIM_PKGVAR=/vol1/@appdata/<app>`、`TRIM_PKGETC=/vol1/@appconf/<app>`、`TRIM_PKGHOME=/vol1/@apphome/<app>`、`TRIM_PKGTMP=/vol1/@apptemp/<app>`，全部可写 |
| 共享目录 | `/vol1/@appshare/<app>/...`；目录权限是 `drwx------`，属主为包用户，管理员也要用 sudo 才能直接读取 |
| 系统自带 | `/usr/bin/python3`（3.11）、git、curl、docker；**没有 Node.js** |
| `TRIM_SYS_ARCH` | `arm` |
| `PATH`（2026-11-15） | **安装完成后自动启动时，生命周期脚本的环境里没有 `PATH`**（`/proc/<pid>/environ` 中不存在该变量）。bash 脚本本身能运行，因为 bash 会退回内置的默认搜索路径；但它启动的子进程没有：Host 里的 `/bin/sh` 调用报 `head: not found`、`hostname: not found`。经 `fnos-cli app start` 启动时子进程看到的是 `/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin:.`，这正是 Debian bash 在 `env -i` 下的内置默认值（末尾带 `.`），不一定来自飞牛。`cmd/main` 开头固定导出不含 `.` 的 `PATH` |
| 生命周期脚本位置（2026-11-15） | `/var/apps/<app>/cmd/main` 等，属主 root、所有人可执行；**不在 `TRIM_APPDEST` 下**。`/var/apps/<app>/` 里还有指向各目录的符号链接：`target`→`TRIM_APPDEST`、`var`→`TRIM_PKGVAR`、`etc`→`TRIM_PKGETC`、`home`、`tmp`、`meta`。应用进程要回调生命周期脚本时，由脚本用 `readlink -f "$0"` 把自身路径传下去 |
| 安装向导参数（2026-11-15） | `fnos-cli app install-fpk <fpk> --volume-id <id> --custom-parameters '[{"key":"wizard_region","value":"global"}]'` 等同于在应用中心向导里做选择：`install_callback` 收到 `wizard_region=global`。自动化安装国际版不必走界面 |
| `TRIM_DATA_ACCESSIBLE_PATHS` | 启动时读取；之后通过 pickSharedFile 新增的授权**不会**更新到正在运行的进程的环境变量里，要用后端 API 查询 |

## 存储与文件系统

| 问题 | 实测结果 | 对 Cindy 的影响 |
|---|---|---|
| 存储空间（`/vol1`）文件系统 | ext4，**簇大小 64KB（bigalloc）**，块大小 4KB | 每个文件至少占 64KB。Cindy Host 构建产物有约 29.8 万个文件（表面大小 2.2GB），解压到存储空间后实际占用 **24GB**，而在系统盘（ext4，4KB）上只占 3.1GB。**不能把原样的 Host 产物装进存储空间**，必须先大幅减少文件数量（例如打包或裁剪依赖），或改装到系统分区 |
| 用户文件区（`/vol1/1000` 等） | 使用飞牛的 ACL 权限模型，POSIX 权限位显示为 `----------`，解压出的文件**没有可执行权限** | 不能在用户目录中直接运行程序。应用的可执行文件要放在应用自己的目录（`@appcenter`）里 |
| 管理员能否读应用目录里的私有文件（2026-11-15，btrfs `/vol2`） | **能**。`credential.key`、`host-api-token` 是 `-rw------- cindy cindy`，`getfacl` 也只列出属主，但 `Administrators` 组的普通账号（无 sudo、无 capability）可以直接读取；同一账号读 `/etc/shadow` 被拒绝。原因应是 `trimacl` 挂载选项 | 应用目录里的 600 文件只能挡住非管理员（非管理员账号尚未实测）。Cindy 只对管理员开放，未越出信任边界 |
| btrfs 存储空间 | 用户可以在创建存储空间时选择 btrfs；挂载参数 `discard=async,trimacl,space_cache=v2` | 实测同一份 Host 产物（表面大小 1970MiB，约 29.8 万个文件）占用 **2691MiB**，解压耗时 18 秒；ext4（64KB 簇）上约 24GB。日常开发装在 btrfs 上 |
| 系统盘（`/`） | ext4，4KB 块；安装后约 63GB，其中已用约 12GB | `install_type=root` 可以把应用装到系统分区，但真实 NAS 的系统分区可能更小，需要评估 |

## 应用生命周期（2026-11-17，开发 VM，fpk 0.1.4 → 0.1.5）

| 操作 | 实测结果 |
|---|---|
| 应用中心「手动安装 → 从电脑上传」升级 | 可行（由人在界面上操作）：版本 0.1.4 → 0.1.5，`TRIM_PKGVAR` 中的数据、`TRIM_PKGETC` 中的凭据密钥（内容和修改时间都不变）、登录状态、已保存的供应商和会话全部保留；停止到重新启动约 17 秒 |
| `fnos-cli app install-fpk` 覆盖安装更高版本 | 失败，错误码 `10236`「应用已存在」（2026-11-15）；`app update` 只能从应用中心来源下载 |
| `fnos-cli app uninstall` | 没有 `--dry-run`，执行即卸载；且当 FPK 包含 `wizard/uninstall` 卸载向导时，当前 `fnos-cli` 不支持向 `app uninstall` 传递 `--custom-parameters`，会直接报错要求在应用中心界面卸载（2026-12-19 实测） |
| 应用中心图形界面卸载向导（`wizard_remove_data=keep`，2026-12-19） | 在 `0.3.0 -> 0.3.1 -> 0.3.2` 重装中实测：默认选中「保留，重新安装时继续使用（推荐）」完成卸载后再装新版，登录态、本地数据库、对话历史与用量统计均完整保留 |
| `fnos-cli power reboot` | 一次重启后 VM 黑屏 6 分钟以上，网络不通、QEMU 进程持续高负载；UTM 强制断电后重新开机，61 秒后网页可访问。关机日志不持久（重启后 `journalctl -b -1` 为空），原因无从查起。应用的停止脚本在关机开始 6 秒内被调用，Cindy 的停止流程最长约 31 秒，可以排除 |
| 强制断电后开机 | 应用自动启动，登录状态、凭据、已保存的供应商都保留 |

## Cindy Host 实测（P0）

在 VM 上以普通用户身份，从系统盘手动启动上游 `cc2dc0f` 的 Host 构建产物（只打包 Pi + ripgrep）：

| 检查 | 结果 |
|---|---|
| 启动 | 正常，监听 `127.0.0.1:3456`，`/health` 返回 ok |
| 缺少的 harness | 正常降级：`claude-code: false, codex: false, pi: true` |
| Runtime | `error`：「Unlock the system keyring before connecting Cindy Host.」（飞牛没有 Secret Service，符合预期） |
| 空闲内存 | 约 620MB RSS |
| 区域 | 默认 `global`；中国大陆账号要用 `CINDY_HOST_REGION=cn`，待验证 |

## Host 产物裁剪（2026-11-13，构建机上测量）

`scripts/prune-host.mjs` 删除运行时不会加载的文件：类型声明、source map、Markdown、包根目录下的测试和示例、Node 不会解析到的 `dist-es` 副本；未打包 Claude Code 时，还会删除 `claude-agent-sdk` 自带的 Claude 原生二进制。许可证文件全部保留。

| | 文件数 | 表面大小 | ext4（64KB 簇）估算 |
|---|---|---|---|
| 上游原始产物 | 297,738 | 1958MiB | 约 20GB（实测 24GB） |
| 裁剪后 | 86,761 | 1213MiB | 约 6.3GB |
| 裁剪后，重复文件改为硬链接（推算） | 86,761（不同内容只有 10,898 份） | 950MiB | 约 1.6GB |

剩下的文件大多是重复副本：上游 `build.mjs` 复制依赖时不做去重，每个依赖的子依赖都在自己目录下完整复制一份。例如 AWS SDK 的 `credential-provider-node` 下，`tslib` 有 554 份，`@aws-sdk/core` 有 119 份。

## 官方文档与社区做法（2026-11-13 调研）

- **官方开发者文档没有提到**存储空间的文件系统、簇大小或小文件问题。Native 示例只在打包时排除 `node_modules`，再执行 `npm install --omit=dev`。
- 社区应用都没有专门处理这个问题：
  - [javen-yan/deepseek-harness-fnos](https://github.com/javen-yan/deepseek-harness-fnos) 在 fpk 中只放一个 `runtime-linux-<arch>.tgz`，安装时校验 sha256 后解压到 `TRIM_APPDEST/runtime`。这减少了安装包内部的文件数，但解压后仍是完整的 `node_modules` 文件树。
  - [techysy/deepseek-harness-fnos](https://github.com/techysy/deepseek-harness-fnos) 直接内置离线 `node_modules`（fpk 约 120MB）。
  - 它们的依赖规模比 Cindy Host（约 30 万个文件）小一个量级，所以问题不明显。

## 存储卷根目录 `/vol1` 权限（2026-12-19 实测）

- `/vol1` 权限为 `0000`（`d---------`，`root:root`），应用用户 `cindy`（uid 999）可以沿路径穿越到 `/vol1/@appdata/cindy/profile`，但对 `/vol1` 调用 `open(O_RDONLY | O_DIRECTORY)` 会返回 `EACCES`；改用 Linux `O_PATH | O_NOFOLLOW | O_DIRECTORY`（`0o10000000`）可以正常打开并经 `/proc/self/fd/<fd>` 校验 inode 与向下穿越。
- 上游 `openMaintenanceDirectory` 从 `/` 逐级用 `O_RDONLY | O_DIRECTORY` 打开所有祖先目录，会因此在登录打开账号数据库时抛出 `EACCES` 并触发 `HOST_DATABASE_UNAVAILABLE`。本地补丁 `patches/0009-linux-maintenance-dir-o-path.patch` 在 Linux 祖先目录段遇到 `EACCES` 时回退到 `O_PATH`（叶子目录仍强制 `O_RDONLY`）。

## Open API、安全隔离、体积与图标（2026-12-20 实测）

- **`trim.file.convertPath` 响应结构（fnOS 1.2.1011 实测）**：通过 `/var/run/trim_open_gateway_apiscope.socket` 调用 `POST /api/v1/trimapp`（Bearer `TRIM_API_TOKEN`），实际返回 `{"code":0,"data":[{"path":"/vol1/...","semanticPath":"存储空间 1/..."}],"msg":""}`，`data` **直接就是结果数组**，没有外层 `status: 0` / `result` 包装（旧文档示例与实机不一致）。`adapter/lib/path-convert.mjs` 已同时兼容直接数组与嵌套对象结构。
- **HTTPS（5667）与 `Origin` 校验**：fnOS nginx 同时监听 `5666` 与 `5667 ssl http2` 并转发到 `com.trim.app.center.web.sock`；Adapter 在 `GET /events`（SSE）与 `POST /api/*` 上放行合法 HTTP 5666 / HTTPS 5667 `Origin`，拒绝跨站伪造 `Origin`（`403 origin_not_allowed`）。
- **私有文件 `0600` 隔离**：`/var/apps/cindy/etc/credential.key`、`/var/apps/cindy/var/profile/host-api-token` 与数据库文件均为 `0600 cindy:cindy`，非特权用户（实测 `nobody`）读取返回 `Permission denied`。
- **安装体积（v0.3.2，裁剪后 `19,930` 个常规文件 + `3,743` 个目录）**：
  - btrfs 实占：**1.1 GiB**（`1,073,471,044 bytes`）。
  - 64 KB 簇 ext4 逐文件精确核算：**2.34 GiB**（`2,394.44 MiB` / `2,510,749,696 bytes`），相比未裁剪前的 ~24 GB 缩减约 10 倍。
- **应用图标规范**：飞牛官方图标规范要求主体为带透明圆角的圆角矩形而非直角满铺方块；Dock 与窗口标题栏不会对直角图标自动裁切。使用上游 `apps/desktop/resources/icon.png`（带透明圆角的 squircle）生成 64×64 与 256×256 RGBA PNG 即可与飞牛系统图标对齐。
- **随包 Chromium 与内置浏览器工具（2026-12-20 实测）**：
  - 飞牛 Debian 12 底层共享库齐全：`ldd /vol1/@appcenter/cindy/host/resources/chromium/chrome` 为 0 缺失库，`user.max_user_namespaces=31368`，包用户 `cindy` 可在**默认开启沙箱**的情况下直接拉起 `--headless=new` 与 `playwright-core`。
  - 上游 `apps/host/src/main.ts` 原先只把 `chromiumExecutable` 传给了插件沙箱，未传给 `createHostPlatformTools`；且 `buildManagedConfig` 显式写入 `headless: false` 会覆盖 `linux-display-fallback`。本地补丁 `patches/0012-host-bundled-browser-launch.patch` 补齐 `resolveHostManagedBrowserLaunch` 后，Cindy 内置浏览器工具（`cindy_browser`）在 `fnOS-dev` 上可直接拉起随包 Chromium（`--headless=new`、`127.0.0.1:18800`）访问外网页面并读取 DOM。
  - `scripts/prune-host.mjs` 无损裁掉 `resources/chromium/WidevineCdm`（3 文件 / 21 MiB）与非 `en-US`/`zh-CN`/`zh-TW` 语言包（217 文件 / 47 MiB）后，`.fpk` 从 412 MiB 降至 **383 MiB**，不影响 Chromium 运行与 `SHA256SUMS.json` 校验。

## 上游 `v0.1.214` 升级与 `0.5.0` 平台实测（2026-12-30）

- **`cindy-tree-observer` 原生 ELF 辅助程序**：上游 `v0.1.214`（`#21964`）在 `@cindy/host` 构建期调用宿主机 `cc -O2 -Wall` 编译 `resources/native/cindy-tree-observer`（x86_64 实测 `16,680 B` PIE ELF），通过 `prctl(PR_SET_CHILD_SUBREAPER)` 追踪子进程树。Debian 12 构建容器（`build-essential`）可直接编译，在 fnOS 上以非特权包用户 `cindy` 正常运行。
- **`node-pty@1.2.0-beta.15` 预编译二进制**：上游 `#24796`/`#24916` 将 Linux 打包改为直接使用 `node_modules/node-pty/prebuilds/linux-{x64,arm64}/pty.node`（x86_64 实测 `75,976 B` ELF），经 `pnpm install --os=linux --cpu=$NODE_ARCH` 与 `prepareLinuxNodePtyPrebuild` 验证完整保留并在 fnOS 上加载正常。
- **`/boot.js` 与 `HOST_WEB_APP_CSP` 实测（`#24104`）**：上游 Host 从 `v0.1.214` 起将 `window.__cindyBoot` 移至外链 `/boot.js`（校验鉴权与 `Sec-Fetch-Site`），并对前端响应下发 `frame-ancestors 'none'` 且不含 `'unsafe-inline'` 的 `HOST_WEB_APP_CSP`。Adapter 剥离上游 `frame-ancestors` 后保留 `frame-ancestors 'self'` 与无 `'unsafe-inline'` 的 `script-src 'self' 'wasm-unsafe-eval'`，通过外链 `/_fnos/base.js` 注入前缀，实测飞牛同源 iframe 首屏零内联 `<script>`、`/boot.js` 在 `Sec-Fetch-Site: same-origin` 下返回 `200`、伪造 `cross-site` 返回 `403`。
- **Plan B 托管回调轮询实测（`#26957` 适配）**：上游 `#26957` 删除了托管回调轮询改为仅 `127.0.0.1` 回环回调；`patches/0005` 恢复托管回调轮询后，在 `fnOS-dev` 实测点击微信登录时 `auth.cindy.com.cn` 服务端仍正常接受 `redirect_uri=https://auth.cindy.com.cn/api/auth/desktop/callback` 且连续 5 次 `/api/auth/web-login/state` 轮询均返回 `200`，远程浏览器无需回跳 NAS 回环端口。
- **`0.5.0` 裁剪与体积**：`scripts/prune-host.mjs` 移除 `20,353` 个文件（`222 MiB`），保留 `19,837` 个文件并重建 `SHA256SUMS.json`；`cindy-0.5.0-cn-amd64.fpk` 为 **390 MiB**。

## 尚未验证

- 真实浏览器经外层网关 HTTPS（5667）与自定义端口端到端访问（已验证 nginx 5667 监听与 Adapter Origin 规则）
- WebSocket（Cindy 的 Web 端目前只用 HTTP 和 SSE）
- `pickUserFile` / `authorizeUserFile` 在已登录 iframe 中的真实文件授权读写
- 主题/语言事件 `$on('os/theme' | 'os/language')` 实时切换
- 更长时间（10 分钟以上）的 SSE 空闲
- 卸载向导图形界面 `delete` 永久删除路径（默认 `keep` 保留路径已实测走通）
- x86 真机 NAS 上的差异与 ARM64 实机运行
