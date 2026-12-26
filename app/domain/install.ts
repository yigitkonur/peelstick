// How a shop's MCP address gets into somebody's assistant. MCP has no install link of its own:
// every app made one, or none. These are the formats of December 2026.

export interface InstallTarget {
  id: "claude" | "chatgpt" | "cursor" | "vscode" | "lmstudio" | "goose" | "claude-code" | "codex" | "gemini-cli";
  name: string;
  /** Opens the app with everything filled in. The person still has to agree there. */
  href?: string;
  /** For a terminal. */
  command?: string;
  /** What to do by hand. */
  steps?: string[];
}

const base64 = (value: unknown) => btoa(JSON.stringify(value));

/** `url` is the shop's MCP address, `slug` its short name. */
export function installTargets({ name, slug, url }: { name: string; slug: string; url: string }): InstallTarget[] {
  const q = encodeURIComponent;
  return [
    {
      id: "claude", name: "Claude",
      href: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${q(name)}&connectorUrl=${q(url)}`,
      steps: ["Open Settings, then Connectors.", "Choose Add custom connector.", "Paste the address and add it. There is nothing to sign in to."],
    },
    {
      id: "chatgpt", name: "ChatGPT",
      steps: ["On the web, open Plugins and press the plus button.", "Choose Add custom MCP server.", "Paste the address, accept the warning and create it."],
    },
    { id: "cursor", name: "Cursor", href: `https://cursor.com/install-mcp?name=${q(slug)}&config=${q(base64({ url }))}` },
    { id: "vscode", name: "VS Code", href: `https://vscode.dev/redirect/mcp/install?name=${q(slug)}&config=${q(JSON.stringify({ type: "http", url }))}` },
    { id: "lmstudio", name: "LM Studio", href: `lmstudio://add_mcp?name=${q(slug)}&config=${q(base64({ url }))}` },
    { id: "goose", name: "Goose", href: `goose://extension?url=${q(url)}&type=streamable_http&id=${q(slug)}&name=${q(name)}` },
    { id: "claude-code", name: "Claude Code", command: `claude mcp add --transport http ${slug} ${url}` },
    { id: "codex", name: "Codex CLI", command: `codex mcp add ${slug} --url ${url}` },
    { id: "gemini-cli", name: "Gemini CLI", command: `gemini mcp add --transport http ${slug} ${url}` },
  ];
}
