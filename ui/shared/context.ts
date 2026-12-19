import { createContext, useContext } from "solid-js";
import { useNavigate, type NavigateOptions } from "@solidjs/router";
import { protocolVersion, workspacePaths, type WebuseClient } from "./protocol";

export type WebuseOptions = {
  client: WebuseClient;
  basePath: string;
  /** Stable, non-secret storage key unique to the account and workspace. */
  storageKey: string;
  settings?: boolean;
};

export function createWorkspace(options: WebuseOptions) {
  if (options.client.protocolVersion !== protocolVersion) throw new Error("Incompatible Webuse protocol.");
  return {
    ...options, ...workspacePaths(options.basePath),
    drafts: new Map<string, string>(),
    samples: new Map<string, { value: unknown; updatedAt: number }>(),
  };
}
export const WebuseContext = createContext<ReturnType<typeof createWorkspace>>();

export function useWebuse() {
  const workspace = useContext(WebuseContext);
  if (!workspace) throw new Error("Webuse pages require WebuseProvider.");
  return workspace;
}

export function useWorkspaceNavigate() {
  const navigate = useNavigate();
  const { href } = useWebuse();
  return (path: string, options?: Partial<NavigateOptions>) => navigate(href(path), options);
}
