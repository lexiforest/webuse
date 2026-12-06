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
  const [jump, setJump] = createSignal(String(props.page));
  createEffect(() => setJump(String(props.page)));
  const totalPages = () => Math.max(1, Math.ceil(props.totalItems / props.pageSize));
  const startItem = () => (props.totalItems === 0 ? 0 : (props.page - 1) * props.pageSize + 1);
  const endItem = () => Math.min(props.totalItems, props.page * props.pageSize);
  const itemLabel = () => props.itemLabel ?? "items";

  return (
    <div class="mt-4 flex flex-col gap-3 border-t border-gray-800 pt-4 text-xs text-gray-400 sm:flex-row sm:items-center sm:justify-between">
      <div>
        Showing {startItem()}-{endItem()} of {props.totalItems} {itemLabel()}
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2">Per page
          <select class="rounded border border-gray-700 bg-gray-900 px-2 py-1.5 text-gray-200" value={props.pageSize} disabled={props.loading}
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
          <label class="flex items-center gap-2">Page
            <input class="w-20 rounded border border-gray-700 bg-gray-900 px-2 py-1.5 text-gray-200" type="number" min="1" max={totalPages()} step="1" required
              value={jump()} disabled={props.loading} onInput={event => setJump(event.currentTarget.value)} />
          </label>
          <Button variant="outline" size="sm" type="submit" disabled={props.loading}>Go</Button>
        </form>
        <Button variant="outline"
          size="sm"
          type="button"
          disabled={props.loading || props.page <= 1}
          onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
        >
          Previous
        </Button>
        <span class="min-w-16 text-center text-gray-300">
          {props.page} / {totalPages()}
        </span>
        <Button variant="outline"
          size="sm"
          type="button"
          disabled={props.loading || props.page >= totalPages()}
          onClick={() => props.onPageChange(Math.min(totalPages(), props.page + 1))}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
