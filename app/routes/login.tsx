import { useEffect } from "react";
import { data, Form, Link, redirect, useFetcher, useNavigation } from "react-router";
import { formAllowed, loadShop, sameOrigin, sessionCookie, shopObject } from "~/lib/site.server";
import { SignBoard } from "~/ui/sign";
import type { Route } from "./+types/login";

export async function loader({ params }: Route.LoaderArgs) {
  return { shop: (await loadShop(params.slug)).shop };
}

export const meta: Route.MetaFunction = () => [{ title: "Sign in to your shop" }, { name: "robots", content: "noindex" }];

export async function action({ request, params }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  await loadShop(params.slug);
  if (!(await formAllowed(request, "login"))) return data({ error: "Too many tries. Wait a minute, then try again." }, { status: 429 });
  const key = String((await request.formData()).get("key") ?? "");
  const r = await shopObject(params.slug).login(key);
  if (r.ok) return redirect(`/${params.slug}/counter`, { headers: { "set-cookie": sessionCookie(params.slug, r.session) } });
  return data(
    { error: "That is not the key of this shop. Check all 24 letters and numbers." },
    { status: 401 },
  );
}

export default function Login({ loaderData: { shop }, actionData }: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  const busy = useNavigation().state !== "idle" || fetcher.state !== "idle";
  // The bookmark keeps the key behind the "#", the part of an address browsers never send.
  // Take it out of the address bar at once and hand it over in a form.
  useEffect(() => {
    const signIn = () => {
      const key = location.hash.slice(1);
      if (!key) return;
      history.replaceState(history.state, "", location.pathname);
      void fetcher.submit({ key }, { method: "post" });
    };
    signIn();
    // Pasted into a tab that already shows this page, the link changes only the part after the "#" and loads nothing.
    window.addEventListener("hashchange", signIn);
    return () => window.removeEventListener("hashchange", signIn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const error = actionData?.error ?? fetcher.data?.error;

  return (
    <main style={{ width: "min(520px, 100% - 32px)", margin: "0 auto", padding: "16px 0 72px" }}>
      <SignBoard name={shop.name} sign={shop.sign} height="18cqi" />
      {shop.demo === "seed" ? (
        <>
          <h1 style={{ fontSize: 34, margin: "32px 0 12px" }}>This is an example shop</h1>
          <p>Everybody orders here, so its counter stays closed and nobody reads what others typed. Open your own copy and its counter is yours.</p>
          <p style={{ marginTop: 24 }}><Link className="btn" to={`/try?shop=${shop.slug}`}>Open my own copy</Link></p>
        </>
      ) : (
        <Form method="post" style={{ display: "grid", gap: 18, marginTop: 32 }}>
          <h1 style={{ fontSize: 34 }}>Sign in to your shop</h1>
          <div className="field">
            <label htmlFor="key">Shop key</label>
            <input id="key" name="key" className="input" autoComplete="current-password" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" aria-invalid={error ? true : undefined} aria-describedby="key-hint" required />
            {error ? <span className="field-error" id="key-hint" role="alert">{error}</span> : <small id="key-hint">You got it when you opened the shop. Capitals and dashes do not matter.</small>}
          </div>
          <button className="btn" disabled={busy}>{busy ? "Checking" : "Open the counter"}</button>
        </Form>
      )}
    </main>
  );
}
