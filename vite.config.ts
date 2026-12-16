import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import path from 'node:path'

// https://vite.dev/config/
// dev 代理：/api → 本机 sebas gateway（默认 127.0.0.1:18790，可用
// SEBAS_GATEWAY_TARGET 覆盖）。生产构建产物由 Crystal 侧编译期嵌入，同源无 CORS。
const gatewayTarget = process.env.SEBAS_GATEWAY_TARGET ?? 'http://127.0.0.1:18790'

// 请求日志插件：打印非模块流量（/api 代理与页面文档）的方法、路径、状态码、耗时；
// 模块加载（/src、/node_modules、/@vite、/@fs、HMR 时间戳请求）不刷屏。
function requestLogger(): Plugin {
  return {
    name: 'sebas-request-logger',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const start = Date.now()
        res.on('finish', () => {
          const url = req.originalUrl ?? req.url ?? ''
          if (/^\/(@vite|@fs|node_modules|src)/.test(url) || url.includes('?t=')) return
          server.config.logger.info(`${req.method} ${url} → ${res.statusCode} (${Date.now() - start}ms)`)
        })
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), requestLogger()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: gatewayTarget,
        changeOrigin: false,
        ws: false,
      },
    },
  },
})
