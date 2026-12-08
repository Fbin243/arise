import { columnSizingFeature, createColumnHelper, flexRender, tableFeatures, useTable } from "@tanstack/react-table";
import { memo, useMemo, useRef, useState } from "react";
import type { QuestDetail } from "../api";
import { formatDuration, toneOf } from "../lanes";
import { formatTime } from "../time";
import { ghostButton, num, table, tableBox, td, th } from "../ui";
import { useFindDocuments } from "../page-find-index";
import { ExpandableText } from "./ExpandableText";
import { textFormat } from "../log-format";
import { CodeBlock } from "./LogBlock";

type QuestEvent = QuestDetail["events"][number];

interface Row {
  event: QuestEvent;
  gap: number | null;
  index: number;
}

const DOT: Record<string, string> = {
  agent: "bg-accent",
  ok: "bg-ok",
  bad: "bg-bad",
  plain: "bg-line-2",
};

const features = tableFeatures({ columnSizingFeature });

const helper = createColumnHelper<typeof features, Row>();

const columns = helper.columns([
  helper.accessor((r) => r.event.ts, {
    id: "time",
    header: "Time",
    size: 96,
    cell: (c) => <time className={`${num} text-xs whitespace-nowrap text-muted`}>{formatTime(c.getValue())}</time>,
  }),
  helper.accessor((r) => r.gap, {
    id: "gap",
    header: "Since prev",
    size: 88,
    cell: (c) => {
      const gap = c.getValue();
      return <span className={`${num} text-xs whitespace-nowrap text-dim`}>{gap === null ? "–" : `+${formatDuration(gap)}`}</span>;
    },
  }),
  helper.accessor((r) => r.event.kind, {
    id: "kind",
    header: "Event",
    size: 208,
    cell: (c) => (
      <span className="flex items-start gap-2">
        <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rotate-45 ${DOT[toneOf(c.getValue())] ?? DOT["plain"]}`} />
        <span className="min-w-0 font-mono text-md font-medium wrap-anywhere">{c.getValue()}</span>
      </span>
    ),
  }),
  helper.accessor((r) => textFormat(r.event.detail), {
    id: "detail",
    header: "Detail",
    cell: (c) => {
      const detail = c.getValue();
      if (detail.text === "") return <span className="text-dim">–</span>;
      if (detail.kind !== "text") return <CodeBlock block={detail} className="m-0 text-xs" />;
      return <pre className="m-0 font-mono text-xs whitespace-pre-wrap wrap-anywhere text-code"><ExpandableText text={detail.text} links /></pre>;
    },
  }),
]);

export const EventsTable = memo(function EventsTable({ events }: { events: QuestEvent[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ index: number; revision: number } | null>(null);
  const [limit, setLimit] = useState(3);
  const selected = selection?.index ?? null;
  const data = useMemo<Row[]>(
    () => events.map((event, i) => ({ event, index: i, gap: i > 0 ? event.ts - (events.at(i - 1)?.ts ?? event.ts) : null })),
    [events],
  );
  const tail = Math.max(0, data.length - limit);
  const focus = selected !== null && selected < tail;
  const start = focus ? Math.max(0, selected - 12) : tail;
  const end = focus ? Math.min(tail, selected + 13) : data.length;
  const hidden = focus ? tail - (end - start) : tail;
  const documents = useMemo(() => data.flatMap((row) => Object.entries({
    time: formatTime(row.event.ts), gap: row.gap === null ? "–" : `+${formatDuration(row.gap)}`,
    kind: row.event.kind, detail: textFormat(row.event.detail).text || "–",
  }).map(([key, value]) => ({ key: `${row.index}:${key}`, text: value }))), [data]);
  const indexed = useFindDocuments(root, documents, (key) => setSelection((previous) => ({ index: Number(key.split(":")[0]), revision: (previous?.revision ?? 0) + 1 })));
  return (
    <div ref={root}>
      {hidden > 0 && <button type="button" className={`${ghostButton} mb-2`} onClick={() => setLimit((value) => value + 25)}>Show more events ({hidden})</button>}
      <EventRows data={data.slice(start, end)} indexed={indexed} label={focus ? "Earlier events" : "Recent events"} />
      {focus && <EventRows data={data.slice(tail)} indexed={indexed} label="Recent events" />}
    </div>
  );
});

function EventRows({ data, indexed, label }: { data: Row[]; indexed: boolean; label: string }) {
  const instance = useTable({ features, data, columns, getRowId: (r) => String(r.event.id) });
  return (
    <div className={`${tableBox} [contain:inline-size]`} role="region" aria-label={label} tabIndex={0}>
      <table className={`${table} min-w-176 table-fixed`}>
        <caption className="sr-only">Quest events</caption>
        <colgroup>
          {instance.getAllLeafColumns().map((c) => (
            <col key={c.id} style={c.id === "detail" ? undefined : { width: c.getSize() }} />
          ))}
        </colgroup>
        <thead>
          {instance.getHeaderGroups().map((g) => (
            <tr key={g.id}>
              {g.headers.map((h) => (
                <th key={h.id} scope="col" className={th}>
                  {flexRender(h.column.columnDef.header, h.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {instance.getRowModel().rows.map((r) => (
            <tr key={r.id} data-page-find-indexed={indexed ? "" : undefined} className="align-top">
              {r.getAllCells().map((c) => (
                <td key={c.id} className={td} data-find-document={`${r.original.index}:${c.column.id}`}>
                  {flexRender(c.column.columnDef.cell, c.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
