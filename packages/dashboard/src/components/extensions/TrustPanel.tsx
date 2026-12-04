import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { InspectionView, PlannedPackView } from "../../api";
import { listText, permissionText } from "../../packs-text";
import { useProtectDraft } from "../../refresh-guard";
import { ghostButton, hint, primaryButton, surface } from "../../ui";
import { Badge } from "../Badge";
import { ProblemList, WarningList } from "../EmptyState";
import { ActionLabel } from "../Icon";
import { CodeBlock } from "../LogBlock";
import { diffBlock } from "../../log-format";
import { useToast } from "../Toast";
import { useRefreshExtensions } from "./refresh";

function PlannedBlock({ pack }: { pack: PlannedPackView }) {
  const r = pack.report;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-medium">
          {pack.id}@{pack.version}
        </span>
        <Badge tone="info">{pack.status}</Badge>
        {pack.previous !== null && <Badge>from {pack.previous}</Badge>}
      </div>
      <p className={hint}>
        {pack.source}
        {pack.commit === null ? "" : ` @ ${pack.commit}`}
      </p>
      <p>{permissionText({ permissions: r.permissions })}</p>
      <p>Environment: {listText(r.env)}</p>
      <p>Binaries: {listText(r.bins.map((b) => `${b.name}${b.found ? "" : " (not found)"}`))}</p>
      <p>Requires: {listText(Object.entries(r.requires).map(([id, range]) => `${id} ${range}`))}</p>
      <p>Integrations: {listText(r.integrations)}</p>
      <details open>
        <summary>Scripts ({r.scripts.length})</summary>
        <ul className="m-0 pl-5 font-mono text-xs">
          {r.scripts.map((s) => (
            <li key={s.path}>
              {s.path} · {s.interpreter ?? "binary"}
              {s.referencedBy.length > 0 ? ` · ${s.referencedBy.join(" ")}` : ""}
            </li>
          ))}
          {r.commands.map((c) => (
            <li key={`${c.file}:${c.command}`}>
              command {c.command} · {c.file}
            </li>
          ))}
        </ul>
      </details>
      <WarningList warnings={r.warnings} />
      {pack.changes.length > 0 && (
        <details open>
          <summary>Changes since {pack.previous ?? "the installed version"}</summary>
          {pack.changes.map((c) => (
            <div key={c.path}>
              <p className="font-mono text-xs">
                {c.status} {c.path} ({c.kind})
              </p>
              <CodeBlock block={diffBlock(c.diff)} className="m-0 bg-bg p-2 text-xs" />
            </div>
          ))}
        </details>
      )}
      <p className={hint}>{r.unsandboxed}</p>
    </div>
  );
}

export function TrustPanel({ view, onDone }: { view: InspectionView; onDone: () => void }) {
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const confirm = useMutation({
    mutationFn: () => api.installPack(view.token),
    onSuccess: (done) => {
      toast.push("ok", `Installed ${done.installed.join(", ")}`);
      refresh();
      onDone();
    },
  });
  const cancel = useMutation({ mutationFn: () => api.cancelPack(view.token), onSuccess: onDone });
  useProtectDraft(false, confirm.isPending || cancel.isPending, onDone);
  return (
    <section className={`${surface} flex flex-col gap-3 border-warn/60 p-4`} aria-label="Trust review">
      <p className="text-sm font-medium text-warn">Review before you confirm: these scripts run with your own permissions.</p>
      {view.packs.map((pack) => (
        <PlannedBlock key={pack.id} pack={pack} />
      ))}
      <ProblemList problems={view.problems} />
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButton}
          disabled={confirm.isPending || view.problems.length > 0}
          onClick={() => confirm.mutate()}
        >
          <ActionLabel icon="download" label="Confirm and install" showLabel />
        </button>
        <button type="button" className={ghostButton} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          <ActionLabel icon="close" label="Cancel" />
        </button>
      </div>
      {confirm.error && <ProblemList problems={problemsOf(confirm.error)} />}
    </section>
  );
}
