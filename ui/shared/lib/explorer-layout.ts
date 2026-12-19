export type ExplorerLayout = { expandedFolders: string[]; sidebarOpen: boolean };
export const defaultExplorerLayout = (): ExplorerLayout => ({ expandedFolders: [], sidebarOpen: true });
