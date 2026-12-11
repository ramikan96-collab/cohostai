import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests never load the private KASA calendar code: the stub stands in for it.
export default defineConfig({
  resolve: { alias: { "virtual:kasa-bridge": fileURLToPath(new URL("./worker/kasa-stub.ts", import.meta.url)) } },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
