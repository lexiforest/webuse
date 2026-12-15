import { saveSettings } from "./global-config";
import { clearModelCache } from "./models";
import { ensureOrchestrator } from "./orchestrator";
import { checkModelSwitch, savedSettings, validatedSettings } from "./settings";

export function applySettings() {
  clearModelCache();
  ensureOrchestrator();
}

export function saveAndApplySettings(value: unknown, previousInstructions?: unknown) {
  const settings = validatedSettings(value);
  const current = savedSettings();
  checkModelSwitch(settings.llm, current.llm);
  if (typeof previousInstructions === "string" && current.harness.globalAgentsMd !== previousInstructions) {
    if (settings.harness.globalAgentsMd !== previousInstructions && settings.harness.globalAgentsMd !== current.harness.globalAgentsMd) {
      throw new Error("Global AGENTS.md changed on disk. Reload Settings before editing it.");
    }
    settings.harness.globalAgentsMd = current.harness.globalAgentsMd;
  }
  saveSettings(settings);
  applySettings();
}
