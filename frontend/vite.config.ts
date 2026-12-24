import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * The API, cookies and passkeys are tied to "localhost", so a page opened on 127.0.0.1 can't
 * sign in ("Origin validation failed"). Send those page loads to the same path on localhost.
 */
function redirectLoopbackIp(): Plugin {
  return {
    name: "redirect-loopback-ip",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const port = /^127\.0\.0\.1:(\d+)$/.exec(req.headers.host ?? "")?.[1];
        const isPageLoad = req.method === "GET" && req.headers.accept?.includes("text/html");
        if (!port || !isPageLoad) return next();
        res.writeHead(302, { Location: `http://localhost:${port}${req.url ?? "/"}` });
        res.end();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Set by scripts/dev-local.mjs; plain `pnpm dev` uses the default API port.
  const apiUrl = loadEnv(mode, ".", "DEV_API_").DEV_API_URL ?? "http://localhost:4000";

  return {
    plugins: [react(), tailwindcss(), redirectLoopbackIp()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/api/ws": {
          target: apiUrl,
          ws: true,
          changeOrigin: false,
          rewrite: (path) => path.replace(/^\/api\/ws/, "/ws"),
        },
        "/api": {
          target: apiUrl,
          changeOrigin: false,
          rewrite: (path) => path.replace(/^\/api(?=\/(health|ready))/, ""),
        },
      },
    },
  };
});
