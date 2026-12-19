<p align="center">
  <img src="fpk/ICON_256.PNG" alt="Cindy for fnOS" width="96">
</p>

<h1 align="center">Cindy for fnOS</h1>

<p align="center">
  <strong>在飞牛 NAS（fnOS）上原生运行 Cindy AI Agent</strong>
</p>

<p align="center">
  原版桌面界面 · 7×24 小时 NAS 常驻 · 飞牛文件授权与右键交接
</p>

<p align="center">
  <a href="https://github.com/Hariketsu/cindy-fnos/releases"><img alt="Release" src="https://img.shields.io/github/v/release/Hariketsu/cindy-fnos"></a>
  <a href="https://github.com/Hariketsu/cindy-fnos/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Hariketsu/cindy-fnos/ci.yml?branch=main&label=CI"></a>
  <img alt="fnOS" src="https://img.shields.io/badge/fnOS-1.2.0401%2B-2563eb">
  <img alt="Arch" src="https://img.shields.io/badge/arch-amd64%20%7C%20arm64-181717">
  <a href="https://github.com/makecindy/cindy"><img alt="Upstream Cindy" src="https://img.shields.io/badge/Cindy-v0.1.192-0f766e"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
</p>

![在飞牛 NAS 桌面中运行 Cindy](docs/images/fnos-desktop-cindy.png)

