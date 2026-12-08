# PR #10429 变基说明评论记录（2026-12-08）

> 状态：**已发出**（经用户确认）：https://github.com/makecindy/cindy/pull/10429#issuecomment-7514447957
> 后续补充：首次推送 `07760a52ba` 触发主干新增的 `prodNonBigintInode` 门禁（`store.mjs` 的 `revision()` 读取 `.ino`，要求同文件 `statSync` 全部传 `{ bigint: true }`），已修正 `readCredentialKeyFile` 为 `fs.statSync(file, { bigint: true })` / `stat.mode & 0o077n` 并重推为 `5b08b1488b`、`42455f7cda`（基线 `cad544912e`），上游 CI 33/33 全绿。

已变基到最新 `main`（`cad544912e`，新提交 `3ffa3f0973`、`07760a52ba`）以适配 `#16487` 零普通注释门禁：

- 清理了本 PR 在 `apps/host/src/credentials/store.mjs` 与 `apps/host/src/credentials/store.test.mjs` 中新增的普通注释（保留 `createCredentialStore` 的 `@param`/`@returns` JSDoc 类型块）。
- 凭据密钥文件读取逻辑、测试断言与 `docs/dev-rules/credentials-and-local-storage.md` 规则条款均未变化。
