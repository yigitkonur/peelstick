// The simulator's MCP client. Runs in the visitor's browser and calls the shop's public
// address over HTTP, exactly like a foreign assistant would.

export interface WireEntry {
  id: number;
  name: string;
  request: unknown;
  response: unknown;
  status: number;
  ms: number;
  /** How often the same question got the same answer in a row, while waiting for a person. */
  times?: number;
}

export interface ToolResult {
  resultType?: "complete" | "input_required";
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  inputRequests?: Record<string, { method: string; params: { url?: string; message?: string } }>;
}

let id = 0;
export const nextId = () => ++id;

type Answer = { result?: ToolResult; error?: { code: number; message: string } };

export const callTool = (
  slug: string, name: string, args: Record<string, unknown>, log: (e: WireEntry) => void,
  extra: { inputResponses?: Record<string, unknown> } = {}, signal?: AbortSignal,
): Promise<Answer> => rpc(slug, "tools/call", { name, arguments: args, ...extra }, log, signal);

export async function rpc(slug: string, method: string, params: Record<string, unknown>, log: (e: WireEntry) => void, signal?: AbortSignal): Promise<Answer> {
  const tool = typeof params.name === "string" ? params.name : null;
  const request = {
    jsonrpc: "2.0", id: nextId(), method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { name: "simulator", title: "Trial assistant", version: "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": { elicitation: { url: {} } },
      },
    },
  };
  const start = performance.now();
  const response = await fetch(`/${slug}/mcp`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28", "mcp-method": method, "x-peelstick-source": "simulator",
      ...(tool ? { "mcp-name": tool } : {}),
    },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });
  const body = (await response.json().catch(() => ({ error: { code: response.status, message: "The server sent something unexpected." } }))) as Answer;
  log({ id: request.id, name: tool ?? method, request, response: body, status: response.status, ms: Math.round(performance.now() - start) });
  return body;
}
