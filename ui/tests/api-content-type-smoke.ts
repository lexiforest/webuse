import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import { requireJsonApiBody } from "../src/lib/server/api-content-type";

let handled = 0;
const server = createServer((req, res) => {
  const request = new Request("http://local" + req.url, { method: req.method, headers: req.headers as Record<string, string> });
  const rejection = req.url?.startsWith("/api/") && requireJsonApiBody(request);
  if (!rejection) handled++;
  res.writeHead(rejection ? rejection.status : 200).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
try {
  const request = (method: string, headers: Record<string, string> = {}, path = "/api/projects", body?: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(base + path, {
        method,
        headers: {
          host: "webuse.example.com:8443", origin: "https://another.example",
          "sec-fetch-site": "cross-site", "x-forwarded-host": "proxy.example",
          "x-forwarded-proto": "https,http", ...headers,
          ...(body === undefined ? {} : { "content-length": Buffer.byteLength(body) })
        }
      }, response => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      });
      request.on("error", reject); request.end(body);
    });
  for (const path of ["/api/projects", "/api/executions", "/api/settings", "/api/nested/resource?format=json"]) {
    for (const method of ["POST", "PUT", "PATCH"]) {
      assert.equal(await request(method, {}, path, "{}"), 415);
      for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data", "application/jsonp", "application/json, text/plain"]) {
        assert.equal(await request(method, { "content-type": type }, path, "{}"), 415);
      }
    }
  }
  assert.equal(await request("DELETE", { "content-type": "text/plain" }, "/api/projects", "{}"), 415);
  assert.equal(handled, 0, "Rejected bodies must not reach API handlers");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    for (const type of ["application/json", "application/json; charset=utf-8", "Application/JSON ; charset=UTF-8"]) {
      assert.equal(await request(method, { "content-type": type }, "/api/projects", "{}"), 200);
    }
  }
  for (const method of ["GET", "HEAD", "DELETE", "OPTIONS"]) {
    assert.equal(await request(method), 200, "Bodyless API requests need no Content-Type");
  }
  assert.equal(await request("POST", { "content-type": "text/plain" }, "/page", "hello"), 200);
  assert.equal(await request("GET", { origin: "null", "sec-fetch-site": "same-site" }), 200);
  assert.equal(handled, 18, "Host, Origin, fetch metadata, and proxy headers must not restrict requests");
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
console.log("API content types passed: JSON bodies, charset parameters, rejected media types, bodyless requests, and unrestricted request origins/hosts.");
