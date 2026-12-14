import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { DEVICE_USERS, E2E_PASSWORD } from "./e2e/deviceUsers";

/**
 * Device tests: the same user flows on the three devices of
 * openspec/workflow.toml (desktop-web, iphone-web, android-web).
 *
 * They start their own API (port 3101) on a throwaway `<db>_e2e` database,
 * reset and seeded on every run, and a production build of the web app
 * (port 5174), so they never touch `pnpm dev` or its data.
 */

const API_PORT = 3101;
const WEB_PORT = 5174;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const apiDir = join(import.meta.dirname, "../api");
// Servers run as `exec node …`, never under a pnpm wrapper: pnpm does not pass
// the stop signal on, which leaves the servers running after the tests.
const viteBin = join(
  dirname(createRequire(import.meta.url).resolve("vite/package.json")),
  "bin/vite.js",
);

/** E2E_DATABASE_URL, else DATABASE_URL (env, then apps/api/.env) renamed to `<db>_e2e`. */
function e2eDatabaseUrl(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL;
  let base = process.env.DATABASE_URL;
  const apiEnvFile = join(apiDir, ".env");
  if (base === undefined && existsSync(apiEnvFile)) {
    const line = readFileSync(apiEnvFile, "utf8")
      .split("\n")
      .find((l) => l.startsWith("DATABASE_URL="));
    base = line?.slice("DATABASE_URL=".length).trim();
  }
  if (!base) {
    throw new Error(
      "Set DATABASE_URL or E2E_DATABASE_URL (or create apps/api/.env) for the device tests",
    );
  }
  const url = new URL(base);
  url.pathname = `/${url.pathname.slice(1).replace(/_e2e$/, "")}_e2e`;
  return url.toString();
}

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : undefined,
  reporter: isCI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: WEB_URL,
    locale: "en-US",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-web",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    { name: "iphone-web", use: { ...devices["iPhone 15"] } },
    { name: "android-web", use: { ...devices["Pixel 7"] } },
  ],
  // Started in this order: the API command also builds the web app.
  webServer: [
    {
      command: [
        "pnpm turbo run build --filter=@repo/api --filter=@repo/web --output-logs=errors-only",
        `node dist/scripts/prepareDeviceE2e.js ${Object.values(DEVICE_USERS).join(" ")}`,
        "exec node dist/main.js",
      ].join(" && "),
      cwd: apiDir,
      url: `http://localhost:${API_PORT}/api/health`,
      timeout: 240_000,
      reuseExistingServer: !isCI,
      stdout: "ignore",
      stderr: "pipe",
      env: {
        NODE_ENV: "test",
        PORT: String(API_PORT),
        DATABASE_URL: e2eDatabaseUrl(),
        DB_MIGRATIONS_RUN: "false",
        DB_LOGGING: "false",
        REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
        CORS_ORIGIN: WEB_URL,
        AUTH_HMAC_SECRET: "device-e2e-secret-that-is-at-least-32-characters",
        SESSION_COOKIE_SECURE: "false",
        TRUST_PROXY: "false",
        E2E_USER_PASSWORD: E2E_PASSWORD,
      },
    },
    {
      command: `exec node ${viteBin} preview --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      timeout: 60_000,
      reuseExistingServer: !isCI,
      env: { API_PROXY_TARGET: `http://localhost:${API_PORT}` },
    },
  ],
});
