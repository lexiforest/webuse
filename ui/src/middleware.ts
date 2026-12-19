import { checkCapabilities } from "./lib/server/capabilities";
import { createAPIHandler, type APIEvent } from "filesystem-routing/api";
import routes from "virtual:file-routes";
import { requireJsonApiBody } from "./lib/server/api-content-type";

const api = createAPIHandler(routes);

export default function middleware(event: APIEvent, next: () => Promise<Response>) {
  const { request } = event;
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return next();
  return requireJsonApiBody(request) ?? checkCapabilities(request) ?? api(event, () => {
    const route = routes.find(route => route.path === pathname);
    if (!route) return new Response(null, { status: 404 });
    const methods = Object.keys(route).filter(key => /^\$[A-Z]+$/.test(key)).map(key => key.slice(1));
    return new Response(null, { status: 405, headers: { Allow: methods.join(", ") } });
  });
}
