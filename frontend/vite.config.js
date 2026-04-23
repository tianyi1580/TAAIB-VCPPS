var _a, _b, _c;
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
var runtimeEnv = (_a = globalThis.process) === null || _a === void 0 ? void 0 : _a.env;
var apiProxyTarget = (_b = runtimeEnv === null || runtimeEnv === void 0 ? void 0 : runtimeEnv.VITE_API_PROXY_TARGET) !== null && _b !== void 0 ? _b : 'http://127.0.0.1:8000';
var buildBasePath = (_c = runtimeEnv === null || runtimeEnv === void 0 ? void 0 : runtimeEnv.VITE_APP_BASE_PATH) !== null && _c !== void 0 ? _c : '/intelligence/';
var normalizedBuildBasePath = buildBasePath.slice(-1) === '/' ? buildBasePath : "".concat(buildBasePath, "/");
export default defineConfig(function (_a) {
    var command = _a.command;
    return ({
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
                    rewrite: function (path) { return path.replace(/^\/rag/, '/api/rag'); },
                },
                '/agentic': {
                    target: apiProxyTarget,
                    changeOrigin: true,
                    rewrite: function (path) { return path.replace(/^\/agentic/, '/api/agentic'); },
                },
            },
        },
    });
});
