import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshBoundary, useLiveQuery, useProtectDraft } from "../refresh-guard";
import { useMemo, useState } from "react";
import { api, problemsOf, type GuardrailItem } from "../api";
import { Badge } from "../components/Badge";
import { CodeEditor } from "../components/CodeEditor";
import { EditorLayout } from "../components/EditorLayout";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { ActionLabel } from "../components/Icon";
import { PageLayout, PageTitle } from "../components/Page";
import { Pager, usePaging } from "../components/Pager";
import { Reveal } from "../components/Reveal";
import { Panel } from "../components/TestPanels";
import { CodeBlock } from "../components/LogBlock";
import { jsonBlock } from "../log-format";
import { useToast } from "../components/Toast";
import { draftResult, validateSavedFile, validateYamlDraft } from "../editor-validation";
import { GUARDRAIL_TEMPLATE, filterGuardrails, guardrailKey, guardrailStatus, guardrailText, isEditable } from "../guardrails-model";
import { parseJson } from "../json";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { useDebouncedValue } from "../use-debounced-value";
import { button, dangerButton, field, ghostButton, hint, primaryButton, surface } from "../ui";

const POINTS = ["beforeAgent", "afterAgent", "beforeStep", "afterStep"];

function TestGuardrail({ id, on }: { id: string; on: string[] }) {
  const { scope } = useScope();
  const [point, setPoint] = useState(on[0] ?? POINTS[0] ?? "afterAgent");
  const [input, setInput] = useState("{}");
  const run = useMutation({
    mutationFn: () => {
      const parsed = parseJson(input);
      const body = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed)) : {};
      return api.testGuardrail(id, scope.repo, { point, input: body, labels: {} });
    },
  });
  return (
    <Panel title="Test (runs a trusted script)">
      <div className="flex flex-wrap items-center gap-2">
        <select className={field} aria-label="Point" value={point} onChange={(e) => setPoint(e.target.value)}>
          {POINTS.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="play" label="Run test" showLabel />
        </button>
      </div>
      <CodeEditor language="json" ariaLabel="Input JSON" minHeight="6rem" value={input} onChange={setInput} />
      {run.data && (
        <div className="font-mono text-xs wrap-anywhere" data-guardrail-result="">
          {run.data.ok ? <CodeBlock block={jsonBlock(run.data.decision)} /> : run.data.problems.join("; ")}
          {run.data.applies ? "" : " (does not apply at this point)"}
        </div>
      )}
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
    </Panel>
  );
}

function Editor({ id, creating, onDone }: { id: string; creating: boolean; onDone: (id: string | null) => void }) {
  const { scope } = useScope();
  const toast = useToast();
  const qc = useQueryClient();
  const query = useLiveQuery({ queryKey: ["guardrail", id, scope.repo], queryFn: () => api.guardrail(id, scope.repo), enabled: !creating });
  const [draft, setDraft] = useState<string | null>(creating ? GUARDRAIL_TEMPLATE : null);
  const [name, setName] = useState(id);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["guardrails"] }).then(() => qc.invalidateQueries({ queryKey: ["guardrail"] }));
  const save = useMutation({
    mutationFn: () => api.saveGuardrail(creating ? name.trim() : id, scope, draft ?? query.data?.raw ?? ""),
    onSuccess: (saved) => {
      toast.push("ok", `Saved ${saved.id}`);
      setDraft(null);
      refresh();
      onDone(saved.id);
    },
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.toggleGuardrail(id, scope, enabled),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteGuardrail(id, scope),
    onSuccess: () => {
      toast.push("ok", `Deleted ${id}`);
      refresh();
      onDone(null);
    },
  });
  const item = query.isPlaceholderData ? undefined : query.data;
  const editable = creating || (item !== undefined && isEditable(item));
  const text = draft ?? item?.raw ?? "";
  useProtectDraft(name !== id || (draft !== null && draft !== (creating ? GUARDRAIL_TEMPLATE : item?.raw)),
    save.isPending || toggle.isPending || remove.isPending,
    () => { setDraft(creating ? GUARDRAIL_TEMPLATE : null); setName(id); });
  const fields = (
    <>
      {creating && (
        <input className={`${field} w-full max-w-sm font-mono`} aria-label="Guardrail id" placeholder="id" value={name} onChange={(e) => setName(e.target.value)} />
      )}
      {item !== undefined && !editable && <p className={hint}>{`Defined by ${item.origin}. Create a guardrail with the same id in your files to override it.`}</p>}
      <CodeEditor language="yaml" ariaLabel="Guardrail YAML" minHeight="18rem" readOnly={!editable} value={text} onChange={setDraft} />
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {toggle.error && <ProblemList problems={problemsOf(toggle.error)} />}
      {remove.error && <ProblemList problems={problemsOf(remove.error)} />}
    </>
  );
  return (
    <div data-refresh-editor="" className="flex min-w-0 flex-col gap-3">
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={!creating && query.isPending} fallback={<Skeleton rows={6} />}>
        {editable ? (
          <EditorLayout
            heading={creating ? "New guardrail" : id}
            label="Guardrail editor"
            className="flex min-w-0 flex-col gap-3"
            secondary={!creating && item !== undefined && (
              <>
                <button type="button" className={ghostButton} disabled={toggle.isPending} onClick={() => toggle.mutate(!item.enabled)}>
                  {item.enabled ? "Disable" : "Enable"}
                </button>
                <button type="button" className={dangerButton} disabled={remove.isPending} onClick={() => remove.mutate()}>
                  <ActionLabel icon="delete" label="Delete" showLabel />
                </button>
              </>
            )}
            save={{ onClick: () => save.mutate(), pending: save.isPending, disabled: creating && name.trim() === "", saved: save.isSuccess, failed: save.isError }}
            validation={{
              inputs: [creating, name, item, text, scope.scope, scope.repo],
              check: () => {
                if (creating && name.trim() === "") return draftResult(["Enter a guardrail id"], "");
                if (!creating && item !== undefined && text === item.raw) return validateSavedFile(item.path);
                return validateYamlDraft(text, "none");
              },
            }}
          >
            {fields}
          </EditorLayout>
        ) : fields}
        {!creating && item !== undefined && <TestGuardrail key={item.id} id={item.id} on={item.on} />}
      </Reveal>
    </div>
  );
}

