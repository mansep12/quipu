import { defineConfig } from "@playwright/test";

// LIVE=1 runs only the live project (real server and Stellar testnet); otherwise only the mock one.
// BASE_URL points the live project at a server that is already running, such as the published one.
const live = process.env.LIVE === "1";
const running = live ? process.env.BASE_URL : undefined;
const dist = (dir: string, port: number, extra = "") =>
  `NEXT_DIST_DIR=${dir} ${extra} pnpm exec next build && NEXT_DIST_DIR=${dir} pnpm exec next start -p ${port}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/e2e",
  reporter: [["list"]],
  retries: 0,
  use: { trace: "retain-on-failure" },
  projects: live
    ? [{ name: "live", testMatch: "live/**/*.spec.ts", timeout: 12 * 60_000, use: { baseURL: running ?? "http://localhost:3400" } }]
    : [{ name: "mock", testMatch: "mock/**/*.spec.ts", timeout: 90_000, fullyParallel: true, use: { baseURL: "http://localhost:3300" } }],
  webServer: running ? undefined : live
    ? { command: dist(".next-live", 3400), url: "http://localhost:3400", timeout: 300_000, reuseExistingServer: false }
    : { command: dist(".next-e2e", 3300, "NEXT_PUBLIC_MOCK=1"), url: "http://localhost:3300", timeout: 300_000, reuseExistingServer: false },
});
