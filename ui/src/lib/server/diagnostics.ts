import { readFileSync, statSync } from "node:fs";

import { parseDiagnostics, type Diagnostics } from "../../../shared/lib/diagnostics";
export { parseDiagnostics, type Diagnostics };

export function readDiagnostics(path: string): Diagnostics | null {
  try {
    if (statSync(path).size > 65_536) return null;
    return parseDiagnostics(JSON.parse(readFileSync(path, "utf8")));
  } catch { return null; }
}
