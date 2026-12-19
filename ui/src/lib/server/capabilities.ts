import { localCapabilities } from "../../local";
import { json } from "./http";

// Only the server's policy is authoritative. Workspace-relative project files
// and execution downloads remain available without host filesystem access.
export function checkCapabilities(request: Request, allowed = localCapabilities) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if ((!allowed.localFiles && path === "/api/project-conversion")
    || (!allowed.modelConfiguration && ["/api/settings", "/api/models"].includes(path))
    || (!allowed.checkpoints && path === "/api/executions" && request.method === "PATCH")) {
    return json({ error: "This capability is disabled." }, 403);
  }
}
