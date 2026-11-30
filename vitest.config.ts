import { defineConfig } from "vitest/config";

// Engine/grading tests are pure TS — keep them off the Cloudflare/Vite app config.
export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
