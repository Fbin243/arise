import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { InspectionView, ModuleView, PackView } from "../../api";
import { anchorOf, requirementsOf } from "../../extensions-model";
import { permissionText } from "../../packs-text";
import { useFindReveal } from "../../page-find-state";
import { useProtectDraft } from "../../refresh-guard";
import { navigate } from "../../router";
import { useScope } from "../../scope";
import { button, dangerButton, ghostButton, hint, surface } from "../../ui";
import { Badge, type BadgeTone } from "../Badge";
import { ProblemList, WarningList } from "../EmptyState";
import { ActionLabel } from "../Icon";
import { useToast } from "../Toast";
import { PackConfigEditor } from "./PackConfig";
import { useRefreshExtensions } from "./refresh";

export const statusTone: Record<string, BadgeTone> = { active: "ok", disabled: "neutral", invalid: "bad" };

export function Provides({ pack }: { pack: PackView }) {
  const text = Object.entries(pack.provides)
    .filter(([, names]) => names.length > 0)
    .map(([kind, names]) => `${kind}: ${names.join(", ")}`)
    .join(" · ");
  return text === "" ? null : <p className="font-mono text-xs wrap-anywhere text-muted">{text}</p>;
}

function Requirements({ pack, integrations }: { pack: PackView; integrations: readonly ModuleView[] }) {
  const unmet = requirementsOf(pack, integrations).filter((req) => req.state !== "ok");
  if (unmet.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-warn">
      {unmet.map((req) => (
        <li key={req.id} className="flex flex-wrap items-center gap-2">
          <span>
            Requires integration {req.id}, which is {req.state === "missing" ? "missing" : "disabled"}.
          </span>
          {req.state === "disabled" && (
            <button type="button" className={ghostButton} onClick={() => navigate("extensions", req.id)}>
              Go to {req.id}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

interface CardProps {
  pack: PackView;
  newer: boolean;
  integrations: readonly ModuleView[];
  onInspect: (view: InspectionView) => void;
  find: { "data-find-document": string | undefined; "data-page-find-indexed": string | undefined };
}

export function PackCard({ pack, newer, integrations, onInspect, find }: CardProps) {
  const { scope } = useScope();
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configText = useMemo(() => JSON.stringify(pack.config, null, 2), [pack.config]);
  useFindReveal(configText, () => setOpen(true), !open);
  const toggle = useMutation({
    mutationFn: () => api.savePackSettings(pack.id, scope, { enabled: !pack.enabled }),
    onSuccess: refresh,
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const update = useMutation({ mutationFn: () => api.inspectPackUpdate(pack.id, scope), onSuccess: onInspect });
  const remove = useMutation({
    mutationFn: () => api.removePack(pack.id, scope),
    onSuccess: refresh,
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const builtin = pack.tier === "builtin";
  useProtectDraft(false, toggle.isPending || update.isPending || remove.isPending, () => setOpen(false));
  return (
    <li id={anchorOf(pack.id)} {...find} className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">
          {pack.id}@{pack.version}
        </span>
        <Badge tone={statusTone[pack.status] ?? "neutral"}>{pack.status}</Badge>
        <Badge tone="info">{pack.tier}</Badge>
        {newer && <Badge tone="warn">update available</Badge>}
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ActionLabel icon="settings" label="Config" />
          </button>
          {!builtin && newer && (
            <button type="button" className={button} disabled={update.isPending} onClick={() => update.mutate()}>
              <ActionLabel icon="refresh" label="Update" />
            </button>
          )}
          {!builtin && (
            <button type="button" className={button} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
              <ActionLabel icon="power" label={pack.enabled ? "Disable" : "Enable"} />
            </button>
          )}
          {!builtin && (
            <button type="button" className={dangerButton} disabled={remove.isPending} onClick={() => remove.mutate()}>
              <ActionLabel icon="delete" label="Remove" />
            </button>
          )}
        </span>
      </div>
      {pack.description !== "" && <p className="text-sm text-muted">{pack.description}</p>}
      <p className="font-mono text-xs wrap-anywhere text-muted">{permissionText(pack)}</p>
      <Provides pack={pack} />
      {pack.requires.env.length > 0 && <p className={hint}>Needs {pack.requires.env.join(", ")}</p>}
      <Requirements pack={pack} integrations={integrations} />
      <WarningList warnings={pack.warnings.filter((w) => !w.includes("requires integration"))} />
      <ProblemList problems={pack.problems} />
      {update.error && <ProblemList problems={problemsOf(update.error)} />}
      {open && <PackConfigEditor pack={pack} />}
    </li>
  );
}