将开源 [Cindy](https://github.com/makecindy/cindy) 的原版 Renderer 与无界面 Host 打包为飞牛 NAS（fnOS）原生应用。打开飞牛桌面图标即可使用与桌面版一致的 Cindy 界面，任务直接在你的 NAS 上持续运行。

- **原版界面，不是简化版**：直接基于 Cindy 官方源码构建，保留完整对话、设置、模型供应商、用量统计与存储管理视图。
- **7×24 小时常驻 NAS**：Agent 与工具执行运行在飞牛本地后台，关掉浏览器或合上电脑都不会中断任务。
- **飞牛原生文件整合**：支持通过飞牛目录/文件选择器为 Agent 授权访问目录，支持在飞牛文件管理器中右键「打开方式 → 交给 Cindy」，并可一键在飞牛中打开生成的文件。
- **开箱即用，无额外依赖**：内置 Node 与 Pi 运行时，通过飞牛应用中心安装、启停、升级与卸载，默认保留登录态与历史记录。

| NAS 本地任务与对话 | 文件管理器右键「交给 Cindy」 |
| --- | --- |
| ![Cindy 在飞牛 NAS 上执行本地任务](docs/images/cindy-chat.png) | ![在飞牛文件管理器中右键交给 Cindy](docs/images/fnos-handoff.png) |

## 系统要求

- **飞牛 fnOS**：`1.2.0401` 或更高版本
- **CPU 架构**：`amd64`（x86_64）或 `arm64`（ARM）
- **Cindy 账号**：中国大陆版或国际版账号（按账号区域选择对应安装包）
- **磁盘空间**：`.fpk` 安装包约 410 MB，解压安装后按文件系统类型约需 1.5–2.5 GB 可用空间

## 下载与安装

本项目尚未上架飞牛官方应用中心，当前从 [Releases](https://github.com/Hariketsu/cindy-fnos/releases) 下载 `.fpk` 手动安装。

### 1. 选择对应的安装包

> [!IMPORTANT]
> **中国大陆版（`cn`）与国际版（`global`）账号互不相通**。每个安装包在构建时锁定对应区域，安装后无法切换，请务必按你的 Cindy 账号区域与 NAS 架构下载。

| 文件名 | 适用账号区域 | 适用 NAS 架构 |
| --- | --- | --- |
| `cindy-<版本>-cn-amd64.fpk` | 中国大陆版（微信 / 手机号等） | x86_64（Intel / AMD） |
| `cindy-<版本>-cn-arm64.fpk` | 中国大陆版（微信 / 手机号等） | ARM64 |
| `cindy-<版本>-global-amd64.fpk` | 国际版（Apple / Google 等） | x86_64（Intel / AMD） |
| `cindy-<版本>-global-arm64.fpk` | 国际版（Apple / Google 等） | ARM64 |

### 2. 校验与手动安装

1. 从 [Releases](https://github.com/Hariketsu/cindy-fnos/releases) 下载对应 `.fpk` 与 `SHA256SUMS.txt`（可选校验：`sha256sum -c SHA256SUMS.txt`）。
2. 打开飞牛 **应用中心** → 点击右上角 **手动安装** → 上传下载的 `.fpk`。
3. 在安装向导中确认版本区域与文件权限授权，等待安装完成。
4. 在飞牛桌面点击 **Cindy** 图标打开应用（也可点击 **Cindy（新标签页）** 全屏使用），按页面提示完成 Cindy 原版网页登录即可使用。

### 升级与卸载

- **保留数据升级 / 重装**：直接手动安装新版本，或在应用中心卸载时保持默认选项 **「保留应用数据和登录凭据（推荐）」** 再安装新包，对话记录、本地数据库、设置和登录态都会自动保留。
- **彻底清理**：在卸载向导中选择 **「永久删除」**，会清除应用私有数据目录中的对话记录、设置、凭据与密钥；无论选择哪一项，应用数据目录之外的飞牛共享工作区文件都不会被删除。

## 功能支持与已知限制

飞牛版后台运行的是 Cindy 官方的无界面 Host。桌面版能力正在随上游持续迁移到 Host，当前可用范围如下：

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 任务、对话、流式回复、历史记录与权限确认 | 支持 | 后台常驻运行，支持停止与审批弹窗 |
| 原版网页登录（中国大陆版 / 国际版） | 支持 | 升级与保留数据重装自动恢复登录态 |
| Cindy 官方模型与自定义模型供应商（BYOK） | 支持 | 支持排序、自带 API Key 接入自定义服务商与拉取模型 |
| 完整设置页（全部 18 项） | 支持 | 包含用量和计费、用量历史、存储空间、个性化/记忆、内置工具与自定义 MCP 等 |
| 定时自动化与伙伴列表 | 支持 | 界面与后台调度均已接入 |
| 飞牛桌面整合 | 支持 | 飞牛窗口标题、主题/语言感知、目录/文件授权选择、右键「交给 Cindy」 |
| 内置 Agent 运行时：Pi | 支持 | 默认内置，开箱即用 |
| 内置 Agent 运行时：Claude Code / Codex | 不内置 | 为控制安装包体积仅内置 Pi |
| 插件市场安装、多设备远程控制、IM 机器人实连 | 跟随上游 | 界面正常展示，完整后台能力随上游 Host 开放 |
| 屏幕截图、桌面键鼠操控 | 不支持 | NAS 无图形桌面环境 |

## 安全与隐私

Cindy 是能够读写文件、执行命令的 AI Agent。飞牛版采用以下边界保护你的 NAS：

- **仅管理员可用**：Adapter 校验飞牛网关下发的管理员身份，普通飞牛用户无法打开 Cindy。
- **独立应用用户隔离**：Host 与 Agent 以非 `root` 的独立包用户（`cindy`）运行，不加入额外特权组，只能访问默认工作区和你在飞牛中显式授权的目录。
- **仅监听本机回环**：Host 只监听 `127.0.0.1`，不向局域网或公网直接暴露端口；所有请求经飞牛网关 Unix Socket 与 Adapter 的 `Origin` 校验和严格 CSP 保护。
- **本地凭据加密**：账号凭据加密保存在应用私有目录中，密钥由应用自管以实现 NAS 重启后无人值守自动恢复。拥有 NAS `root` 权限或物理磁盘的人可以解密这些凭据，请妥善保管管理员权限。

## 常见问题

<details>
<summary>中国大陆版和国际版有什么区别？装错了怎么办？</summary>

中国大陆版（`cn`）与国际版（`global`）使用彼此独立的 Cindy 账号体系。安装包在构建时已锁定区域，无法在应用内切换。如果下错区域，卸载后重新下载对应区域的 `.fpk` 安装即可。
</details>

<details>
<summary>升级或重装会丢失对话记录和登录状态吗？</summary>

不会。覆盖安装，或卸载时选择默认的「保留应用数据和登录凭据（推荐）」再重新安装，都会完整保留原有对话记录、设置和登录态。只有在卸载向导中明确选择「永久删除」时才会清理应用私有数据。
</details>

<details>
<summary>为什么左下角账号菜单提示「当前开发窗口与另一个 Cindy 实例共用账号数据…」？</summary>

这是上游 Cindy Web 端当前将多账号切换标记为不可用时的默认提示文案，不影响正常对话、模型使用与退出登录。待上游区分 Web 单账号模式与桌面开发态后会随版本更新消除。
</details>

<details>
<summary>右键「交给 Cindy」后，Agent 提示没有权限读取该文件怎么办？</summary>

右键「交给 Cindy」负责把文件路径快速带入新对话，但飞牛的沙箱与目录权限不会因右键自动放行。如果目标文件位于 Cindy 默认工作区之外，请在对话中通过文件/目录选择器授权对应目录，或在飞牛应用权限中开放访问。
</details>

<details>
<summary>遇到问题如何查看日志和反馈？</summary>

可在飞牛的日志/终端中查看 `/var/apps/cindy/var/logs/` 下的运行日志（包含 `adapter.log` 与 `host.log`）。提 [Issue](https://github.com/Hariketsu/cindy-fnos/issues/new/choose) 时请附上 fnOS 版本、CPU 架构、`.fpk` 文件名和脱敏后的日志片段（注意移除账号、Token、密码和内网地址）。
</details>

## 深入了解与参与开发

| 文档 | 内容 |
| --- | --- |
| [架构设计](docs/architecture.md) | 飞牛网关、Adapter、Bridge 与 Cindy Host 的请求路径和安全边界 |
| [适配计划](docs/plan.md) | 阶段目标、架构取舍与验收标准 |
| [开发与验证](docs/development.md) | 本地测试、Debian 12 构建机编译打包与开发 VM 验证指南 |
| [待办与上游事项](TODO.md) | 当前待收尾项与向上游 Cindy 提交的补丁追踪 |

## 声明与许可证

- 本项目为非官方社区移植，不隶属于 Cindy（XD Inc.）或飞牛（fnOS）官方。
- 本项目代码基于 [Apache-2.0](LICENSE) 许可开源。
- 上游 Cindy 版权归属、官方图标归属及构建期第三方组件说明见 [NOTICE](NOTICE) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
