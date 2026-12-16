import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "server/**/*.test.ts"],
    // The server's tests run D1 through wrangler, which is told to stay quiet.
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
