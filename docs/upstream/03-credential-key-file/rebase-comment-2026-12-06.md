# PR #10429 变基说明评论草稿（2026-12-06）

已变基到最新 `main`（`64d736b463`，新提交 `eeba3f0113`、`52f12a6549`）解决 `#15681` 精简文档引入的冲突：

- `apps/host/src/credentials/store.mjs` 与 `apps/host/src/credentials/store.test.mjs`：无冲突，代码与测试逻辑未变。
- `docs/host/architecture-and-status.md`：已随 `#15681` 删除，本次移除对应文档修改。
- `docs/dev-rules/credentials-and-local-storage.md`：按 `#15681` 精简后的红线清单体例，在原规则下方浓缩为一条说明（保留文件头读取时机与适用路径不变），覆盖 `#15881` 中确认的边界（路径而非密钥值、普通文件与 `mode & 0o077 === 0`、失败返回 `CREDENTIAL_STORE_UNAVAILABLE` 且不回退密钥环或明文）。

验证（Debian 12 `linux-x86_64`，基于 `64d736b463`）：

```text
cd apps/host && node --import tsx --import ./src/loaders/register-raw.mjs --test src/credentials/*.test.mjs
结果：11 pass，0 fail

pnpm --filter @cindy/host typecheck
结果：PASS

pnpm check:dev-docs
结果：15 pass，0 fail

pnpm check:test-hygiene
结果：PASS (472 files within baseline)

pnpm check:engineering-guards
结果：PASS (12 strict rules 0 violations, 8 ratcheted rules within baseline)
```

已重新推送触发上游 CI，确认门见 #15881。
