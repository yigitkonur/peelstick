import type { ReactNode } from "react";
import { isRouteErrorResponse, Link, Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from "react-router";
import type { Route } from "./+types/root";
import css from "./app.css?url";
import { isSandboxSlug } from "./domain/slug";

export const links: Route.LinksFunction = () => [
  { rel: "preload", href: "/fonts/archivo.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "preload", href: "/fonts/round.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "stylesheet", href: css },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
];

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#f6b3c3" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { pathname } = useLocation();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  const wasSandbox = notFound && isSandboxSlug(pathname.split("/")[1] ?? "");
  if (!notFound) console.error(error);
  return (
    <main className="wrap" style={{ padding: "12vh 0", maxWidth: 640 }}>
      <Link to="/" className="brand">Peelstick</Link>
      <h1 style={{ fontSize: 44, margin: "36px 0 14px" }}>
        {wasSandbox ? "This trial shop has closed" : notFound ? "No shop at this address" : "This page did not open"}
      </h1>
      <p>
        {wasSandbox
          ? "Trial shops are deleted with all their orders after 24 hours. You can open a new one."
          : notFound
            ? "Scan the sticker once more. If somebody sent you the link, a piece of it may be missing."
            : "Something went wrong on our side. Reload the page. If you had an order, it is still there."}
      </p>
      <p style={{ marginTop: 28, display: "flex", gap: 14, flexWrap: "wrap" }}>
        {wasSandbox ? <Link className="btn" to="/try">Open a new trial shop</Link> : <Link className="btn" to="/">Go to the front page</Link>}
      </p>
    </main>
  );
}
