import { useMemo, useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { InspectionView, PackView, PlannedPackView } from "../api";
import { Badge, type BadgeTone } from "../components/Badge";
import { EmptyState, ErrorState, ProblemList, Skeleton, WarningList } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { parseJson } from "../json";
import { listText, permissionText } from "../packs-text";
import { useScope } from "../scope";
import { useFindReveal } from "../page-find-state";
import { button, dangerButton, field, ghostButton, hint, primaryButton, surface } from "../ui";
import { useJsonDraft } from "../json-draft";

const statusTone: Record<string, BadgeTone> = { active: "ok", disabled: "neutral", invalid: "bad" };

function TrustPanel({ view, onDone }: { view: InspectionView; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useMutation({
    mutationFn: () => api.installPack(view.token),
    onSuccess: (done) => {
      toast.push("ok", `Installed ${done.installed.join(", ")}`);
      void qc.invalidateQueries({ queryKey: ["packs"] });
      onDone();
    },
  });
  const cancel = useMutation({ mutationFn: () => api.cancelPack(view.token), onSuccess: onDone });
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
              <pre className="m-0 overflow-x-auto bg-bg p-2 font-mono text-xs">{c.diff}</pre>
            </div>
          ))}
        </details>
      )}
      <p className={hint}>{r.unsandboxed}</p>
    </div>
  );
}

function ConfigEditor({ pack }: { pack: PackView }) {
  const { scope } = useScope();
  const qc = useQueryClient();
  const toast = useToast();
  const { text, setText, changed } = useJsonDraft(pack.config);
  const save = useMutation({
    mutationFn: () => {
      const parsed = parseJson(text);
      if (!parsed.ok || typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) {
        throw new Error("config must be a JSON object");
      }
      return api.savePackSettings(pack.id, scope, { config: Object.fromEntries(Object.entries(parsed.value)) });
    },
    onSuccess: () => {
      toast.push("ok", `Saved ${pack.id} config`);
      void qc.invalidateQueries({ queryKey: ["packs"] });
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <textarea
        className={`${field} min-h-28 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`${pack.id} config`}
      />
      {pack.configSchema === null && <p className={hint}>This pack declares no config.</p>}
      <div>
        <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate()}>
          <ActionLabel icon="save" label="Save config" />
        </button>
      </div>
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {changed && <p className={hint}>Configuration changed on the server. Your draft is preserved.</p>}
    </div>
  );
}

function Card({ pack, newer, onInspect }: { pack: PackView; newer: boolean; onInspect: (view: InspectionView) => void }) {
  const { scope } = useScope();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configText = useMemo(() => JSON.stringify(pack.config, null, 2), [pack.config]);
  useFindReveal(configText, () => setOpen(true), !open);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["packs"] });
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
  return (
    <li className={`${surface} flex flex-col gap-2 p-4`}>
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
          <button type="button" className={button} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
            <ActionLabel icon="power" label={pack.enabled ? "Disable" : "Enable"} />
          </button>
          {!builtin && (
            <button type="button" className={dangerButton} disabled={remove.isPending} onClick={() => remove.mutate()}>
              <ActionLabel icon="delete" label="Remove" />
            </button>
          )}
        </span>
      </div>
      {pack.description !== "" && <p className="text-sm text-muted">{pack.description}</p>}
      <p className="font-mono text-xs wrap-anywhere text-muted">{permissionText(pack)}</p>
      <p className="font-mono text-xs wrap-anywhere text-muted">
        {Object.entries(pack.provides)
          .filter(([, names]) => names.length > 0)
          .map(([kind, names]) => `${kind}: ${names.join(", ")}`)
          .join(" · ")}
      </p>
      {pack.requires.env.length > 0 && <p className={hint}>Needs {pack.requires.env.join(", ")}</p>}
      <ProblemList problems={pack.problems} />
      {update.error && <ProblemList problems={problemsOf(update.error)} />}
      {open && <ConfigEditor pack={pack} />}
    </li>
  );
}

function InstallForm({ onInspect }: { onInspect: (view: InspectionView) => void }) {
  const { scope } = useScope();
  const [source, setSource] = useState("");
  const inspect = useMutation({ mutationFn: () => api.inspectPack(source.trim(), scope), onSuccess: onInspect });
  return (
    <form
      className="mb-4 flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (source.trim() !== "") inspect.mutate();
      }}
    >
      <div className="flex gap-2">
        <input
          className={`${field} min-w-0 flex-1 font-mono`}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="github:owner/repo/pack@v1.0.0"
          aria-label="Pack source"
        />
        <button type="submit" className={button} disabled={inspect.isPending || source.trim() === ""}>
          <ActionLabel icon="search" label="Inspect" showLabel />
        </button>
      </div>
      {inspect.error && <ProblemList problems={problemsOf(inspect.error)} />}
    </form>
  );
}

export function PacksPage() {
  const { scope } = useScope();
  const [review, setReview] = useState<InspectionView | null>(null);
  const query = useQuery({ queryKey: ["packs", scope.repo], queryFn: () => api.packs(scope.repo), refetchInterval: 15000 });
  const outdated = useQuery({
    queryKey: ["packs", "outdated", scope.scope, scope.repo],
    queryFn: () => api.outdatedPacks(scope),
    retry: false,
  });
  const newer = new Set((outdated.data?.items ?? []).filter((item) => item.newer).map((item) => item.id));
  const packs = query.data?.packs ?? [];
  return (
    <PageLayout>
      <PageTitle
        title="Packs"
        blurb="Shareable bundles of agents, pipelines, actions, watchers and more, installed from git. Pack scripts run with your permissions; arise does not sandbox them."
      />
      <InstallForm onInspect={setReview} />
      {review !== null && <TrustPanel view={review} onDone={() => setReview(null)} />}
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {query.data && packs.length === 0 && (
        <EmptyState title="No packs installed" hint="Paste a source above, for example github:owner/repo/pack@v1.0.0." />
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {packs.map((pack) => (
          <Card key={pack.id} pack={pack} newer={newer.has(pack.id)} onInspect={setReview} />
        ))}
      </ul>
      </Reveal>
    </PageLayout>
  );
}
