import { env } from "cloudflare:workers";
import { data } from "react-router";
import { DAY } from "~/domain/hours";
import { directory, llmReady, loadShop, originOf, sameOrigin, sessionOf, shopObject, visitor } from "~/lib/site.server";
import { BudgetSpent, runAgent, type AgentEvent } from "../../workers/agent";
import type { Route } from "./+types/simulator-message";

/** One message to the simulator's assistant. Answers with one JSON event per line, as things happen. */
export async function action({ request, params }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  const { shop } = await loadShop(params.slug);
  const stub = shopObject(params.slug);
  // Only the person who runs this shop may talk to it here, so the model is not a public one.
  if (!(await stub.authorized(sessionOf(request)))) throw data(null, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { chat?: unknown; text?: unknown };
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 600) : "";
  const chat = typeof body.chat === "string" && /^[\w-]{8,64}$/.test(body.chat) ? body.chat : null;
  if (!text || !chat) throw data(null, { status: 400 });

  const refuse = (message: string) => Response.json({ type: "error", text: message } satisfies AgentEvent, { headers: { "content-type": "application/x-ndjson" } });
  if (!llmReady()) return refuse("Free text is switched off on this server. Pick one of the ready conversations, their calls are just as real.");
  const allowed = await directory().allow([
    { key: `chat|${visitor(request)}`, limit: 25, windowMs: DAY },
  ]);
  if (!allowed.ok) return refuse("You have sent 25 messages today. Come back tomorrow or pick one of the ready conversations.");
  // One message can take several model calls, so the shared budget counts calls. Nobody gets more than a fifth of it.
  const budget = Number(env.LLM_DAILY_CALLS);
  const mayCall = async () => (await directory().allow([
    { key: `calls|${visitor(request)}`, limit: Math.ceil(budget / 5), windowMs: DAY }, { key: "model", limit: budget, windowMs: DAY },
  ])).ok;

  const history = JSON.parse((await stub.chat(chat)) ?? "[]") as Parameters<typeof runAgent>[1];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: AgentEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        const next = await runAgent({ shop, stub: stub as never, origin: originOf(request), source: "simulator" }, history, text, emit, mayCall);
        await stub.saveChat(chat, JSON.stringify(next));
      } catch (e) {
        const spent = e instanceof BudgetSpent;
        if (!spent) console.error("simulator", e);
        emit({ type: "error", text: spent ? "Free text has used up its budget for today. The ready conversations still work." : "The assistant could not answer. Send your message again or pick a ready conversation." });
      }
      emit({ type: "end" });
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
