import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "../api";
import { navigate } from "../router";
import { useScope } from "../scope";
import { buildTriggerIndex, thenUses, triggersOf, type TriggerIndex } from "../triggers-model";
import { ghostButton, hint } from "../ui";
import { Badge } from "./Badge";

export function useTriggerIndex(): TriggerIndex | undefined {
  const { scope } = useScope();
  const query = useQuery({ queryKey: ["compiled-triggers", scope.repo], queryFn: api.compiledTriggers, refetchInterval: 15000 });
  const rows = query.data?.items;
  return useMemo(() => (rows === undefined ? undefined : buildTriggerIndex(rows)), [rows]);
}

export function CardTriggers({
  index,
  origin,
  id,
  empty,
}: {
  index: TriggerIndex | undefined;
  origin: "cron" | "webhook";
  id: string;
  empty?: string;
}) {
  const [open, setOpen] = useState(false);
  if (index === undefined) return null;
  const { generated, yours } = triggersOf(index, origin, id);
  const total = generated.length + yours.length;
  if (total === 0 && empty === undefined) return null;
  return (
    <div className="flex flex-col gap-1">
      {total === 0 ? (
        <p className={hint}>{empty}</p>
      ) : (
        <button type="button" className={`${ghostButton} self-start`} aria-expanded={open} onClick={() => setOpen(!open)}>
          {`Triggers (${String(total)})`}
        </button>
      )}
      {open && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 font-mono text-xs" data-card-triggers={id}>
          {generated.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2">
              <Badge>generated</Badge>
              <span className="wrap-anywhere">{row.id}</span>
              <span className="text-muted">{`when ${row.when.join(", ")} → ${thenUses(row.action)}`}</span>
            </li>
          ))}
          {yours.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">yours</Badge>
              <span className="wrap-anywhere">{row.id}</span>
              <span className="text-muted">{`when ${row.when.join(", ")} → ${thenUses(row.action)}`}</span>
              <button type="button" className={ghostButton} onClick={() => navigate("triggers", row.id)}>
                Open in Triggers
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
