import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The device tests (e2e/, Playwright) run their own API on another port.
const apiTarget = process.env.API_PROXY_TARGET ?? "http://localhost:3000";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
