# 开发与验证

> 本文回答：在哪里开发、在哪里构建、在哪里验证、哪些步骤需要人工参与。

## 环境分层

```
L0  开发机本机（秒级）    Adapter 单元测试 + 模拟网关（伪造 X-Trim-* 请求头与 /app/cindy 前缀）
        ↓
构建  Debian 12 容器        macOS：OrbStack；Linux/WSL2：Docker（debian:bookworm）→ fnpack → .fpk
        ↓
L1  飞牛开发 VM（分钟级）   macOS：UTM ARM VM；Linux/WSL2：QEMU/KVM x86_64 VM
    安装 .fpk → 浏览器自动化走完用户旅程；阶段验收前恢复到「干净基线」
        ↓
L2  用户的 x86 飞牛 NAS    里程碑验收；何时安装、怎样安装由用户决定
```

为什么 Host 必须在 Linux 中构建：上游的 `build.mjs` 会把**当前运行的 node 二进制**、平台相关的原生模块和 harness 按 `linux-<arch>` 拷进产物，在 macOS 上构建只能得到 darwin 版本。

为什么在飞牛中验证而不是普通 Linux：网关、iframe、JS SDK、包用户权限、生命周期脚本这些行为只有飞牛上才有。

## 搭建飞牛开发 VM（Apple Silicon Mac）

### 准备

1. 安装 UTM：`brew install --cask utm`，然后**手动打开一次** UTM，通过 Gatekeeper 的「仍要打开」确认。
   否则脚本控制 UTM 时会卡住，最终报 `AppleEvent timed out`。
2. 从飞牛官网下载 **ARM 版**镜像（页面最下方「支持苹果 M 芯片 / 华为鲲鹏」那一项）。
3. 「系统设置 → 隐私与安全性 → 本地网络」：给运行开发工具的终端、浏览器以及自动化浏览器（如 Ego Lite）打开开关。
   有些应用要先访问一次 VM 才会出现在这个列表里。
   否则连 VM 会立刻报 `No route to host`，虽然路由和 ARP 看起来都正常。
4. 第一次让脚本控制 UTM 时，macOS 会询问「是否允许终端控制 UTM」，点允许。

### 创建与安装

```bash
scripts/dev-vm/create-vm.sh ~/Downloads/fnos_*_arm_*.iso   # 创建 fnOS-dev
utmctl start fnOS-dev
scripts/dev-vm/serial-log.sh                               # 另开一个终端看启动日志
```

| 设置 | 值 | 为什么 |
|---|---|---|
| 后端 | QEMU + hvf 硬件加速，aarch64 | 接近原生速度 |
| 显卡 | **VGA** | 安装镜像的 X 配置写死 `Driver "fbdev"`，内核里没有 virtio-gpu 驱动。选 `virtio-gpu-pci` 或 `ramfb` 都会出现 `no screens found`，画面停在一行 `PCI: OF: of_root node is NULL` 上 |
| 网卡 | e1000，共享网络 | 社区教程的做法；共享网络只有 Mac 能访问，比桥接安全 |
| 磁盘 | 系统盘 64 GB + 数据盘 64 GB（都是动态分配）；数据盘上建 **btrfs** 存储空间 | 安装程序会把整块系统盘都给系统分区，没有数据盘就建不了存储空间，飞牛应用也就装不了 |
| 串口 | TCP，只监听 `127.0.0.1:4555` | 不用看 VM 画面也能读启动日志和 IP |

在 VM 窗口中完成图形安装：
- 最后一步「网络设置」会显示「未识别到可用网卡」，**可以忽略**。这只是安装环境的精简内核缺网卡驱动，装好的系统能正常联网。
- 点「确定」重启之前，先运行 `scripts/dev-vm/detach-iso.sh` 卸载 ISO，否则重启后会再次进入安装程序。

启动后，串口日志会打印 `fnOS Web UI can be directly accessed at: http://192.168.64.x:5666`。

### 初始化（人工）

在浏览器打开上面的地址：设置设备名和管理员账号，在数据盘上创建 btrfs 存储空间（选「基本」），开启 SSH。
VM 的地址、账号和密码写入 `.env.local`（已被 git 忽略）：

