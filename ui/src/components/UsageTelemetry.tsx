import { useLocation } from "@solidjs/router";
import { createEffect, onSettled } from "solid-js";

export default function UsageTelemetry() {
  const location = useLocation();
  const feature = () => {
    const path = location.pathname;
    return path === "/" ? "home" : /\/files$/.test(path) ? "files" : /\/visual$/.test(path) ? "visual" : /\/threads\/\d+$/.test(path) ? "harness" : path === "/stats" || /^\/executions(?:\/|$)/.test(path) ? "dashboard" : undefined;
  };
  const report = (value: string | undefined) => { if (value) void fetch("/api/telemetry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature: value }) }).catch(() => {}); };
  createEffect(feature, report);
  onSettled(() => {
    const update = () => report(feature());
    window.addEventListener("webuse-telemetry-change", update);
    return () => window.removeEventListener("webuse-telemetry-change", update);
  });
  return null;
}
