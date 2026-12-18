export function requireJsonApiBody({ headers, method }: Request) {
  const hasBody = Number(headers.get("content-length")) > 0 || headers.has("transfer-encoding");
  if ((hasBody || ["POST", "PUT", "PATCH"].includes(method))
    && headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return new Response("API requests require application/json", { status: 415 });
  }
}
