import { useI18n } from "~/lib/i18n/context";
import { Button } from "~/components/ui/button";
import { A } from "@solidjs/router";
import { createContext, createSignal, onCleanup, onMount, useContext, type Accessor, type ParentProps } from "solid-js";

export type ModelStatus = {
  connected: boolean;
  model: string;
  baseUrl: string;
  source: string;
  message: string;
  localModels: { model: string; baseUrl: string; provider: string }[];
  availableModels?: string[];
  vendorModels?: Record<string, string[]>;
  limits?: { contextWindow?: number; maxOutputTokens?: number; contextSource: string; outputSource: string; responseTokens?: number };
};

const ModelStatusContext = createContext<{ status: Accessor<ModelStatus | undefined>; loading: Accessor<boolean> }>();

export function ModelStatusProvider(props: ParentProps) {
  const [status, setStatus] = createSignal<ModelStatus>();
  const [loading, setLoading] = createSignal(true);
  onMount(() => {
    let disposed = false;
    let pending: AbortController | undefined;
    const refresh = async (force = false) => {
      if (pending && !force) return;
      pending?.abort();
      const request = new AbortController();
      pending = request;
      try {
        const response = await fetch(`/api/models${force ? "?refresh=1" : ""}`, { signal: request.signal });
        if (!response.ok) throw new Error("Model status unavailable");
        const value = await response.json() as ModelStatus;
        if (!disposed && !request.signal.aborted) setStatus(value);
      } catch {
        if (!disposed && !request.signal.aborted) setStatus(undefined);
      } finally {
        if (pending === request) pending = undefined;
        if (!disposed && !request.signal.aborted) setLoading(false);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 15_000);
    const modelChanged = () => void refresh(true);
    window.addEventListener("webuse:model-changed", modelChanged);
    onCleanup(() => { disposed = true; pending?.abort(); clearInterval(timer); window.removeEventListener("webuse:model-changed", modelChanged); });
  });
  return <ModelStatusContext.Provider value={{ status, loading }}>{props.children}</ModelStatusContext.Provider>;
}

export default function ModelIndicator() {
  const { t } = useI18n();
  const { status, loading } = useContext(ModelStatusContext)!;
  return (
    <Button as={A} variant="secondary" href="/settings#model" aria-label={t("Configure model")} title={status()?.message || t("Configure model access")}
      class="max-w-full bg-background hover:bg-card">
      <span aria-hidden="true" class={`h-2 w-2 shrink-0 rounded-full ${status()?.connected ? status()?.limits?.contextWindow ? "bg-success" : "bg-warning" : "bg-muted-foreground"}`} />
      <span class="truncate" aria-live="polite">
        {loading() ? t("Checking models…") : status()?.connected ? status()!.model : `${t("Disconnected")}${status()?.model ? ` · ${status()!.model}` : ""}`}
      </span>
    </Button>
  );
}
