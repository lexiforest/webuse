import { createServer } from "node:http";
import { createListener, listener } from "../dist/server/node.js";
import { startServices, stopServices } from "../dist/server/services.js";

// API requests must bypass the static SPA fallback even when a browser asks for HTML.
const api = createListener({ static: false });
const server = createServer((req, res) => {
  if (req.url?.startsWith("/api/")) return api(req, res);
  return listener(req, res);
});

const host = process.env.HOST || "127.0.0.1";
server.listen(Number(process.env.PORT || 2951), host, () => {
  process.env.PORT = String(server.address().port);
  startServices();
  console.log(`Listening on http://${host}:${process.env.PORT}`);
});

async function shutdown(signal) {
  server.close();
  await stopServices(signal);
  server.closeAllConnections();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
