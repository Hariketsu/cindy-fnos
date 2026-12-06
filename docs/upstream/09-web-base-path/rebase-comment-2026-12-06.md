# PR #11047 变基说明评论草稿（2026-12-06）

已变基到最新 `main`（`64d736b463`，新提交 `d6b38b50c1`）解决 `#15681` 精简文档引入的冲突：

- `apps/web/shim.js` 与 `apps/host/src/web-shim.test.mjs`：无冲突，代码与测试逻辑未变（已核对 `main` 上无新增未包裹的 `/api`、`/chat`、`/events`、`/connect` 根路径请求）。
- `docs/host/README.md`：已随 `#15681` 删除，本次移除对应文档修改。

验证（Debian 12 `linux-x86_64`，基于 `64d736b463`）：

```text
cd apps/host && node --import tsx --import ./src/loaders/register-raw.mjs --test src/web-shim.test.mjs
结果：25 pass，0 fail

pnpm --filter @cindy/host typecheck
结果：PASS

pnpm check:dev-docs
结果：15 pass，0 fail

pnpm check:test-hygiene
结果：PASS (472 files within baseline)

pnpm check:engineering-guards
结果：PASS (12 strict rules 0 violations, 8 ratcheted rules within baseline)

pnpm check:host-channels
结果：1719 channels, unresolved=0
```

已重新推送触发上游 CI，确认门见 #12792。
