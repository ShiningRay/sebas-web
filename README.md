# sebas-web

Web admin console frontend for [Sebas](https://github.com/ShiningRay/sebas) —
React 19 + Vite 8 + TypeScript 7 + Tailwind CSS 4, package manager pnpm.

中文要点：本仓库是 Sebas Web 管理台前端，原为 sebas 主仓 `web/` 子项目，
2026-12-17 迁出为独立仓库。API 契约单源仍在主仓：
[09-admin-protocol.md §9.3](https://github.com/ShiningRay/sebas/blob/main/docs/design/spec/09-admin-protocol.md)
与 [web-agent-console.md](https://github.com/ShiningRay/sebas/blob/main/docs/design/proposals/web-agent-console.md)（提案 #650）。

## Commands

```sh
pnpm install
pnpm dev      # dev server at http://localhost:5173
pnpm build    # type-check (tsc -b) + production build to dist/
pnpm lint     # oxlint
```

## Run locally (dev)

```sh
# 1) 编译并启动网关（任意有效配置；token 必须经环境变量，缺省 fail-closed）
crystal build -o bin/sebas src/main.cr
SEBAS_HTTP_TOKEN=<token> ./bin/sebas gateway --config config.yaml   # 默认 http 127.0.0.1:18790

# 2) 启动 React 控制台（/api 代理到网关；网关端口非 18790 时用 env 覆盖）
SEBAS_GATEWAY_TARGET=http://127.0.0.1:18890 pnpm dev

# 3) 浏览器打开 http://localhost:5173/ ，在「设置」页录入同一个 token
```

中文要点：token 经设置页录入（localStorage `sebas.token` 持久化，清空即删）；
`SEBAS_HTTP_TOKEN` 是网关侧唯一 token 来源；`SEBAS_GATEWAY_TARGET` 只影响 dev 代理。
生产形态是主仓二进制同源同端口提供本仓构建产物，无 CORS。

## Release to the binary (planned)

构建产物按快照接回主仓 `src/admin/web/static/` 编译期嵌入
（manifest：版本、源提交、sha256），主仓 CI/release 不装 Node。
接线工作包待建，当前主仓二进制内嵌的仍是零构建面板。
