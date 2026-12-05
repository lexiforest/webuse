import { clearModelCache } from "./models";
import { clearMonitoringCache } from "./monitoring";
import { ensureOrchestrator } from "./orchestrator";
import { validatedSettings } from "./settings";
import { store } from "./store";

export function applySettings() {
  clearModelCache();
  clearMonitoringCache();
  ensureOrchestrator();
}

export function saveAndApplySettings(value: unknown) {
  store.saveSettings(validatedSettings(value));
  applySettings();
}
