import { useNavigate, useParams } from "@solidjs/router";
import { For, Show, createSignal, onCleanup, onMount, type JSX } from "solid-js";

import { Button } from "~/components/ui/button";
import Pagination from "~/components/Pagination";
import { createPaginatedList } from "~/lib/paginated-list";
import ExecutionViewerLayout, { type ExecutionSummary } from "~/components/ExecutionViewerLayout";

type DataItem = {
  id: number;
  jobId: number;
  url: string;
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
  const navigate = useNavigate();
  const params = useParams();
  const [executions, setExecutions] = createSignal<Execution[]>([]);
  const selectedExecutionId = () => params.id ?? "";
  const selectedExecution = () => executions().find(execution => String(execution.id) === selectedExecutionId());
  const list = createPaginatedList<DataItem>(() => `/api/data?execution_id=${encodeURIComponent(selectedExecutionId())}`, "dataItems", 20, 2000);

  const loadExecutions = async () => {
    const response = await fetch("/api/executions");
    if (!response.ok) {
      return;
    }
    const data = (await response.json()) as { executions: Execution[] };
    setExecutions(data.executions);
  };

  onMount(() => {
    void loadExecutions();
    const timer = window.setInterval(() => {
      void loadExecutions();
    }, 2000);
    onCleanup(() => window.clearInterval(timer));
  });

  return (
    <ExecutionViewerLayout
      title="Data"
      description="Items emitted by crawler executions"
      action={<Show when={selectedExecutionId()} fallback={<Button variant="outline" disabled>Export JSONL</Button>}>
        <a class="inline-flex rounded border border-gray-600 bg-gray-800 px-3 py-2 text-sm hover:bg-gray-700"
          href={`/api/data?execution_id=${encodeURIComponent(selectedExecutionId())}&format=jsonl`} download={`execution-${selectedExecutionId()}.jsonl`}>Export JSONL</a>
      </Show>}
      executions={executions}
      selectedExecutionId={selectedExecutionId}
      selectedExecution={selectedExecution}
      emptyContentTitle="Data items"
      emptySelectionText="Select an execution to view data."
      onSelectExecution={execution => navigate(`/executions/${execution.id}/data`)}
    >
      <Show when={list.error()}>{message => <p role="alert" class="mb-3 text-sm text-red-300">{message()} <button class="underline" onClick={() => void list.reload()}>Retry</button></p>}</Show>
      <div class="grid min-w-0 gap-3" aria-busy={list.loading()}>
        <For each={list.items()} fallback={<div class="text-sm text-gray-500">No data items yet.</div>}>
          {item => (
            <article class="min-w-0 overflow-hidden rounded-lg border border-gray-700 bg-gray-900 p-2">
              <div class="mb-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                <a class="min-w-0 truncate text-sky-400 hover:text-sky-300" href={item.url} title={item.url}>
                  {item.url}
                </a>
              </div>
              <pre class="json-output">{highlightJson(item.item)}</pre>
            </article>
          )}
        </For>
      </div>
      <Pagination
        {...list.pagination()}
        loading={list.loading()}
        itemLabel="items"
        onPageChange={list.setPage}
        onPageSizeChange={list.setPageSize}
      />
    </ExecutionViewerLayout>
  );
}
