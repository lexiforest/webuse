import { A, useSearchParams } from "@solidjs/router";
import { Show } from "solid-js";
import { FiActivity, FiDatabase, FiFileText } from "solid-icons/fi";

import { Button } from "~/components/ui/button";
import TableView from "~/components/TableView";
import { createPaginatedList } from "~/lib/paginated-list";
import ValidationBadge from "~/components/ValidationBadge";

type Execution = {
  id: number;
  project: string;
  status: "queued" | "running" | "pausing" | "paused" | "succeeded" | "failed" | "cancelled";
  startedAt: string;
  duration: string;
  sampleCount: number;
  metadata?: Record<string, unknown>;
};

export default function Executions() {
  const [searchParams] = useSearchParams();
  const projectId = () => String(searchParams.project_id ?? "");
  const executionsUrl = () => {
    const params = new URLSearchParams();
    if (projectId()) {
      params.set("project_id", projectId());
    }
    const query = params.toString();
    return query ? `/api/executions?${query}` : "/api/executions";
  };

  const list = createPaginatedList<Execution>(executionsUrl, "executions", 10, 2000);
  const { items: executions, loading, error, setError, reload: loadExecutions } = list;

  const cancelExecution = (id: number) => {
    void (async () => {
      try {
        const response = await fetch(`/api/executions?id=${id}`, { method: "DELETE" });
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
      const response = await fetch(`/api/executions?id=${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Failed to ${action} execution`);
      await loadExecutions();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <>
      <div class="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-3xl font-bold text-foreground">Executions</h1>
          <p class="mt-1 text-sm text-muted-foreground">
            {projectId()
              ? `Execution queue and history for project #${projectId()}`
              : "Execution queue and history"}
          </p>
        </div>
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
          columns={["ID", "Project", "Status", "Started", "Duration", "Preview samples", "Actions"]}
          loading={loading()}
          loadingText="Loading executions..."
          emptyText="No executions yet."
          itemLabel="executions"
          renderRow={execution => (
            <tr>
              <td><span class="inline-flex items-center gap-2">#{execution.id}<ValidationBadge metadata={execution.metadata} /></span></td>
              <td class="font-medium text-foreground">{execution.project}</td>
              <td>{execution.status}</td>
              <td>{execution.startedAt}</td>
              <td>{execution.duration}</td>
              <td>{execution.sampleCount}</td>
              <td class="flex gap-2">
                <Button variant="secondary" as={A} href={`/executions/${execution.id}/monitor`}>
                  <FiActivity size={13} stroke-width={2} aria-hidden="true" />
                  Monitor
                </Button>
                <Button variant="secondary" as={A} href={`/executions/${execution.id}/logs`}>
                  <FiFileText size={13} stroke-width={2} aria-hidden="true" />
                  Logs
                </Button>
                <Button variant="secondary" as={A} href={`/executions/${execution.id}/data`}>
                  <FiDatabase size={13} stroke-width={2} aria-hidden="true" />
                  Data
                </Button>
                <Show when={execution.status === "running" && execution.metadata?.checkpointCapable === true}>
                  <Button variant="secondary" type="button" onClick={() => void controlExecution(execution.id, "pause")}>Pause</Button>
                </Show>
                <Show when={execution.status === "paused"}>
                  <Button variant="secondary" type="button" onClick={() => void controlExecution(execution.id, "resume")}>Resume</Button>
                </Show>
                <Show when={["queued", "running", "pausing", "paused"].includes(execution.status)}>
                  <Button variant="destructive" type="button" onClick={() => cancelExecution(execution.id)}>
                    Cancel
                  </Button>
                </Show>
              </td>
            </tr>
          )}
        />
      </section>
    </>
  );
}
