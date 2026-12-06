export type HomeActivity = { id: string; projectId: number; project: string; title: string; detail: string; state: "running" | "queued" | "attention"; href: string; at: number };
export type HomeProject = { id: number; name: string; href: string; updatedAt: number; nextRunAt: number | null; latestExecution: { id: number; status: string; at: number; sampleCount: number } | null };
export type HomeOverview = {
  generatedAt: number;
  timezone: string;
  counts: { projects: number; attention: number; running: number; queued: number };
  attention: HomeActivity[];
  active: HomeActivity[];
  projects: HomeProject[];
  moreProjects: boolean;
};
