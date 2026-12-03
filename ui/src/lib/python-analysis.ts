export type PythonClass = {
  name: string;
  configPath: string | null;
  startUrls: string[];
  routes: Record<string, string>;
  handlers: { name: string; line: number; sourcePath?: string; docstring: string | null; calls: string[]; requests: string[]; items: string[]; itemTypes?: Record<string, string>; unresolved?: string[] }[];
};
export type PythonAnalysis = Record<string, { classes: PythonClass[]; error?: string }>;
