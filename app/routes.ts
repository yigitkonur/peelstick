import { index, prefix, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("new", "routes/new.tsx"),
  route("try", "routes/try.tsx"),
  ...prefix(":slug", [
    index("routes/shop.tsx"),
    route("confirm/:token", "routes/confirm.tsx"),
    route("login", "routes/login.tsx"),
    route("counter", "routes/counter.tsx"),
    route("settings", "routes/settings.tsx"),
    route("sticker", "routes/sticker.tsx"),
    route("sticker/:file", "routes/sticker-file.ts"),
    route("try", "routes/simulator.tsx"),
    route("try/message", "routes/simulator-message.ts"),
  ]),
] satisfies RouteConfig;
