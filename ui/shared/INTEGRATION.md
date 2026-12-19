# Embedding the Webuse workspace

Webuse owns the browser package, local adapter and crawler worker image. The host owns authentication, workspace selection, authorization and the router. The standalone server uses SQLite and trusted local processes. Never expose it as a multi-tenant backend.

## Mount in impapi

Keep the existing server-rendered `/webuse` page. Add this route under the authenticated dashboard in the host's route tree. If the parent already matches `/dashboard`, use `/webuse` for the child path and retain the full `basePath` in the provider. Use one copy each of Solid, Solid Web and Router. The workspace fills its parent, which needs an explicit height.

```tsx
import type { ParentProps } from "solid-js";
import { clientOnly } from "@solidjs/web";
import { webuseRoutes } from "@brimp/webuse-ui/routes";
import { createHttpClient, type WebuseCapabilities } from "@brimp/webuse-ui/protocol";
import "@brimp/webuse-ui/theme.css";

const Workspace = clientOnly(() => import("@brimp/webuse-ui"), {
  export: "WebuseWorkspace", lazy: true,
});

export function dashboardRoute(
  capabilities: WebuseCapabilities,
  storageKey: string,
  authenticatedFetch: (path: string, init?: RequestInit) => Promise<Response>,
) {
  const basePath = "/dashboard/webuse";
  const client = createHttpClient("/api/dashboard/webuse", capabilities, authenticatedFetch);
  return {
    path: basePath,
    component: (props: ParentProps) => (
      <Workspace options={{ basePath, client, storageKey }}>{props.children}</Workspace>
    ),
    children: webuseRoutes("/", capabilities),
  };
}
```

Keep the browser entry behind the client boundary. The `/routes` entry creates lazy pages without accessing the DOM. For a flat host route list use `webuseRoutes(basePath, capabilities)` and wrap only the matched workspace in `WebuseWorkspace`. For a custom layout use `WebuseProvider` and `pages`. Optional host settings require both a settings component as the third route argument and `settings: true` in provider options. Device settings and telemetry stay local.

Create the client per account and workspace. On identity or membership changes, unmount the old workspace and discard its client. Use a unique non-secret `storageKey` for notification cursors. Keep the host router's parameter and query tracking alive across lazy page changes. The standalone example is in `ui/src/router.ts`.

## Protocol 1

The adapter implements `WebuseClient`. The package exposes endpoint names and event types through `/protocol`. Use the Webuse API handlers in `ui/src/routes/api` as the reference for JSON fields and status codes. The host can translate its own backend to these shapes.

| Operation | Host behavior |
| --- | --- |
| Read or mutate | Prefix the relative endpoint once. Preserve queries, JSON content type, method, signal, status and error body. Return workspace-relative links such as `/projects/42/files`. |
| Stream | POST `assistant-project`. Return a streaming `application/x-ndjson` response ending in a result event, or 202 JSON for a queued turn. Disable proxy buffering. Disconnecting detaches the observer. |
| Download | Stream `data-files?execution_id=19&path=…` with attachment headers. Native links use same-origin session cookies. Override `downloadUrl` for other authorized download flows. Never put credentials in links. |

For every read, mutation, stream connection, reconnect and download, resolve the authenticated user's current membership on the server. Scope each project, thread, execution and file lookup to that workspace. Reject cross-workspace references and enforce permissions, capability policy and budgets before invoking services. Revoke live access when membership ends. Client flags only control presentation.

| Capability | Meaning |
| --- | --- |
| `localFiles` | Host directory conversion, local path display and disk watching. Workspace project editing and output downloads remain available. |
| `modelConfiguration` | Model status, discovery and configuration. Supply model credentials through the runtime. |
| `browser` | Permission to use rendered-page inspection. Check service availability separately. |
| `checkpoints` | Pause and resume eligible executions. Check execution state and runtime support again on the server. |

Import `@brimp/webuse-ui/fixtures.json` in adapter tests. Replay the project read, execution conflict, split UTF-8 stream and encoded download path in `ui/tests/contract-smoke.ts`. Add authenticated tests with two memberships, a revoked membership and a foreign object ID for each operation in impapi. The local fixture transport cannot verify those policies.

## Build and upgrade

From `ui/`, run `npm ci`, `npm run typecheck`, `npm test`, `npm run build` and `npm pack ./shared`. Tests build the browser ESM, declarations and scoped Tailwind CSS. The `/shared` entry contains UTC cron, diagnostics, panel, pagination and project configuration helpers without the local store or process loops.

Tagged releases pair the npm package with a tested Linux AMD64 crawler image and attach `webuse-release.json`. The locked WebKit wheel limits the Linux architecture. The image runs `webuse crawl` as UID 10001 in `/workspace`. Supply a writable project directory, dependency environment, storage, isolation and service configuration in the host. This is a crawler worker. It provides neither the agent control plane nor a tenant sandbox.

Update impapi by pull request. Pin `uiVersion` exactly in the package manifest and lockfile, validate `protocolVersion`, and deploy `runtimeImage` by digest. Store the release tuple and revision when creating a run. Retry and resume use the stored tuple and original checkpoint storage. Reject unavailable or incompatible pins instead of silently upgrading existing runs.