function Row({ item, selected }: { item: GuardrailItem; selected: boolean }) {
  return (
    <button
      type="button"
      data-nav-item={item.id}
      aria-pressed={selected}
      className={`${surface} flex w-full flex-wrap items-center gap-2 p-2 text-left`}
      onClick={() => navigate("guardrails", item.id)}
    >
      <span className="font-mono text-sm wrap-anywhere">{item.id}</span>
      <Badge>{item.origin.split(":")[0] ?? item.origin}</Badge>
      <span className="font-mono text-xs text-muted">{item.on.join(", ")}</span>
      <Badge tone={item.problems.length > 0 ? "bad" : "neutral"}>{guardrailStatus(item)}</Badge>
    </button>
  );
}

function List({ items, selected }: { items: readonly GuardrailItem[]; selected: string | null }) {
  const [text, setText] = useState("");
  const query = useDebouncedValue(text, 180);
  const shown = useMemo(() => filterGuardrails(items, query), [items, query]);
  const paging = usePaging(shown, "Guardrails", query, guardrailText);
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Guardrails">
      <FilterBar query={text} onQuery={setText} label="Search guardrails" placeholder="Search id, point, script…" shown={shown.length} total={items.length} />
      {items.length === 0 && <EmptyState title="No guardrails" hint="Create one with New guardrail." />}
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-1 p-0">
        {paging.rows.map((item) => (
          <li key={guardrailKey(item)} {...paging.findProps(item)}>
            <Row item={item} selected={selected === item.id && item.shadowedBy === null} />
          </li>
        ))}
      </ul>
      <Pager {...paging.pager} />
    </section>
  );
}

function GuardrailsContent({ route }: { route: Route }) {
  const { scope } = useScope();
  const [creating, setCreating] = useState(false);
  const list = useLiveQuery({ queryKey: ["guardrails", scope.repo], queryFn: () => api.guardrails(scope.repo) });
  const items = list.data?.items ?? [];
  const finish = (id: string | null) => {
    setCreating(false);
    navigate("guardrails", id);
  };
  return (
    <PageLayout>
      <PageTitle
        title="Guardrails"
        blurb="Scripts that can allow, block, modify or retry an agent step. They run when config, a pipeline or an agent lists their id under guardrails."
        actions={
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            <ActionLabel icon="plus" label="New guardrail" />
          </button>
        }
      />
      {list.error && <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />}
      {list.data && <ProblemList problems={list.data.problems} />}
      <Reveal loading={list.isPending} fallback={<Skeleton rows={4} />}>
        <div className="grid min-w-0 grid-cols-1 items-start gap-5 @min-[760px]/page:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <List items={items} selected={route.id} />
          <div className="min-w-0">
            {creating && <Editor key="new" id="" creating onDone={finish} />}
            {!creating && route.id !== null && <Editor key={route.id} id={route.id} creating={false} onDone={finish} />}
          </div>
        </div>
      </Reveal>
    </PageLayout>
  );
}

export function GuardrailsPage({ route }: { route: Route }) {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}`}><GuardrailsContent route={route} /></RefreshBoundary>;
}
