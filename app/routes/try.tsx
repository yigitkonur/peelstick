import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import { FLOWERS_SEED, PIZZA_SEED, SEEDS } from "~/domain/trades";
import { directory, sameOrigin, sessionCookie, shopObject, visitor } from "~/lib/site.server";
import { Footer, Header } from "~/ui/bits";
import { SignBoard } from "~/ui/sign";
import type { Route } from "./+types/try";
import { readable } from "../../workers/crypto";

export const meta: Route.MetaFunction = () => [
  { title: "Try an order: assistant, customer and counter side by side" },
  { name: "description", content: "Open your own copy of a pizzeria or a florist and play both sides, the customer and the shop. No account needed." },
];

export async function action({ request }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  const seed = SEEDS[String((await request.formData()).get("shop"))];
  if (!seed) throw data(null, { status: 400 });
  // Generous, because a whole mobile network can stand behind one address.
  const allowed = await directory().allow([{ key: `try|${visitor(request)}`, limit: 60, windowMs: 3_600_000 }]);
  if (!allowed.ok) return data({ error: "Too many trial shops were opened from your connection in the last hour. Try again a little later." }, { status: 429 });
  const slug = `try-${readable(10).toLowerCase()}`;
  const shop = { ...seed(), slug, demo: "sandbox" as const, createdAt: Date.now() };
  const made = await shopObject(slug).create(shop);
  if (!made.ok) throw data(null, { status: 409 });
  await directory().register({ slug, name: shop.name, trade: shop.trade, demo: "sandbox" });
  return redirect(`/${slug}/try`, { headers: { "set-cookie": sessionCookie(slug, made.session) } });
}

const CHOICES = [
  { slug: PIZZA_SEED, button: "Try the pizzeria", text: "Slices to Greenpoint, a pie that is too far to deliver, and an assistant that cheats." },
  { slug: FLOWERS_SEED, button: "Try the florist", text: "Roses for Mum, a wreath for Saturday at 2 pm, and an assistant that cheats." },
];

export default function Try({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const [query] = useSearchParams();
  const opening = navigation.state !== "idle" ? navigation.formData?.get("shop") : null;
  // Whoever comes from one of the example shops finds that one first.
  const choices = query.get("shop") === FLOWERS_SEED ? [...CHOICES].reverse() : CHOICES;
  return (
    <>
      <Header />
      <main className="wrap">
        <h1 style={{ marginTop: 28, maxWidth: "15ch" }}>Be the customer and the shop</h1>
        <p style={{ marginTop: 26, fontSize: 19, maxWidth: "60ch" }}>
          Pick a shop and get your own copy of it. An assistant takes the order, you confirm it on the customer's phone, and the slip lands on the counter, where you accept it. You also see every MCP request behind it. No account needed, and the copy is deleted after 24 hours.
        </p>
        {actionData?.error ? <p className="notice bad" role="alert" style={{ marginTop: 20 }}>{actionData.error}</p> : null}
        <Form method="post" className="try-pick">
          {choices.map(({ slug, button, text }) => {
            const shop = SEEDS[slug]!();
            return (
              <button key={slug} name="shop" value={slug} disabled={opening != null}>
                <SignBoard name={shop.name} sign={shop.sign} height="30cqi" />
                <span>
                  <span style={{ display: "block", marginBottom: 14, maxWidth: "46ch" }}>{text}</span>
                  <span className="btn">{opening === slug ? "Opening your copy" : button}</span>
                </span>
              </button>
            );
          })}
        </Form>
      </main>
      <Footer />
    </>
  );
}
