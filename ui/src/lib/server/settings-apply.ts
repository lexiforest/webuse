import { saveSettings } from "./global-config";
import { clearModelCache } from "./models";
import { ensureOrchestrator } from "./orchestrator";
import { validatedSettings } from "./settings";

export function applySettings() {
  clearModelCache();
  ensureOrchestrator();
}

export function saveAndApplySettings(value: unknown) {
  saveSettings(validatedSettings(value));
  applySettings();
}
