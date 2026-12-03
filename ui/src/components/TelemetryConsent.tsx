import { useLocation } from "@solidjs/router";
import { createEffect, on, onCleanup, onMount, Show } from "solid-js";
import TelemetrySettings from "./TelemetrySettings";

export default function TelemetryConsent() {
  const location = useLocation();
  const feature = () => {
    const path = location.pathname;
    return path === "/" ? "home" : /\/files$/.test(path) ? "files" : /\/visual$/.test(path) ? "visual" : /\/threads\/\d+$/.test(path) ? "harness" : ["/executions", "/data", "/stats", "/monitoring"].includes(path) ? "dashboard" : undefined;
  };
  const report = () => { const value = feature(); if (value) void fetch("/api/telemetry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature: value }) }).catch(() => {}); };
  createEffect(on(feature, report));
  onMount(() => { window.addEventListener("webuse-telemetry-change", report); onCleanup(() => window.removeEventListener("webuse-telemetry-change", report)); });
  return <Show when={location.pathname !== "/settings"}><TelemetrySettings firstRun /></Show>;
}
