import type { ApiPath } from "../protocol";
import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { Show, createEffect, untrack } from "solid-js";
import { FiActivity, FiDatabase, FiFileText } from "solid-icons/fi";

import { ButtonLink, Button } from "./ui/button";
import TableView from "./TableView";
import { createPaginatedList } from "../lib/paginated-list";
import ValidationBadge from "./ValidationBadge";

type Execution = {
  id: number;
  project: string;
  status: "queued" | "running" | "pausing" | "paused" | "succeeded" | "failed" | "cancelled";
  startedAt: string;
  duration: string;
  sampleCount: number;
  metadata?: Record<string, unknown>;
};

export default function ExecutionList(props: { projectId?: string | number; refreshKey?: number }) {
  const { client, href } = useWebuse();
  const { t, label } = useI18n();
  const projectId = () => String(props.projectId ?? "");
  const executionsUrl = (): ApiPath => {
    const params = new URLSearchParams();
    if (projectId()) {
      params.set("project_id", projectId());
    }
    const query = params.toString();
    return query ? `executions?${query}` : "executions";
  };

  const list = createPaginatedList<Execution>(client.request, executionsUrl, "executions", 10, 2000);
  const { items: executions, loading, error, setError, reload: loadExecutions } = list;

  let initial = true;
  createEffect(() => props.refreshKey, () => {
    if (initial) { initial = false; return; }
    // Refresh on a new execution only, independent of normal pagination.
    untrack(() => {
      if (list.pagination().page === 1) void loadExecutions();
      else list.setPage(1);
    });
  });

  const cancelExecution = (id: number) => {
    void (async () => {
      try {
        const response = await client.request(`executions?id=${id}`, { method: "DELETE" });
        if (!response.ok) {
          throw new Error(`Failed to cancel execution (${response.status})`);
        }
        await loadExecutions();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to cancel execution");
      }
    })();
  };

  const controlExecution = async (id: number, action: "pause" | "resume") => {
    try {
      const response = await client.request(`executions?id=${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Failed to ${action} execution`);
      await loadExecutions();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <>
      <div class="mb-6 flex flex-wrap items-baseline gap-3">
        <h1 class="text-3xl font-bold text-foreground">{t("Executions")}</h1>
        <Show when={projectId()}>{id => <span class="text-sm text-muted-foreground">{t("Project")} #{id()}</span>}</Show>
      </div>

      <section class="rounded-lg border border-border bg-background p-4">
        <Show when={error()}>
          {message => (
            <div class="mb-4 rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {message()}
            </div>
          )}
        </Show>
        <TableView
          items={executions()}
          pagination={list.pagination()} onPageChange={list.setPage} onPageSizeChange={list.setPageSize}
          columns={["ID", t("Project"), t("Status"), t("Started"), t("Duration"), t("Preview samples"), t("Actions")]}
          loading={loading()}
          loadingText={t("Loading...")}
          emptyText={t("No executions yet.")}
          itemLabel="executions"
          renderRow={execution => (
            <tr>
              <td><span class="inline-flex items-center gap-2">#{execution.id}<ValidationBadge metadata={execution.metadata} /></span></td>
              <td class="font-medium text-foreground">{execution.project}</td>
              <td>{label(execution.status)}</td>
              <td>{execution.startedAt}</td>
              <td>{execution.duration}</td>
              <td>{execution.sampleCount}</td>
              <td class="flex gap-2">
                <ButtonLink variant="secondary" href={href(`/executions/${execution.id}/monitor`)}>
                  <FiActivity size={13} stroke-width={2} aria-hidden="true" /> {t("Monitor")} </ButtonLink>
                <ButtonLink variant="secondary" href={href(`/executions/${execution.id}/logs`)}>
                  <FiFileText size={13} stroke-width={2} aria-hidden="true" /> {t("Logs")} </ButtonLink>
                <ButtonLink variant="secondary" href={href(`/executions/${execution.id}/data`)}>
                  <FiDatabase size={13} stroke-width={2} aria-hidden="true" /> {t("Data")} </ButtonLink>
                <Show when={client.capabilities.checkpoints && execution.status === "running" && execution.metadata?.checkpointCapable === true}>
                  <Button variant="secondary" type="button" onClick={() => void controlExecution(execution.id, "pause")}>{t("Pause")}</Button>
                </Show>
                <Show when={client.capabilities.checkpoints && execution.status === "paused"}>
                  <Button variant="secondary" type="button" onClick={() => void controlExecution(execution.id, "resume")}>{t("Resume")}</Button>
                </Show>
                <Show when={["queued", "running", "pausing", "paused"].includes(execution.status)}>
                  <Button variant="destructive" type="button" onClick={() => cancelExecution(execution.id)}> {t("Cancel")} </Button>
                </Show>
              </td>
            </tr>
          )}
        />
      </section>
    </>
  );
}
