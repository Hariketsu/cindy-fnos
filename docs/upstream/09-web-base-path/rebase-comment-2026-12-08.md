# PR #11047 变基说明评论记录（2026-12-08）

> 状态：**已发出**（经用户确认）：https://github.com/makecindy/cindy/pull/11047#issuecomment-7514448791
> 后续补充：首次推送 `2b0c1adc04` 时 `Host regressions (windows-latest, 1/2)` 在无关用例 `apps/host/src/agent/learn-cores.test.ts:30:10` 失败；已变基到最新 `main`（`69791ca780`，新提交 `80f2e62044`）重推触发 CI，上游 CI 40/40 全绿。

已变基到最新 `main`（`cad544912e`，新提交 `2b0c1adc04`）解决 `#16487` 全仓注释清理引入的冲突并适配零普通注释门禁：

- 清理了本 PR 在 `apps/web/shim.js` 与 `apps/host/src/web-shim.test.mjs` 中新增的普通注释。
- 代码与测试逻辑未变（已核对最新 `main` 的 `apps/web/shim.js` 无新增未包裹 `withBase(...)` 的根路径请求）。
