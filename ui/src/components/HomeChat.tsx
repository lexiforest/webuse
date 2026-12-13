import { useI18n } from "~/lib/i18n/context";
import { Show, createSignal, onCleanup, onMount } from "solid-js";
import { A } from "@solidjs/router";
import { FiPlus } from "solid-icons/fi";
import Harness, { type HarnessMessage, type ToolActivity } from "~/components/Harness";
import type { ThinkingLevel } from "~/lib/thinking";
import { createdProjectHref, type CreatedHomeProject } from "~/lib/home-project";
import HomeHistory from "~/components/HomeHistory";
import { Button } from "~/components/ui/button";

type Snapshot = {
  thread?: { id: number; title: string };
  messages: (HarnessMessage & { metadata?: { projectCreated?: CreatedHomeProject } })[];
  thinkingLevel: ThinkingLevel;
  running: boolean;
  waiting?: boolean;
  progress?: { text: string; thinking: string; tools: ToolActivity[]; status: string };
};

export default function HomeChat(props: { threadId: string; draft?: string; saveDraft: (value: string) => void }) {
  const { t } = useI18n();
  const submittedMessageIds = new Set<number>();
  const [snapshot, setSnapshot] = createSignal<Snapshot>({ messages: [], thinkingLevel: "medium", running: false });
  const [value, setValue] = createSignal(props.draft || "");
  const [loading, setLoading] = createSignal(true);
  const [action, setAction] = createSignal<string>();
  const [error, setError] = createSignal<string>();
  const [readError, setReadError] = createSignal<string>();
  const controller = new AbortController();
  let revision = 0, reading = false;
  const endpoint = `/api/home-assistant?thread_id=${encodeURIComponent(props.threadId)}`;
  onCleanup(() => props.saveDraft(value()));

  function navigate(href: string) {
    window.history.pushState(null, "", href);
    // pushState alone does not notify the router.
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  }

  async function newConversation() {
    if (action()) return;
    setAction("create"); setError(undefined);
    try {
      const response = await fetch("/api/home-threads", { method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thinkingLevel: snapshot().thinkingLevel }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create a conversation.");
      if (!controller.signal.aborted) navigate(`/?conversation=${data.thread.id}`);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setAction(undefined); }
  }

  function applySnapshot(data: Snapshot) {
    setSnapshot(data);
    const href = createdProjectHref(data.messages, submittedMessageIds);
    if (href) {
      submittedMessageIds.clear();
      window.dispatchEvent(new Event("webuse:projects-changed"));
      navigate(href);
    }
  }

  async function refresh() {
    if (reading || action()) return;
    reading = true;
    const current = revision;
    try {
      const response = await fetch(endpoint, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not refresh Webuse. Retrying…");
      if (current === revision) { applySnapshot(data); setReadError(undefined); setLoading(false); }
    } catch (cause) {
      if (!controller.signal.aborted && current === revision) setReadError(String(cause instanceof Error ? cause.message : cause));
    } finally { reading = false; }
  }

  async function update(method: string, body?: unknown) {
    if (action()) return;
    revision++;
    setAction(method); setError(undefined);
    try {
      const response = await fetch(endpoint, { method, signal: controller.signal, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update Webuse.");
      if (!controller.signal.aborted) {
        if (method === "POST" && Number.isInteger(data.submittedMessageId)) submittedMessageIds.add(data.submittedMessageId);
        applySnapshot(data); setReadError(undefined); return true;
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not update Webuse.");
    } finally { setAction(undefined); }
    return false;
  }

  async function send() {
    const draft = value();
    if (!draft.trim()) return;
    if (await update("POST", { message: draft.trim() }) && value() === draft) setValue("");
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    onCleanup(() => { clearInterval(timer); controller.abort(); });
  });

  return <section aria-label={t("Webuse workspace conversation")} class="home-chat project-harness-full -mx-3 flex min-h-0 min-w-0 flex-1 flex-col pb-2 pt-3 md:pt-12">
    <header class="relative mb-5 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-sm font-semibold text-foreground">{t("Overview")} <span class="font-normal text-muted-foreground">{t("· Home(Not In Project)")}</span></h1>
        <p class="mt-1 max-w-72 truncate text-xs text-muted-foreground">{snapshot().thread?.title || t("All projects, settings, and monitoring")}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" disabled={!!action()} onClick={() => void newConversation()}><FiPlus aria-hidden="true" />{t("New conversation")}</Button>
        <HomeHistory threadId={props.threadId} onSelect={id => navigate(`/?conversation=${id}`)} />
        <Button as={A} href="/projects/create" variant="secondary">{t("New project")}</Button>
      </div>
    </header>
    <Show when={error() || readError()}><div role="alert" class="mb-3 text-sm text-warning">{error() || readError()}</div></Show>
    <Harness messages={snapshot().messages} value={value()} onValueChange={setValue} onSubmit={() => void send()}
      assistantName="Webuse" inputLabel={t("Message to Webuse")} placeholder={t("Describe a crawler or ask about your projects…")}
      emptyTitle={t("What would you like to crawl?")} emptyDescription={t("Describe a new crawler, or ask about recent runs, failures, and settings.")}
      loading={loading()} disabled={!snapshot().thread} submitting={!!action()} busy={snapshot().running || snapshot().waiting} pending={snapshot().running || snapshot().waiting}
      pendingText={snapshot().waiting ? t("Waiting for another Webuse conversation…") : snapshot().progress?.status || t("Checking project activity…")} streamedText={snapshot().progress?.text}
      streamedThinking={snapshot().progress?.thinking} tools={snapshot().progress?.tools}
      thinkingLevel={snapshot().thinkingLevel} thinkingSaving={!!action()}
      onThinkingLevelChange={level => void update("PATCH", { thinkingLevel: level })}
      onCancel={() => void update("DELETE")} />
  </section>;
}
