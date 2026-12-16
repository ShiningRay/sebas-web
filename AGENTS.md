# AGENTS.md

> 给 AI agent 读的仓库指南。本仓库是 Sebas 的 Web 管理台前端
> （React 19 + Vite 8 + TypeScript 7 + Tailwind CSS 4，pnpm），2026-12-17 自
> [ShiningRay/sebas](https://github.com/ShiningRay/sebas) 的 `web/` 子项目迁出。

## 与主仓的关系

- 代码在本仓，**契约与排期单源在主仓**：HTTP 契约 `docs/design/spec/09-admin-protocol.md` §9.3，
  提案与裁决 `docs/design/proposals/web-agent-console.md`（#650）。
- 涉契约的改动必须两边同步：本仓 `src/api/types.ts` / `src/api/commands.ts` ↔
  主仓 `src/admin/http/server.cr` 路由表与 `src/admin/service/*.cr` 载荷。
  未暴露字段显式 `null`，不把「没有」和「未暴露」混为一谈。
- 主仓二进制以构建产物快照方式嵌入本仓 `dist/`（manifest + sha256，接线待建）；主仓 CI 不装 Node。
- 跨仓关联：前端 PR 若关主仓 issue，正文写 `Fixes ShiningRay/sebas#<号>`。

## 质量门禁（每次提交前必跑）

```sh
pnpm install --frozen-lockfile
pnpm lint      # oxlint，0 error
pnpm build     # tsc -b + vite build 通过
```

## 约定

- 源码注释中文；界面文案过 i18n（中文原文直接作 key，英文典在 `src/i18n/en.ts`）。
- 工具链钉版：`mise.toml`（node）与 `package.json` 的 `packageManager`（pnpm）。
- Conventional Commits；主分支 `main`，squash 合并。
- 安全：永不提交 token/凭据；管理 token 只经设置页录入（localStorage `sebas.token`），
  不进 URL、不落日志；写命令一律 `Authorization: Bearer`。

## 目录结构

```
src/
  api/          # 命令调用封装与响应类型（与主仓路由/载荷逐条对应）
  components/   # 基础组件（shadcn/ui 基座）与页面
  i18n/         # 英文字典（中文原文作 key）
  lib/          # api 客户端、SSE、语义工具
  pages/        # 视图页（Accounts/Agents/Bindings/...）
```
