import type { HTTPEvent } from "vinxi/http";

export function requireJsonApiBody(event: HTTPEvent) {
  const headers = event.node.req.headers;
  const hasBody = Number(headers["content-length"]) > 0 || headers["transfer-encoding"] !== undefined;
  if (event.path.startsWith("/api/")
    && (hasBody || ["POST", "PUT", "PATCH"].includes(event.method))
    && headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return new Response("API requests require application/json", { status: 415 });
  }
}
