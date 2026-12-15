export const managedLogs = ".webuse/logs";
const runtimeRoots = [managedLogs, "logs", ".webuse/executions", ".webuse/state", ".webuse/selectors.json"];

export function runtimeRoot(path: string) {
  return runtimeRoots.find(root => path === root || path.startsWith(`${root}/`));
}
