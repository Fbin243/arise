import { columnSizingFeature, createColumnHelper, flexRender, tableFeatures, useTable } from "@tanstack/react-table";
import { useMemo } from "react";
import type { QuestDetail } from "../api";
import { formatDuration, toneOf } from "../lanes";
import { formatTime } from "../time";
import { num, table, tableBox, td, th } from "../ui";
import { ExpandableText } from "./ExpandableText";

type QuestEvent = QuestDetail["events"][number];

interface Row {
  event: QuestEvent;
  gap: number | null;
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
  helper.accessor((r) => r.event.detail, {
    id: "detail",
    header: "Detail",
    cell: (c) => {
      const detail = c.getValue();
      if (detail === "") return <span className="text-dim">–</span>;
      return <pre className="m-0 font-mono text-xs whitespace-pre-wrap wrap-anywhere text-code"><ExpandableText text={detail} /></pre>;
    },
  }),
]);

export function EventsTable({ events }: { events: QuestEvent[] }) {
  const data = useMemo<Row[]>(
    () => events.map((event, i) => ({ event, gap: i > 0 ? event.ts - (events.at(i - 1)?.ts ?? event.ts) : null })),
    [events],
  );
  const older = data.slice(0, -3);
  return (
    <div>
      {older.length > 0 && (
        <details className="mb-2">
          <summary className="cursor-pointer py-1 text-muted">Earlier events ({older.length})</summary>
          <EventRows data={older} />
        </details>
      )}
      <EventRows data={data.slice(-3)} />
    </div>
  );
}

function EventRows({ data }: { data: Row[] }) {
  const instance = useTable({ features, data, columns, getRowId: (r) => String(r.event.id) });
  return (
    <div className={tableBox}>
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
            <tr key={r.id} className="align-top">
              {r.getAllCells().map((c) => (
                <td key={c.id} className={td}>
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
