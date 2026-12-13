export const memorySections = ["preferences", "expertise", "techniques"] as const;
export type MemorySection = typeof memorySections[number];
export type MemoryNotes = Record<MemorySection, string>;
export type MemorySnapshot = {
  enabled: boolean;
  directory: string;
  notes: MemoryNotes;
  revision: string;
  pending: number;
  updating: boolean;
  failed: boolean;
};
