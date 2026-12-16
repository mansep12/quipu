import { defineConfig } from "vitest/config"

// app/e2e belongs to Playwright.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } })
