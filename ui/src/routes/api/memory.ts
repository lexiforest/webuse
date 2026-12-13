import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { clearDaily, memorySnapshot, resetLearning, setMemoryEnabled, writeNotes } from "~/lib/server/memory";
import { updateMemory } from "~/lib/server/memory-learning";
import type { MemoryNotes } from "~/lib/assistant-memory";

export function GET() {
  try { return json(memorySnapshot()); }
  catch { return json({ error: "Could not load memory." }, 400); }
}

export async function PUT(event: APIEvent) {
  const input = await body(event);
  try {
    if (typeof input?.enabled === "boolean") {
      setMemoryEnabled(input.enabled);
    } else if (input?.summarize === true) {
      await updateMemory("manual");
    } else {
      const current = memorySnapshot();
      if (input?.revision !== current.revision) return json({ error: "Memory changed. Refresh before saving." }, 409);
      const notes = input.clear === true ? { preferences: "", expertise: "", techniques: "" } : input.notes;
      if (!notes || typeof notes !== "object") return json({ error: "Missing notes." }, 400);
      writeNotes(notes as MemoryNotes, current.notes);
      if (input.clear === true) clearDaily();
      resetLearning();
    }
    return json(memorySnapshot());
  } catch { return json({ error: "Could not update memory." }, 400); }
}
