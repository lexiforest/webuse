import { execFile } from "node:child_process";
import script from "./analyze-python.py?raw";
import { pythonCommand } from "./python";
import type { PythonAnalysis } from "../../../shared/lib/python-analysis";

export function analyzePython(files: { path: string; content: string }[], signal?: AbortSignal): Promise<PythonAnalysis> {
  return new Promise((resolve, reject) => {
    // Isolated stdlib-only parser: project imports, startup hooks and source never run.
    const child = execFile(pythonCommand(), ["-I", "-S", "-c", script], {
      timeout: 5000, maxBuffer: 2 * 1024 * 1024, signal,
    }, (error, stdout) => {
      if (error) { reject(new Error("Python AST analysis failed. Check the configured Python interpreter.")); return; }
      try { resolve(JSON.parse(stdout) as PythonAnalysis); } catch { reject(new Error("Invalid Python analysis response.")); }
    });
    child.stdin?.on("error", () => {}); // execFile reports early exit/spawn failure.
    child.stdin?.end(JSON.stringify(files));
  });
}
