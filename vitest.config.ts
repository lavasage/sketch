import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    env: { SKETCH_DISTRIBUTION_TESTS: mode === "distribution" ? "1" : "0" },
    include: ["services/**/*.test.ts", "apps/**/*.test.ts"],
  },
}));
