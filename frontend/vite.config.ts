import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env

const apiProxyTarget =
  runtimeEnv?.VITE_API_PROXY_TARGET
  ?? 'http://127.0.0.1:8000'

const buildBasePath = runtimeEnv?.VITE_APP_BASE_PATH ?? '/intelligence/'
const normalizedBuildBasePath = buildBasePath.slice(-1) === '/' ? buildBasePath : `${buildBasePath}/`

export default defineConfig(({ command }) => ({
  base: command === 'build' ? normalizedBuildBasePath : '/',
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: apiProxyTarget, changeOrigin: true },
      '/health': { target: apiProxyTarget, changeOrigin: true },
      '/ready': { target: apiProxyTarget, changeOrigin: true },
      '/rag': {
        target: apiProxyTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/rag/, '/api/rag'),
      },
      '/agentic': {
        target: apiProxyTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/agentic/, '/api/agentic'),
      },
    },
  },
}))
