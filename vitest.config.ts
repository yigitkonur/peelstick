import { defineConfig } from "vitest/config";

// Unit tests only. tests/e2e needs a running server and has its own command.
// Drawing every sticker in every lettering takes a while on a small machine, hence the time.
export default defineConfig({ test: { include: ["tests/*.test.ts"], environment: "node", testTimeout: 60_000 } });
