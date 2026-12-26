import { useEffect, useState } from "react";
import { data, Link, redirect, useFetcher } from "react-router";
import { editable, shopInput, type ShopInput } from "~/domain/validate";
import { clearCookie, directory, loadShop, originOf, sameOrigin, sessionCookie, sessionOf, shopObject } from "~/lib/site.server";
import { CopyField, Footer, Header } from "~/ui/bits";
import { firstProblem, ShopEditor, type EditorProblem } from "~/ui/editor";
import { SignBoard } from "~/ui/sign";
import type { SaveResult } from "../../workers/shop";
import type { Route } from "./+types/settings";

export async function loader({ request, params }: Route.LoaderArgs) {
  const { shop } = await loadShop(params.slug);
  if (!(await shopObject(params.slug).authorized(sessionOf(request)))) throw redirect(`/${params.slug}/login`);
  return { shop, origin: originOf(request) };
}

export const meta: Route.MetaFunction = ({ loaderData }) => [{ title: `Menu and settings, ${loaderData?.shop.name ?? ""}` }, { name: "robots", content: "noindex" }];

type Reply = { ok: boolean; message?: string; revision?: number; key?: string };

export async function action({ request, params }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  const object = shopObject(params.slug);
  const session = sessionOf(request);
  const body = (await request.json().catch(() => null)) as { intent: "save"; shop: ShopInput; revision: number } | { intent: "key" } | { intent: "delete" } | null;
  if (!body) throw data(null, { status: 400 });
  if (body.intent === "key") {
    const r = await object.rotateKey(session);
    if (!r.ok) throw redirect(`/${params.slug}/login`);
    return data<Reply>({ ok: true, key: r.key }, { headers: { "set-cookie": sessionCookie(params.slug, r.session), "cache-control": "no-store" } });
  }
  if (body.intent === "delete") {
    if (!(await object.close(session)).ok) throw redirect(`/${params.slug}/login`);
    await directory().forget(params.slug);
    return redirect("/", { headers: { "set-cookie": clearCookie(params.slug) } });
  }
  const r = (await object.save(session, body.shop, body.revision)) as SaveResult;
  if (r.ok) return data<Reply>({ ok: true, revision: r.shop.revision });
  if (r.reason === "auth") throw redirect(`/${params.slug}/login`);
  return data<Reply>({ ok: false, message: r.reason === "stale" ? "The shop was changed on another screen while you were editing. Reload this page and make your changes again." : (r.message ?? "It was not saved. Try again.") }, { status: 409 });
}

export const shouldRevalidate = () => false;

export default function Settings({ loaderData: { shop, origin } }: Route.ComponentProps) {
  const [value, setValue] = useState<ShopInput>(() => editable(shop));
  const [saved, setSaved] = useState(() => JSON.stringify(editable(shop)));
  const [problem, setProblem] = useState<EditorProblem | null>(null);
  const save = useFetcher<Reply>();
  const rotate = useFetcher<Reply>();
  const remove = useFetcher();
  const [typed, setTyped] = useState("");
  // Kept apart from the last answer: a refused save must not bring back the revision this page began with.
  const [revision, setRevision] = useState(shop.revision);
  // The version on its way to the shop. It counts as saved only when the shop has said so.
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    if (!save.data) return;
    if (save.data.revision && sent) { setRevision(save.data.revision); setSaved(sent); }
    setSent(null);
    // Runs once for every answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.data]);
  const savedName = (JSON.parse(saved) as ShopInput).name.trim();
  const dirty = JSON.stringify(value) !== saved;
  const busy = sent !== null || save.state !== "idle";

  const submit = () => {
    const parsed = shopInput.safeParse(value);
    if (!parsed.success) return setProblem(firstProblem(parsed.error.issues, value));
    setProblem(null);
    setSent(JSON.stringify(value));
    void save.submit(JSON.parse(JSON.stringify({ intent: "save", shop: value, revision })), { method: "post", encType: "application/json" });
  };
  const failed = save.data && !save.data.ok && !busy ? save.data.message : null;

  return (
    <>
      <Header><Link to={`/${shop.slug}/counter`}>Counter</Link><Link to={`/${shop.slug}/sticker`}>Sticker</Link></Header>
      <main className="wrap">
        <h1 style={{ margin: "28px 0 40px", fontSize: "clamp(32px, 4.6vw, 52px)" }}>Menu and settings</h1>
        <ShopEditor
          value={value} problem={problem} onChange={(next) => { setValue(next); setProblem(null); }}
          side={
            <>
              <SignBoard name={value.name} sign={value.sign} height="34cqi" />
              {failed ? <p className="notice bad" role="alert">{failed}</p> : null}
              <button type="button" className="btn" style={{ minHeight: 58, fontSize: 19 }} disabled={busy || !dirty} onClick={submit}>{busy ? "Saving" : dirty ? "Save changes" : save.data?.ok ? "Saved" : "Nothing changed yet"}</button>
              <p className="muted">Assistants see the new menu as soon as you save. If a price changes, customers who have not sent their order yet see the new one first.</p>
              <details style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
                <summary style={{ fontWeight: 700, cursor: "pointer" }}>Shop key</summary>
                {rotate.data?.key ? (
                  <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                    <p>Your new key. Save it now, we do not show it again.</p>
                    <CopyField text={rotate.data.key} label="Copy key" />
                    <CopyField text={`${origin}/${shop.slug}/login#${rotate.data.key}`} shown="Sign-in link" label="Copy link" />
                  </div>
                ) : (
                  <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                    <p>Lost the key, or somebody else has it? Make a new one. The old key stops working and every other device is signed out.</p>
                    <button type="button" className="btn plain small" disabled={rotate.state !== "idle"} onClick={() => rotate.submit({ intent: "key" }, { method: "post", encType: "application/json" })}>Make a new key</button>
                  </div>
                )}
              </details>
              <details style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
                <summary style={{ fontWeight: 700, cursor: "pointer" }}>Delete the shop</summary>
                <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                  <p>The menu, the orders and the customer details are deleted at once, and nobody can bring them back. Your printed stickers lead nowhere after that. The address is never given to another shop.</p>
                  <div className="field">
                    <label htmlFor="delete-name">Type {savedName} to confirm</label>
                    <input id="delete-name" className="input" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
                  </div>
                  <button type="button" className="btn small" disabled={typed.trim() !== savedName || remove.state !== "idle"} onClick={() => remove.submit({ intent: "delete" }, { method: "post", encType: "application/json" })}>Delete the shop for good</button>
                </div>
              </details>
            </>
          }
        />
      </main>
      <Footer />
    </>
  );
}
