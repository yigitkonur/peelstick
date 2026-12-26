import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  // Fourteen routes fit in the first answer. Looking them up one by one costs a round trip each and,
  // right after a release, sends the visitor back to the page they were leaving.
  routeDiscovery: { mode: "initial" },
} satisfies Config;
