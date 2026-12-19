import { useWorkspaceNavigate, useWebuse } from "../../../context";
import { useI18n } from "../../../lib/i18n/context";
import { Button } from "../../../components/ui/button";
import { TextField, TextFieldInput } from "../../../components/ui/text-field";
import { useParams } from "@solidjs/router";
import { For, createEffect, createSignal, onSettled } from "solid-js";
import ExecutionViewerLayout, { type ExecutionSummary } from "../../../components/ExecutionViewerLayout";

type LogLine = { id: string; jobId: number; stream: "stdout" | "stderr"; message: string; time: string };
type LogPage = { logs: LogLine[]; cursor: string; endCursor: string; hasMore: boolean; expired: boolean; retainedFrom: number | null; error?: string };
const MAX_LOADED_LOGS = 1000;

export default function Logs() {
  const { client } = useWebuse();
  const { t } = useI18n();
  const params = useParams();
  const navigate = useWorkspaceNavigate();
  const [executions, setExecutions] = createSignal<ExecutionSummary[]>([]);
  const [logs, setLogs] = createSignal<LogLine[]>([]);
  const [olderCursor, setOlderCursor] = createSignal<string>();
  const [liveCursor, setLiveCursor] = createSignal<string>();
  const [hasOlder, setHasOlder] = createSignal(false);
  const [following, setFollowing] = createSignal(true);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [search, setSearch] = createSignal("");
  const selectedExecutionId = () => params.id ?? "";
  const selectedExecution = () => executions().find(execution => String(execution.id) === selectedExecutionId());
  let generation = 0;

  const loadExecutions = async () => {
    try {
      const response = await client.request("executions");
      if (response.ok) setExecutions((await response.json()).executions);
    } catch { /* Retry on the next refresh. */ }
  };

  async function loadLogs(mode: "latest" | "older" | "newer", executionId = selectedExecutionId(), filter = query()) {
    if (mode !== "latest" && loading()) return;
    const current = mode === "latest" ? ++generation : generation;
    if (mode === "latest") {
      setLogs([]); setOlderCursor(undefined); setLiveCursor(undefined); setNotice(""); setHasOlder(false); setFollowing(true);
    }
    if (!executionId) { setLoading(false); return; }
    setLoading(true); setError("");
    const params = new URLSearchParams({ execution_id: executionId, limit: "100", direction: mode === "newer" ? "forward" : "backward", q: filter });
    const cursor = mode === "older" ? olderCursor() : mode === "newer" ? liveCursor() : undefined;
    if (cursor) params.set("cursor", cursor);
    try {
      const response = await client.request(`logs?${params}`);
      const page = await response.json() as LogPage;
      if (current !== generation) return;
      if (!response.ok) throw new Error(page.error || "Could not read logs.");
      if (page.expired) setNotice("Some logs were removed by rotation. Showing available logs.");
      else if ((page.retainedFrom ?? 1) > 1) setNotice("Older log files have been removed by rotation.");
      if (mode === "newer") {
        setLiveCursor(page.cursor);
        setLogs(previous => [...previous, ...page.logs].slice(-MAX_LOADED_LOGS));
      } else {
        setOlderCursor(page.cursor); setHasOlder(page.hasMore);
        if (mode === "latest") setLiveCursor(page.endCursor);
        setLogs(previous => mode === "latest" ? page.logs : [...page.logs, ...previous].slice(0, MAX_LOADED_LOGS));
      }
    } catch (failure) {
      if (current === generation) setError(failure instanceof Error ? failure.message : String(failure));
    } finally { if (current === generation) setLoading(false); }
  }

  createEffect(() => [selectedExecutionId(), query()], ([id, filter]) => { void loadLogs("latest", id, filter); });
  onSettled(() => {
    void loadExecutions();
    const timer = window.setInterval(() => {
      void loadExecutions();
      if (following() && liveCursor()) void loadLogs("newer");
    }, 2000);
    return () => { window.clearInterval(timer); generation++; };
  });

  return (
    <ExecutionViewerLayout
      title={t("Logs")}
      executions={executions} selectedExecutionId={selectedExecutionId} selectedExecution={selectedExecution}
      emptyContentTitle={t("Log output")} emptySelectionText={t("Select an execution to view logs.")}
      onSelectExecution={execution => navigate(`/executions/${execution.id}/logs`)}
    >
      <div class="space-y-2">
        <form class="flex gap-2" onSubmit={event => { event.preventDefault(); setQuery(search()); }}>
          <TextField class="flex-1" value={search()} onChange={setSearch}>
            <TextFieldInput aria-label={t("Search logs")} placeholder={t("Search retained logs")} maxlength={200} />
          </TextField>
          <Button variant="primary" type="submit">{t("Search")}</Button>
          <Button variant="secondary" type="button" onClick={() => void loadLogs("latest")}>{t("Latest / follow")}</Button>
        </form>
        {notice() && <div class="text-sm text-warning">{notice()}</div>}
        {error() && <div role="alert" class="text-sm text-destructive">{error()}</div>}
        {hasOlder() && <Button variant="secondary" disabled={loading()} onClick={() => { setFollowing(false); void loadLogs("older"); }}>{t("Load older logs / continue search")}</Button>}
        <div class="text-xs text-muted-foreground">{following() ? t("Following new output.") : t("Viewing history. Select Latest / follow to resume.")} {t("Up to 1,000 lines displayed.")}</div>
        <For each={logs()} fallback={<div class="text-sm text-muted-foreground">{t("No matching logs in this batch.")}</div>}>
          {line => (
            <div class="grid gap-3 rounded bg-background px-3 py-2 font-mono text-xs text-foreground md:grid-cols-[72px_72px_1fr]">
              <span class="text-muted-foreground">{line.time}</span>
              <span class={line.stream === "stderr" ? "text-primary" : "text-success"}>{line.stream}</span>
              <span class="whitespace-pre-wrap break-all">{line.message}</span>
            </div>
          )}
        </For>
        {loading() && <div class="text-sm text-muted-foreground">{t("Loading logs...")}</div>}
      </div>
    </ExecutionViewerLayout>
  );
}
