import { defineConfig } from "vitest/config";

// Unit tests only. tests/e2e needs a running server and has its own command.
export default defineConfig({ test: { include: ["tests/*.test.ts"], environment: "node" } });
