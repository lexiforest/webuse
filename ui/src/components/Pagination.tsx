import { useI18n } from "~/lib/i18n/context";
import { Button } from "~/components/ui/button";
import { SelectField } from "~/components/ui/select";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { createEffect, createSignal } from "solid-js";

const pageSizes = [10, 20, 50, 100].map(value => ({ value, label: String(value) }));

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
        <SelectField class="flex-row items-center gap-2" labelClass="text-xs" triggerClass="w-20"
          label={t("Per page")} options={pageSizes} value={props.pageSize} disabled={props.loading}
          onChange={value => props.onPageSizeChange(value)} />
        <form class="flex items-center gap-2" onSubmit={event => {
          event.preventDefault();
          const value = Number(jump());
          if (!Number.isSafeInteger(value) || value < 1 || value > totalPages()) return;
          props.onPageChange(value);
        }}>
          <TextField class="flex-row items-center gap-2" value={jump()} disabled={props.loading} required onChange={setJump}>
            <TextFieldLabel class="text-xs">{t("Page")}</TextFieldLabel>
            <TextFieldInput class="w-20" type="number" min="1" max={totalPages()} step="1" />
          </TextField>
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
