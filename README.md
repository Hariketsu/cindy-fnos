<p align="center">
  <img src="fpk/ICON_256.PNG" alt="Cindy for fnOS" width="96">
</p>

<h1 align="center">Cindy for fnOS</h1>

<p align="center">
  <strong>在飞牛 NAS（fnOS）上原生运行 Cindy AI Agent</strong>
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

[Cindy](https://github.com/makecindy/cindy) 是一款免费、开源（Apache-2.0）的 AI Agent，支持持续任务执行、持久记忆、自定义伙伴、定时自动化、文档工坊、内置浏览器与 MCP 扩展，可自由选择 Cindy 官方模型服务或自带 API Key。

**Cindy for fnOS** 是 Cindy 面向飞牛 NAS（fnOS）的原生发行版本：在桌面端与移动端之外，为 Cindy 提供一个 7×24 小时在线的 NAS 常驻节点，并与飞牛的管理员权限体系、目录授权、文件管理器右键交接及主题语言深度集成。项目不长期分叉上游源码，持续跟踪官方发布并将通用适配回馈上游。

| NAS 本地任务与对话 | 文件管理器右键「交给 Cindy」 |
| --- | --- |
| ![Cindy 在飞牛 NAS 中的对话界面](docs/images/cindy-chat.png) | ![在飞牛文件管理器中右键交给 Cindy](docs/images/fnos-handoff.png) |

## 系统要求

- **飞牛 fnOS**：`1.2.0401` 或更高版本
- **CPU 架构**：`amd64`（x86_64）或 `arm64`（ARM）
- **Cindy 账号**：中国版或国际版账号（按账号区域选择对应安装包）
- **磁盘空间**：`.fpk` 安装包约 385 MB；安装后在 btrfs 上实占约 1.0 GB，在 64 KB 簇 ext4 上约占 2.3 GB

## 下载与安装

从 [Releases](https://github.com/Hariketsu/cindy-fnos/releases) 下载对应 `.fpk` 安装包，在飞牛应用中心手动安装。

### 选择安装包

> [!IMPORTANT]
> **中国版（`cn`）与国际版（`global`）账号互不相通**。每个安装包在构建时锁定对应区域，安装后无法切换，请按账号区域与 NAS 架构下载对应文件。

| 文件名 | 账号区域 | NAS 架构 |
| --- | --- | --- |
| `cindy-<版本>-cn-amd64.fpk` | 中国版（微信 / 手机号等） | x86_64（Intel / AMD） |
| `cindy-<版本>-cn-arm64.fpk` | 中国版（微信 / 手机号等） | ARM64 |
| `cindy-<版本>-global-amd64.fpk` | 国际版（Apple / Google 等） | x86_64（Intel / AMD） |
| `cindy-<版本>-global-arm64.fpk` | 国际版（Apple / Google 等） | ARM64 |

### 安装步骤

1. 从 [Releases](https://github.com/Hariketsu/cindy-fnos/releases) 下载对应 `.fpk` 与 `SHA256SUMS.txt`（可选校验：`sha256sum -c SHA256SUMS.txt`）。
2. 打开飞牛 **应用中心** → 点击右上角 **手动安装** → 上传下载的 `.fpk`。
3. 在安装向导中确认版本区域与文件权限范围，等待安装完成。
4. 点击飞牛桌面上的 **Cindy** 图标（或 **Cindy（新标签页）** 全屏入口），完成 Cindy 账号登录即可开始使用。

### 升级与卸载

- **保留数据升级 / 重装**：直接手动安装新版本，或在应用中心卸载时保持默认选项 **「保留应用数据和登录凭据（推荐）」** 后再安装新包，对话记录、本地数据库、设置与登录态都会完整保留。
- **永久清除数据**：在卸载向导中选择 **「永久删除」**，会清理应用私有数据目录中的对话记录、设置、登录凭据和加密密钥；应用数据目录之外的飞牛共享工作区文件不会被删除。

## 能力范围

fnOS 版后台基于 Cindy 官方的无界面 Host 运行。桌面端能力正随上游逐步迁移至 Host，当前范围如下：

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 对话、持续任务、流式回复、历史记录与权限确认 | 支持 | NAS 后台常驻运行，支持停止、审批弹窗与重启自动恢复 |
| 内置浏览器工具（`cindy_browser`） | 支持 | 基于随包内置的无头 Chromium 在 NAS 本地运行，支持打开网页、读取页面与截图 |
| 账号登录（中国版 / 国际版） | 支持 | 原版网页登录，升级与保留数据重装自动保留登录态 |
| Cindy 官方模型与自定义供应商（BYOK） | 支持 | 支持供应商排序、自带 API Key 接入与模型列表拉取 |
| 完整设置项（全部 18 页） | 支持 | 含用量计费、用量历史、存储空间、个性化/记忆、内置工具与自定义 MCP 等 |
| 定时自动化与伙伴 | 支持 | 界面与后台调度均已接入 |
| 飞牛系统集成 | 支持 | 管理员鉴权、窗口标题、主题/语言感知、目录/文件授权、右键「交给 Cindy」 |
| 内置 Agent Harness：Pi | 支持 | 默认内置 |
| 内置 Agent Harness：Claude Code / Codex | 不内置 | 为控制安装包体积仅内置 Pi |
| 插件市场安装、多设备远程控制、IM 机器人实连 | 跟随上游 | 界面正常展示，后台能力随上游 Host 逐步开放 |
| 截屏、桌面键鼠操控 | 不支持 | NAS 无图形桌面环境 |

## 安全模型

- **仅管理员可用**：Adapter 校验飞牛网关下发的管理员身份，非管理员账号无法访问 Cindy。
- **独立应用用户隔离**：Host 与 Agent 以非 `root` 的独立应用用户（`cindy`）运行，不加入额外特权组，只能访问默认工作区和显式授权的目录；私钥与本地数据库均为 `0600` 权限。
- **回环监听与来源校验**：Host 仅监听 `127.0.0.1`；外部请求经飞牛网关 Unix Socket 进入，受 Adapter 的 `Origin` 校验与严格 CSP 约束。
- **本地凭据加密**：账号凭据加密保存在应用私有目录中，密钥由应用自管以支持 NAS 重启后无人值守恢复。拥有 NAS `root` 权限或物理磁盘的人可解密这些凭据，请妥善保护管理员权限。

## 常见问题

<details>
<summary>中国版和国际版有什么区别？装错了怎么办？</summary>

中国版（`cn`）与国际版（`global`）使用独立的 Cindy 账号体系。安装包在构建时锁定区域，安装后无法切换；如下载错误，卸载后重新安装对应区域的 `.fpk` 即可。
</details>

<details>
<summary>升级或重装会丢失对话记录和登录态吗？</summary>

不会。覆盖安装，或卸载时保持默认的「保留应用数据和登录凭据（推荐）」再重新安装，都会完整保留原有数据与登录态。仅在卸载向导中选择「永久删除」时才会清除应用私有数据。
</details>

<details>
<summary>为什么左下角账号菜单显示「当前开发窗口与另一个 Cindy 实例共用账号数据…」？</summary>

这是上游 Cindy Web 端当前将多账号切换标记为不可用时的默认提示文案，不影响正常对话、模型使用与退出登录。待上游区分 Web 单账号模式与桌面开发态后会随版本更新消除。
</details>

<details>
<summary>右键「交给 Cindy」后，Agent 提示无权读取该文件怎么办？</summary>

右键「交给 Cindy」只负责将文件路径快速带入新对话，不会绕过飞牛的目录权限隔离。若目标文件位于默认工作区之外，请在对话中通过飞牛目录/文件选择器授权对应目录，或在飞牛应用权限设置中开放访问。
</details>

<details>
<summary>遇到问题如何查看日志和反馈？</summary>

运行日志位于 `/var/apps/cindy/var/logs/`（`adapter.log`、`host.log`、`lifecycle.log`）。提交 [Issue](https://github.com/Hariketsu/cindy-fnos/issues/new/choose) 时请附上 fnOS 版本、CPU 架构、`.fpk` 文件名及脱敏后的日志片段（移除账号、Token、密码和内网地址）。
</details>

## 文档与上游协作

| 文档 | 内容 |
| --- | --- |
| [架构设计](docs/architecture.md) | 飞牛网关、Adapter、Bridge 与 Cindy Host 的请求路径与安全边界 |
| [适配计划](docs/plan.md) | 阶段目标、架构取舍与验收标准 |
| [开发与验证](docs/development.md) | 本地测试、Debian 12 构建机编译打包与开发 VM 验证指南 |
| [待办与上游事项](TODO.md) | 剩余验证项与向上游 `makecindy/cindy` 提交的补丁追踪 |

## 声明与许可证

- 本项目当前由社区维护，尚未隶属于 Cindy（XD Inc.）或飞牛（fnOS）官方。
- 本项目代码采用 [Apache-2.0](LICENSE) 许可开源，与上游 Cindy 保持一致。
- 上游 Cindy 版权归属、官方图标归属及构建期第三方组件说明见 [NOTICE](NOTICE) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
