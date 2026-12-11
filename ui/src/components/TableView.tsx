import { For, type JSX } from "solid-js";
import type { PageInfo } from "~/lib/pagination";

import Pagination from "~/components/Pagination";

type TableViewProps<T> = {
  items: T[];
  columns: JSX.Element[];
  pagination: PageInfo;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  itemLabel?: string;
  loading?: boolean;
  loadingText?: string;
  emptyText?: string;
  renderRow: (item: T) => JSX.Element;
};

export default function TableView<T>(props: TableViewProps<T>) {
  return (
    <>
      <div class="overflow-x-auto">
        <table class="data-table">
          <thead>
            <tr>
              <For each={props.columns}>{column => <th>{column}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For
              each={props.items}
              fallback={
                <tr>
                  <td class="py-10 text-center text-muted-foreground" colspan={props.columns.length}>
                    {props.loading
                      ? props.loadingText ?? "Loading..."
                      : props.emptyText ?? "No rows yet."}
                  </td>
                </tr>
              }
            >
              {item => props.renderRow(item)}
            </For>
          </tbody>
        </table>
      </div>
      <Pagination
        {...props.pagination}
        itemLabel={props.itemLabel}
        onPageChange={props.onPageChange}
        onPageSizeChange={props.onPageSizeChange}
        loading={props.loading}
      />
    </>
  );
}
