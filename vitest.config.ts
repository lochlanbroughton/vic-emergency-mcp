import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Plain Node test runs: the Durable Object base class comes from a shim.
    alias: { "cloudflare:workers": fileURLToPath(new URL("./tests/helpers/cloudflare-workers-shim.ts", import.meta.url)) },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
