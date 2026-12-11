import { useI18n } from "~/lib/i18n/context";
import { Button } from "~/components/ui/button";
import { For, createEffect, createSignal } from "solid-js";

type PaginationProps = {
  page: number;
  pageSize: number;
  totalItems: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
};

export default function Pagination(props: PaginationProps) {
  const { t, label, locale } = useI18n();
  const [jump, setJump] = createSignal(String(props.page));
  createEffect(() => setJump(String(props.page)));
  const totalPages = () => Math.max(1, Math.ceil(props.totalItems / props.pageSize));
  const startItem = () => (props.totalItems === 0 ? 0 : (props.page - 1) * props.pageSize + 1);
  const endItem = () => Math.min(props.totalItems, props.page * props.pageSize);
  const itemLabel = () => props.itemLabel ?? "items";

  return (
    <div class="mt-4 flex flex-col gap-3 border-t border-border pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <div>
        {t("Showing {{start}}–{{end}} of {{total}}", { start: startItem().toLocaleString(locale()), end: endItem().toLocaleString(locale()), total: props.totalItems.toLocaleString(locale()) })} {label(itemLabel())}
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2">{t("Per page")} <select class="rounded border border-input bg-background px-2 py-1.5 text-foreground" value={props.pageSize} disabled={props.loading}
            onChange={event => props.onPageSizeChange(Number(event.currentTarget.value))}>
            <For each={[10, 20, 50, 100]}>{size => <option value={size} selected={size === props.pageSize}>{size}</option>}</For>
          </select>
        </label>
        <form class="flex items-center gap-2" onSubmit={event => {
          event.preventDefault();
          const value = Number(jump());
          if (!Number.isSafeInteger(value) || value < 1 || value > totalPages()) return;
          props.onPageChange(value);
        }}>
          <label class="flex items-center gap-2">{t("Page")} <input class="w-20 rounded border border-input bg-background px-2 py-1.5 text-foreground" type="number" min="1" max={totalPages()} step="1" required
              value={jump()} disabled={props.loading} onInput={event => setJump(event.currentTarget.value)} />
          </label>
          <Button variant="secondary" type="submit" disabled={props.loading}>{t("Go")}</Button>
        </form>
        <Button variant="secondary"
          type="button"
          disabled={props.loading || props.page <= 1}
          onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
        > {t("Previous")} </Button>
        <span class="min-w-16 text-center text-foreground">
          {props.page} / {totalPages()}
        </span>
        <Button variant="secondary"
          type="button"
          disabled={props.loading || props.page >= totalPages()}
          onClick={() => props.onPageChange(Math.min(totalPages(), props.page + 1))}
        > {t("Next")} </Button>
      </div>
    </div>
  );
}
