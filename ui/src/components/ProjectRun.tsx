import { A } from "@solidjs/router";
import { Show, createSignal, onCleanup } from "solid-js";
import { FiPlay } from "solid-icons/fi";
import { Button } from "~/components/ui/button";
import ExecutionList from "~/components/ExecutionList";
import { useI18n } from "~/lib/i18n/context";

export default function ProjectRun(props: { projectId: number; unsaved: boolean; busy: boolean }) {
  const { t } = useI18n();
  const [starting, setStarting] = createSignal(false);
  const [error, setError] = createSignal("");
  const [executionId, setExecutionId] = createSignal<number>();
  const [refreshKey, setRefreshKey] = createSignal(0);
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const run = async () => {
    if (starting() || props.unsaved || props.busy) return;
    setStarting(true); setError(""); setExecutionId(undefined);
    try {
      const response = await fetch("/api/executions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: props.projectId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t("Could not start execution."));
      if (disposed) return;
      setExecutionId(data.execution.id);
      setRefreshKey(value => value + 1);
    } catch (cause) {
      if (!disposed) setError(cause instanceof Error ? cause.message : t("Could not start execution."));
    } finally { if (!disposed) setStarting(false); }
  };

  return <>
    <section class="mb-6 space-y-3 rounded-lg border border-border p-4">
      <h1 class="text-xl font-semibold">{t("Run")}</h1>
      <p class="text-sm text-muted-foreground">{t("Run the current saved project files on this computer.")}</p>
      <Show when={props.unsaved}><p role="status" class="text-sm text-warning">{t("Save your file changes before running the project.")}</p></Show>
      <Show when={props.busy}><p role="status" class="text-sm text-muted-foreground">{t("Wait for the current project operation to finish before running.")}</p></Show>
      <div class="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={starting() || props.unsaved || props.busy} onClick={() => void run()}>
          <FiPlay size={14} aria-hidden="true" />{starting() ? t("Starting…") : t("Run")}
        </Button>
        <Show when={executionId()}>{id => <span role="status" class="text-sm">{t("Queued")} · <A class="text-brand underline" href={`/executions/${id()}/monitor`}>{t("Execution #")}{id()}</A></span>}</Show>
      </div>
      <Show when={error()}><p role="alert" class="text-sm text-destructive">{error()}</p></Show>
    </section>
    <ExecutionList projectId={props.projectId} refreshKey={refreshKey()} />
  </>;
}
