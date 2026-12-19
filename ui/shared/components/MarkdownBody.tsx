import { useWebuse } from "../context";
import { createEffect, createMemo } from "solid-js";

const minimumColumnWidth = 64;

export default function MarkdownBody(props: { html: string }) {
  const { href } = useWebuse();
  let body!: HTMLDivElement;
  const html = createMemo(() => props.html);
  const columnWidths = new Map<number, number[]>();

  createEffect(html, value => {
    body.innerHTML = value;
    for (const link of body.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const path = link.getAttribute("href")!;
      if (/^\/(projects|executions|stats|settings)(?:[/?#]|$)/.test(path)) {
        try { link.href = href(path); } catch { link.removeAttribute("href"); }
      }
    }
    body.querySelectorAll("table").forEach((table, tableIndex) => {
      const headers = Array.from(table.tHead?.rows[0]?.cells ?? []);
      if (!headers.length) return;

      const scroll = document.createElement("div");
      scroll.className = "llm-table-scroll";
      table.before(scroll);
      scroll.append(table);
      const columns = document.createElement("colgroup");
      headers.forEach(() => columns.append(document.createElement("col")));
      table.prepend(columns);
      let widths = columnWidths.get(tableIndex);
      if (widths?.length !== headers.length) widths = undefined;
      const handles: HTMLSpanElement[] = [];

      function applyWidths() {
        if (!widths) return;
        table.style.tableLayout = "fixed";
        table.style.width = `${widths.reduce((sum, width) => sum + width, 0)}px`;
        widths.forEach((width, index) => {
          (columns.children[index] as HTMLElement).style.width = `${width}px`;
          handles[index]?.setAttribute("aria-valuenow", String(Math.round(width)));
        });
      }

      function currentWidths() {
        return widths ?? headers.map(header => Math.max(minimumColumnWidth, header.getBoundingClientRect().width));
      }

      function resize(index: number, width: number) {
        widths = [...currentWidths()];
        widths[index] = Math.max(minimumColumnWidth, width);
        columnWidths.set(tableIndex, widths);
        applyWidths();
      }

      headers.forEach((header, index) => {
        const handle = document.createElement("span");
        handle.className = "llm-column-resizer";
        handle.tabIndex = 0;
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-orientation", "vertical");
        handle.setAttribute("aria-label", `Resize ${header.textContent?.trim() || `column ${index + 1}`}`);
        handle.setAttribute("aria-valuemin", String(minimumColumnWidth));
        handle.title = "Drag to resize column; use arrow keys when focused";
        let drag: { pointerId: number; x: number; width: number } | undefined;
        handle.onpointerdown = event => {
          if (event.button !== 0) return;
          event.preventDefault();
          handle.focus({ preventScroll: true });
          widths = currentWidths();
          drag = { pointerId: event.pointerId, x: event.clientX, width: widths[index] };
          handle.setPointerCapture(event.pointerId);
        };
        handle.onpointermove = event => {
          if (drag?.pointerId === event.pointerId) resize(index, drag.width + event.clientX - drag.x);
        };
        handle.onpointerup = event => {
          if (drag?.pointerId === event.pointerId) handle.releasePointerCapture(event.pointerId);
          drag = undefined;
        };
        handle.onlostpointercapture = () => { drag = undefined; };
        handle.onfocus = () => handle.setAttribute("aria-valuenow", String(Math.round(currentWidths()[index])));
        handle.onkeydown = event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          resize(index, currentWidths()[index] + (event.key === "ArrowRight" ? 16 : -16));
        };
        handles.push(handle);
        header.append(handle);
      });
      applyWidths();
    });
  });

  return <div ref={body} class="llm-message-body" />;
}
