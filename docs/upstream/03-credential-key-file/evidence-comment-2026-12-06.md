# #15881 / #10429 实机无人值守恢复验证证据草稿（2026-12-06）

补充 #15881 中提到的「含本 PR 的上游候选构建」完整实机验收记录（不含任何第三方补丁，纯上游 `52f12a6549` 独立 Host 产物）：

### 环境与构建
- **代码版本**：`52f12a6549`（`main` `64d736b463` + 本 PR 两个提交）
- **构建产物**：在 Debian 12 `linux-x86_64` 上按上游脚本构建独立 Host（`VITE_CINDY_AUTH_REGION=global`、`CINDY_HOST_HARNESSES=pi-bin,ripgrep-bin`、`pnpm --filter @cindy/host build --region global`）
- **运行环境**：无图形 `x86_64` Linux（fnOS / Debian 12，内核 `6.18.18`，无桌面会话、无 Secret Service），所有命令均在 `env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=...` 下执行（不继承 `DISPLAY` / `DBUS_SESSION_BUS_ADDRESS`）

### 验收步骤与实测输出

1. **未配置密钥文件（默认行为不变）**与 **权限过宽（`0644`）fail-closed 对照**：
   ```text
   # 未设置 CINDY_HOST_CREDENTIAL_KEY_FILE
   cindy-host login failed: Unlock the system keyring before connecting Cindy Host.

   # 密钥文件 chmod 644
   cindy-host login failed: Cannot use credential key file /opt/cindy-pr10429-verify/credential.key: readable or writable by group or others; run chmod 600 on it
   ```

2. **`0600` 密钥文件完成登录并写入 `v11` 加密凭据**（重启前开机时间 `2026-12-06 16:52:02`）：
   ```text
   $ env -i PATH=... HOME=... CINDY_HOST_DATA_DIR=... CINDY_HOST_CREDENTIAL_KEY_FILE=.../credential.key \
     ./cindy-host login --no-open --method=apple
   Signed in (global). Cindy host will reuse this login on restart.
   Profile: /opt/cindy-pr10429-verify/data

   $ ls -la data/safe-storage/
   -rw------- 1 cindy-fnos Users 1284 Dec  6 17:22 data/safe-storage/cindy_auth_accounts_v1.enc
   -rw------- 1 cindy-fnos Users  196 Dec  6 17:22 data/safe-storage/cindy_auth_session_v1.enc
   # 两个文件的 base64 前缀均为 djEx（对应 v11 密文头）
   ```

3. **整机重启虚拟机后，以同一密钥文件免重登恢复**（重启后开机时间 `2026-12-06 17:23:47`）：
   ```text
   $ env -i PATH=... HOME=... CINDY_HOST_DATA_DIR=... CINDY_HOST_CREDENTIAL_KEY_FILE=.../credential.key \
     CINDY_HOST_PORT=13456 ./cindy-host serve
   cindy-host listening on http://127.0.0.1:13456

   $ curl -fsS http://127.0.0.1:13456/health
   {"status":"ok","service":"cindy-host"}

   $ env -i PATH=... HOME=... CINDY_HOST_DATA_DIR=... CINDY_HOST_CREDENTIAL_KEY_FILE=.../credential.key \
     ./cindy-host status
   authenticated: true
   realm: global
   running: true
   region: global
   address: http://127.0.0.1:13456
   outbound proxy: no proxy environment variables; system proxy settings and PAC are not read on this platform
   legacy plugins missing approval receipts: 0
   Chromium sandbox: ready
   ```

以上验证表明：基于含本 PR 的上游独立构建，在无 Secret Service 的 Linux 上可通过 `0600` 密钥文件完成登录、写入 `v11` 密文，并在整机重启后使用同一密钥文件直接恢复已登录状态，无需重新登录。
