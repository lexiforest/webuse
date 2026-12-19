import { useWorkspaceNavigate, useWebuse } from "../../../context";
import { useI18n } from "../../../lib/i18n/context";
import { Button } from "../../../components/ui/button";
import { useParams } from "@solidjs/router";
import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";

import Pagination from "../../../components/Pagination";
import { createPaginatedList } from "../../../lib/paginated-list";
import ExecutionViewerLayout, { type ExecutionSummary } from "../../../components/ExecutionViewerLayout";

type DataItem = {
  id: number;
  jobId: number;
  spider: string;
  item: Record<string, unknown>;
};

type Execution = ExecutionSummary;

const jsonTokenPattern =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?=\s*:)|"(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:])/g;

function tokenClass(token: string, isKey = false) {
  if (token.startsWith('"')) {
    return isKey ? "json-key" : "json-string";
  }
  if (token === "true" || token === "false") {
    return "json-boolean";
  }
  if (token === "null") {
    return "json-null";
  }
  if (/^-?\d/.test(token)) {
    return "json-number";
  }
  return "json-punctuation";
}

function highlightJson(value: Record<string, unknown>): JSX.Element[] {
  const text = JSON.stringify(value, null, 2);
  const parts: JSX.Element[] = [];
  let index = 0;

  for (const match of text.matchAll(jsonTokenPattern)) {
    const token = match[0];
    const start = match.index ?? 0;
    const isKey = token.startsWith('"') && /^\s*:/.test(text.slice(start + token.length));
    if (start > index) {
      parts.push(text.slice(index, start));
    }
    parts.push(<span class={tokenClass(token, isKey)}>{token}</span>);
    index = start + token.length;
  }

  if (index < text.length) {
    parts.push(text.slice(index));
  }

  return parts;
}

export default function Data() {
  const { client } = useWebuse();
  const { t, locale } = useI18n();
  const navigate = useWorkspaceNavigate();
  const params = useParams();
  const [executions, setExecutions] = createSignal<Execution[]>([]);
  const selectedExecutionId = () => params.id ?? "";
  const selectedExecution = () => executions().find(execution => String(execution.id) === selectedExecutionId());
  const list = createPaginatedList<DataItem>(client.request, () => `data?execution_id=${encodeURIComponent(selectedExecutionId())}`, "samples", 20, 2000);

  const [files, setFiles] = createSignal<{ path: string; size: number; modifiedAt: number }[]>([]);
  const [fileError, setFileError] = createSignal("");
  const [growing, setGrowing] = createSignal(false);
  const [truncated, setTruncated] = createSignal(false);
  const loadFiles = async (id = selectedExecutionId()) => {
    if (!id) return;
    try {
      const response = await client.request(`data-files?execution_id=${encodeURIComponent(id)}`);
      const data = await response.json();
      if (id !== selectedExecutionId()) return;
      if (!response.ok) throw new Error(data.error);
      setFiles(data.files); setGrowing(data.growing); setTruncated(data.truncated); setFileError("");
    } catch (error) { if (id === selectedExecutionId()) setFileError(String(error)); }
  };
  createEffect(selectedExecutionId, id => { setFiles([]); setFileError(""); void loadFiles(id); });
  const loadExecutions = async () => {
    const response = await client.request("executions");
    if (!response.ok) {
      return;
    }
    const data = (await response.json()) as { executions: Execution[] };
    setExecutions(data.executions);
  };

  onSettled(() => {
    void loadExecutions();
    const timer = window.setInterval(() => {
      void loadExecutions();
      void loadFiles();
    }, 2000);
    return () => window.clearInterval(timer);
  });

  return (
    <ExecutionViewerLayout
      title={t("Data")}
      executions={executions}
      selectedExecutionId={selectedExecutionId}
      selectedExecution={selectedExecution}
      emptyContentTitle={t("Preview & files")}
      emptySelectionText={t("Select an execution to view data.")}
      onSelectExecution={execution => navigate(`/executions/${execution.id}/data`)}
    >
      <section class="mb-6 rounded-xl border border-border p-4">
        <h3 class="mb-2 font-semibold">{t("Files")}</h3>
        <p class="mb-3 text-xs text-muted-foreground">{t("Original files in {{path}}. Downloads stream directly from disk.", { path: `data/${selectedExecutionId()}/` })}</p>
        <Show when={growing()}><p class="mb-2 text-xs text-warning">{t("This execution is running. Files may still grow; downloads include bytes present when the download starts.")}</p></Show>
        <Show when={fileError()}><p role="alert" class="text-sm text-warning">{fileError()} <Button variant="secondary" onClick={() => void loadFiles()}>{t("Retry")}</Button></p></Show>
        <For each={files()} fallback={<p class="text-sm text-muted-foreground">{t("No output files in this execution directory.")}</p>}>{file => <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2 text-sm"><a class="break-all text-primary hover:underline" href={client.downloadUrl(selectedExecutionId(), file.path)} download={file.path.split("/").at(-1)}>{file.path}</a><span class="text-xs text-muted-foreground">{file.size.toLocaleString(locale())} {t("bytes ·")} {new Date(file.modifiedAt).toLocaleString(locale())}</span></div>}</For>
        <Show when={truncated()}><p class="text-xs text-warning">{t("File listing limited to 1,000 files, 10,000 entries and 16 directory levels.")}</p></Show>
      </section>
      <h3 class="mb-2 font-semibold">{t("Preview")}</h3><p class="mb-3 text-xs text-muted-foreground">{t("At most 100 samples / 1 MiB per execution. A preview is not a complete or representative dataset.")}</p>
      <Show when={list.error()}>{message => <p role="alert" class="mb-3 text-sm text-destructive">{message()} <Button variant="secondary" onClick={() => void list.reload()}>{t("Retry")}</Button></p>}</Show>
      <div class="grid min-w-0 gap-3" aria-busy={list.loading() ? "true" : "false"}>
        <For each={list.items()} fallback={<div class="text-sm text-muted-foreground">{t("No preview provided. Output files may still be available.")}</div>}>
          {item => (
            <article class="min-w-0 overflow-hidden rounded-lg border border-border bg-background p-2">
              <div class="mb-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                <span>{item.spider || t("Sample")}</span>
              </div>
              <pre class="json-output">{highlightJson(item.item)}</pre>
            </article>
          )}
        </For>
      </div>
      <Pagination
        {...list.pagination()}
        loading={list.loading()}
        itemLabel="samples"
        onPageChange={list.setPage}
        onPageSizeChange={list.setPageSize}
      />
    </ExecutionViewerLayout>
  );
}