```bash
FNOS_VM_NAME=fnOS-dev
FNOS_VM_HOST=192.168.64.x
FNOS_VM_USER=...
FNOS_VM_PASSWORD=...
```

### 存储空间

开发 VM 只保留一个 **btrfs** 存储空间（`/vol2`，volume-id 2）。日常开发都装在这里。

不要建 ext4 存储空间：飞牛的 ext4 存储空间簇大小是 64KB，每个文件至少占 64KB，Host 产物文件多，会膨胀到二十多 GB（实测见 [fnos-platform-notes.md](fnos-platform-notes.md)）。需要估算 ext4 上的占用时，用 `文件数 × 64KB 向上取整`。

SSH 到 VM：`scripts/dev-vm/vm-ssh.sh '<命令>'`，传文件：`scripts/dev-vm/vm-ssh.sh --scp <本地文件> <远端路径>`（读取 `.env.local` 中的密码）。

### 管理设备：官方 fnos-cli

在 Mac 上用飞牛官方的 [fnos-cli](https://github.com/fnnas-labs/fnos-cli-skill) 管理 VM（以后也用它管理真机）：安装 fpk、启停应用、查看日志与存储。
授权方式是 OAuth：CLI 给出链接，用户在浏览器登录飞牛并同意，再把一次性 code 交回 CLI。不需要 SSH 密码或 sudo。

skill 已经随仓库一起提供（`.agents/skills/fnos-cli/`），首次运行会下载固定版本的二进制并校验 SHA256：

```bash
F=.agents/skills/fnos-cli/scripts/fnos-cli
$F --profile dev-vm --host 192.168.64.x --port 5666 --scheme http --allow-insecure-http \
   login --authorize-only --agent-name '<你的 agent 名>'   # 在浏览器打开返回的链接并授权
$F --profile dev-vm --host 192.168.64.x --port 5666 --scheme http --allow-insecure-http login --code '<code>'
$F --profile dev-vm --allow-insecure-http storage pools  # 只读验证
```

不建议用 SSH 跑 `appcenter-cli`：它要 root 权限，普通管理员直接运行会报 `rpcbroker: permission denied`。
另外，飞牛账号默认没有家目录，要做 SSH 公钥登录得先用 sudo 建 `/home/<user>/.ssh`（重启后公钥登录失效的原因还没查明）。

### 构建 Cindy Host

```bash
scripts/build-host.sh arm64     # Mac 开发 VM 用；x86 开发 VM / 真机用 amd64
```

脚本会在 Debian 12 构建机 `cindy-build-<arch>` 中运行（macOS 默认用 OrbStack，Linux/WSL2 默认用 Docker `debian:bookworm` 容器并挂载命名卷持久化缓存；可用 `CINDY_BUILD_BACKEND=orb|docker` 覆盖，或 `CINDY_BUILD_MACHINE` 指定已有机器/容器），安装上游锁定的 Node 和 pnpm，拉取 `upstream.lock` 中的 commit，打上 `patches/` 里的补丁，再依次构建 Renderer 和 Host（只打包 Pi 和 ripgrep），产物输出到 `build/host/cindy-host-linux-<arch>.tar.gz`。

- 升级上游时一起更新 `upstream.lock` 的 `commit` 和 `version`。`version` 写入 Host 的 `release.json`，供界面显示。可用 `CINDY_HOST_VERSION` 覆盖，与飞牛包版本 `CINDY_FNOS_VERSION` 独立。
- `CINDY_HOST_REGION` 在构建 Host 时指定，默认为 `cn`（中国大陆版），国际版用 `global`。`build-fpk.sh` 从 Host 压缩包的 `release.json` 读取 `region`，缺失或无效会停止打包。
- 用 Debian 12：飞牛基于 Debian 12（glibc 2.36），而产物里的原生模块（如 `better-sqlite3`、`cindy-tree-observer` ELF）是在构建机上由 `build-essential` 提供的 `cc` 原生编译的（`cindy-tree-observer` 要求原生架构匹配，不支持跨架构编译）；`node-pty@1.2.0-beta.15` 使用包内自带的 `prebuilds/linux-{x64,arm64}/pty.node`。
- 按需下载 harness 二进制：`build-host.sh` 在 `pnpm install` 阶段设置 `XDT_SKIP_AGENT_BIN_INSTALL=1`（跳过不会打包的 Claude Code / Codex 下载），再显式执行 `node scripts/ensure-agent-binaries.mjs --kinds=pi,ripgrep`（fail-closed）。如处于共享 IP 或 CI 环境，可在宿主机导出 `GITHUB_TOKEN`（`build-machine.sh` 通过 `docker exec -e GITHUB_TOKEN` 透传变量名而不写入命令行参数或日志），避免 GitHub API 匿名限流导致下载失败。
- 只安装构建机自己平台的原生包：上游 `pnpm-workspace.yaml` 的 `supportedArchitectures` 会装上 Windows、macOS 和 x64 的可选包（约 2GB），`build-host.sh` 与 `upstream-check.sh` 安装时加 `--os=linux --cpu=<本机架构>`。pnpm 11 在每次 `run`／`exec` 前会按 yaml 检查并重装依赖，两个脚本都设了 `pnpm_config_verify_deps_before_run=false`，否则这些包又会被装回来。Host 产物不包含这些包，不受影响。
- `pnpm store prune` 按锁文件判断包是否还在使用，上游锁文件列着所有平台，所以已经装过的其他平台包会一直留在 pnpm 仓库里，prune 删不掉。要清掉只能删除 pnpm 仓库（`~/.local/share/pnpm/store`）和两份 `node_modules` 后重装（需要重新下载依赖；harness 二进制在 `apps/*-bin`，不受影响）。
- Host 构建需要 Playwright 的 Chromium，脚本用同版本的 `playwright-core` CLI 安装。
- 不要把产物解压到存储空间或用户文件区来测试：前者 64KB 的簇会让占用膨胀到 24GB，后者没有可执行权限（见 [fnos-platform-notes.md](fnos-platform-notes.md)）。

### 在构建机上测试上游分支

给上游写 PR 时，分支在 Mac 的 `.upstream/cindy` 中，依赖装在构建机上。用 `scripts/upstream-check.sh` 在构建机上对某个 commit 跑命令：

```bash
scripts/upstream-check.sh <分支或 commit> pnpm --filter @cindy/host test     # 已有构建机时加 CINDY_BUILD_MACHINE=<名字>
scripts/upstream-check.sh <分支或 commit> bash -c 'cd apps/host && node --import tsx --import ./src/loaders/register-raw.mjs --test src/auth/login.test.mjs'
scripts/upstream-check.sh <分支或 commit> --script checks.sh                    # 本地脚本，在构建机的仓库根目录执行
```

多条命令（各自带 `cd`、管道、引号）写成一个本地脚本，用 `--script` 传过去，不需要再为远程执行转义。

- 只测已提交的内容：先在 `.upstream/cindy` 提交（或 amend），工作区有未提交改动时脚本会提示。
- commit 以 git 对象的形式传到构建机：构建机上的 `~/cindy-dev`（`~/cindy` 的 worktree，首次运行时自动创建，远端 `mac` 指向 Mac 上的 `.upstream/cindy`）拉取该 commit，确认 HEAD 等于这个 SHA 且没有改动后才运行命令。不要用补丁文件经共享目录传改动：构建机可能读到不完整的文件，而 `git apply` 失败后命令照样会在未打补丁的树上运行。
- `~/cindy-dev` 与 `build-host.sh` 使用的 `~/cindy` 分开，构建时的强制重置不会影响测试。锁文件变化时才重新安装。构建机的文件系统是 btrfs，pnpm 用写时复制克隆导入依赖，两份 `node_modules` 与 pnpm 仓库共用数据，`du` 会重复计算；估算占用看 `df`。
- 每一步（fetch、lfs、install、run）都打印耗时。Host 的类型检查要加大内存，否则会退出（134）：`scripts/upstream-check.sh <ref> env NODE_OPTIONS=--max-old-space-size=8192 pnpm --filter @cindy/host run typecheck`。
- 构建机上只有一份 `~/cindy-dev`，同时只能跑一个检查；多个分支要排队。
- 确认变基没有改变提交内容时，比较变基前后的 `git show <commit> | git patch-id --stable`。`.upstream/cindy` 是 `blob:none` 部分克隆，`git range-diff` 要逐个下载对象，很慢。
- 构建机适合跑写代码时的快速检查：改动相关的单测、`pnpm --filter desktop exec vitest run src/main/maker-host`（Host 源码 guard）。完整的 desktop 类型检查、vitest `related`、`ui:check` 在构建机上要几十分钟，交给下面的 fork CI。

### 在 fork 上跑上游 CI

提交或更新上游 PR 之前，用 `scripts/fork-ci.sh` 在贡献者的 fork 上跑上游完整的 `ci.yml`（GitHub 托管机器，含 Linux／Windows 单测分片、类型检查、verify-checks、Host 回归），与上游合并必需的检查一致，不占用构建机，多个分支可以同时跑：

```bash
scripts/fork-ci.sh <分支或 commit> [名字]   # 推到 fork 的 ci/<名字>，手动触发 ci.yml，等待结果
```

- 一轮约 30 分钟（2026-11-18 实测 29 分钟），期间不占用本机和构建机。失败时，失败任务的日志存到 `build/fork-ci/<名字>-<sha>.log`。
- fork 上的 `Host regressions (macos-latest)` 一直拿不到 macOS 机器，排队 20 分钟后被取消，汇总任务 `verify` 随之失败（2026-11-18 两轮都是如此）。脚本把被取消的任务列为警告，只按其他任务的结果判定；macOS 的 Host 回归以 PR 上的 CI 为准。
- 一次性准备：fork 的 `main` 要包含 `ci.yml`，GitHub 才会登记 workflow（`gh repo sync <fork> --branch main`）。fork 上的定时 workflow（如 `README star history`）可以停用。
- 与 PR 上的运行不同：手动触发没有 PR 基准，按差异判断的检查（design colors、settings search）以 `HEAD^` 为基准，test hygiene 以 fork 的 `main` 为可信基线（只许收紧）。所以先同步 fork 的 `main`，再把分支变基到上游最新 `main` 并压成单个提交；基于旧 `main` 的分支会因为上游已收紧的基线而误报失败。Host 回归总是运行。
- 推送到 fork 属于对外操作，需要维护者同意（可以一次性授权 `ci/*` 分支）。

### 打包 fpk 并装进 VM

打包机需要 Bash、tar、rsync 和 Python 3（用标准库 `scripts/lib/check-renderer.py` 解析 `index.html`）。在准备打包的检出中运行完整离线检查（兼容 Node 22 与更高版本）：

```bash
node --test 'adapter/test/**/*.test.mjs' 'bridge/test/**/*.test.mjs' 'tests/**/*.test.mjs'
for script in scripts/*.sh scripts/lib/*.sh scripts/dev-vm/*.sh scripts/fnpack fpk/cmd/* tests/*.sh tools/fnos-probe/*.sh; do bash -n "$script"; done
python3 -m py_compile scripts/lib/check-renderer.py
```

测试用临时目录模拟 Host 发行包、fnpack 输出和飞牛开放 API Unix Socket，不下载工具、不启动构建机。

飞牛经网关把应用放在 `/app/cindy/` 下，`build-host.sh` 默认使用此前缀。显式设置 `CINDY_WEB_BASE=/` 仅用于独立部署，`build-fpk.sh` 会拒绝根路径构建。

```bash
scripts/build-host.sh amd64                                   # Mac 开发 VM 用 arm64；默认 CINDY_WEB_BASE=/app/cindy/、CINDY_HOST_REGION=cn
CINDY_FNOS_VERSION=<版本> scripts/build-fpk.sh amd64          # 输出 build/fpk/cindy-<版本>-<region>-amd64.fpk

F() { .agents/skills/fnos-cli/scripts/fnos-cli --profile dev-vm --allow-insecure-http "$@"; }
F app install-fpk build/fpk/cindy-<版本>-cn-amd64.fpk --volume-id 1 \
  --api-scope '{"trim.file.path":true,"trim.file.sharedAccess":true,"trim.file.userAccess":true}' \
  --custom-parameters '[{"key":"wizard_region","value":"cn"}]' --dry-run --yes   # 先预检，再去掉 --dry-run
```

- `--custom-parameters` 的 `wizard_region` 填安装包对应的 `cn` 或 `global`。向导只显示包内版本，此参数无法切换版本。
- 默认使用 Cindy 原版网页登录（`patches/0005`），`CINDY_FNOS_ADAPTER_LOGIN=1` 才启用 Adapter 的命令行登录包装页。
- 打包时以 fail-closed 方式校验 `release.json`（区域）、首页引用的脚本和链接（`scripts/lib/check-renderer.py`）、`shim.js`、品牌图、`fnos-bridge.js` 以及法律声明文件（`LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`）。`@trimjs/web-app` 缓存缺失时尝试通过 npm 获取并校验 SHA-256，离线时若 SDK 不可用，打包会告警，原生能力会降级。
- 升级已安装的应用只能在应用中心「手动安装 → 从电脑上传」，由人在界面上操作（`install-fpk` 不能覆盖安装，见平台笔记）。
- 已安装时 `install-fpk` 会报 10236「应用已存在」。由于本包包含 `wizard/uninstall` 卸载向导，当前 `fnos-cli app uninstall` 不支持传 `--custom-parameters`，需在应用中心图形界面点击卸载（默认保留数据与凭据）；若需干净重装，可在卸载向导选「永久删除」，或手动用 sudo 删除 `@appdata`、`@appconf`、`@apphome`、`@appshare`、`@appmeta` 下的 `cindy`（见平台笔记）并执行 `sudo fstrim -av`。

### 在 VM 上直接查询 Host

界面出问题时，先绕过浏览器、网关和 Adapter，在 VM 上直接问 Host，判断问题在 Host 还是在网页端。Host 的地址和 Adapter 用的 token 都在应用数据目录（`TRIM_PKGVAR`，例如 `/vol2/@appdata/cindy`）的 `profile/` 下：

```bash
# 在 VM 上以 root 运行
D=/vol2/@appdata/cindy/profile
T=$(cat $D/host-api-token)
U=$(python3 -c "import json;print(json.load(open('$D/host-endpoint.json'))['baseUrl'])")
curl -s $U/health                                                     # 不需要 token
curl -s -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' -d '{}' $U/api/auth/state
curl -s -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' -d '{}' $U/api/providers
curl -s -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' -d '{"agentKind":"pi"}' $U/api/capabilities
```

Adapter 为每个请求记一行日志（`logs/adapter.log`，含路径、状态码和耗时），统计状态码能很快找出页面里失败的请求。

### 磁盘空间

开发环境很占空间，Mac 上至少要留 **40GB**：

| 占用 | 大小 |
|---|---|
| 飞牛开发 VM（`fnOS-dev`，动态磁盘） | 约 7GB 起，随写入增长 |
| 干净基线 | 约 8GB（与开发 VM 共用部分不重复占用；压缩后约 2.5GB） |
| OrbStack 构建机（依赖与 harness 缓存，含测试用的 `~/cindy-dev`） | 约 11GB |
| Host 产物压缩包 | 约 0.8GB／每个架构 |

- **VM 的磁盘文件只会增长，不会自动缩小。** 在 VM 里删除大量文件后，要执行 `sudo fstrim -av`，把空闲块还给 Mac（UTM 已启用 discard）。
- `scripts/build-host.sh` 在可用空间少于 10GB 时会拒绝运行。

### 干净基线

初始化完成后关机，在 UTM 中克隆一份基线（例如 `fnOS-baseline-btrfs`）。基线只保留 btrfs 存储空间，不装第三方应用。

UTM 的界面没有快照功能，所以「基线」就是用克隆得到的一台独立 VM。平时**不要开机**。需要在干净设备上验收时，右键基线选「运行时不保存更改」，关机后所有改动都会丢弃；也可以从基线再克隆一台临时 VM，用完删掉。APFS 上的克隆是写时复制，只有改动过的部分才占新空间。每次阶段验收前，从基线克隆出新的 VM 来测试。

可以把基线的磁盘镜像压缩（`qemu-img convert -c -O qcow2`，再用 `qemu-img compare` 核对与原镜像一致）。UTM 自带的 qemu-img 是动态库，不能直接运行，可以在构建机里安装 `qemu-utils`，经挂载处理 Mac 上的文件。注意：刚克隆出的基线几乎全部与开发 VM 共用数据，这时压缩反而多占空间；压缩的好处是基线大小固定，不会随开发 VM 的改写增长。

### 本项目使用的 VM

| 项 | 值 |
|---|---|
| 镜像 | `fnos_Mainland-PE_arm_1.2.0701_armsr_2881.iso`（系统 1.2.0701，满足开放 API 要求的 ≥ 1.2.0401） |
| 系统 | Debian 12 内核，飞牛 v1.2.0701，aarch64 |
| 资源 | 4 核 / 8 GB / 系统盘 64 GB + 数据盘 64 GB |

> `create-vm.sh` 是根据实际搭建过程整理出来的，**还没有从零完整跑过一遍**。下一位使用者跑通后，请删除这条提示。

## 搭建飞牛开发 VM（Linux / WSL2 + QEMU/KVM）

x86_64 Linux 或已开启嵌套虚拟化（`/dev/kvm`）的 WSL2 可用 `scripts/dev-vm/kvm.sh` 跑原生 `x86_64` 飞牛 VM（与 x86 真机同架构）：

1. 安装依赖：`qemu-system-x86`、`qemu-utils`、`ovmf`、`docker.io`、`expect`、`rsync`、`jq`，并把当前用户加入 `docker`、`kvm` 组。
2. 下载飞牛 **x86_64** ISO，创建并启动图形安装（WSL2 经 WSLg 弹窗）：
   ```bash
   scripts/dev-vm/kvm.sh create <fnos_x86.iso>
   scripts/dev-vm/kvm.sh install
   ```
3. 装完在网页端完成初始化（管理员账号、在第二块 64 GB 盘建 btrfs 存储空间、开启 SSH），然后关机、保存基线快照并转为无头运行：
   ```bash
   scripts/dev-vm/kvm.sh stop
   scripts/dev-vm/kvm.sh snapshot save baseline-btrfs
   scripts/dev-vm/kvm.sh start    # Web UI: 0.0.0.0:5666（可用 FNOS_VM_WEB_PORT 覆盖），SSH: 127.0.0.1:2222（可用 FNOS_VM_PORT 覆盖）
   ```
4. 在 `.env.local` 中设置 `FNOS_VM_HOST=127.0.0.1` 与 `FNOS_VM_PORT=<SSH 端口>`（WSL2 若宿主机已占用 `2222` 端口，可在启动和 SSH 时统一传 `FNOS_VM_PORT=22222`），即可照常使用 `scripts/dev-vm/vm-ssh.sh` 与 `fnos-cli`。需要恢复干净基线时先 `kvm.sh stop` 再 `kvm.sh snapshot restore baseline-btrfs`。

## 需要人工参与的步骤

| 步骤 | 原因 |
|---|---|
| 飞牛安装界面与首次初始化（设备名、管理员账号、存储空间） | 图形界面；涉及用户自己的账号 |
| 注册并登录 Cindy 账号（手机号） | 身份验证需要本人操作 |
| 提供 DeepSeek 临时 API Key | 用户的凭据 |
| 在真实 NAS 上安装 | 设备上有真实数据 |
| 阶段验收抽查 | 用户最终确认体验 |

其他步骤（构建、安装 fpk、浏览器自动化验证、截图与日志）由 Agent 完成，并在交付时附上证据。

## GitHub Actions CI 与发布

- `.github/workflows/ci.yml`：每次 push 到 `main`、PR 或手动触发运行，执行全套离线单测（Node 22.22.3）、全部脚本 `bash -n`、`check-renderer.py` 语法检查、补丁头检查，并从 `makecindy/cindy` 浅拉 `upstream.lock` 锁定的 commit 验证全部 `patches/*.patch` 可按顺序干净应用。
- `.github/workflows/release.yml`：推送 `v*` tag 或手动触发运行（支持选 `region: cn | global` 与 `publish_release`），先跑完整离线校验，再在 `ubuntu-latest`（`amd64`）与 `ubuntu-24.04-arm`（`arm64`）上用 Docker 构建 Host 与 `.fpk`（透传 `GITHUB_TOKEN` 避免拉取 harness 时触发 GitHub API 匿名限流），核对并汇总 `SHA256SUMS.txt`，仅在最终 `release` 任务提升 `contents: write` 权限发布 GitHub Release。

## 验收证据

每个阶段的验收结果记录在 `docs/evidence/<阶段>.md`：执行了什么、在哪个环境、结果如何（附截图或日志摘录），以及哪些项没有验证。没有证据的项不算通过。
