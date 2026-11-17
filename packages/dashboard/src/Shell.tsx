import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { AccountsPanel } from "./AccountsPanel";
import { scopeLabel } from "./components/RegistryEditor";
import { NAV, navTabOf } from "./nav";
import { buildHash, type Route } from "./router";
import { useScope } from "./scope";
import { dangerButton, field, ghostButton } from "./ui";

const backdrop = "fixed inset-0 z-9 cursor-default bg-[rgba(4,5,8,0.55)] backdrop-blur-[2px]";

function Sidebar({ route }: { route: Route }) {
  const active = navTabOf(route.tab);
  return (
    <nav
      aria-label="Main"
      className="flex flex-col gap-5 overflow-y-auto px-3 py-4 max-md:flex-row max-md:gap-4 max-md:overflow-x-auto max-md:py-2"
    >
      {NAV.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5 max-md:flex-row max-md:items-center max-md:gap-1">
          <div className="px-2.5 pb-1 text-3xs font-semibold tracking-[0.1em] text-dim uppercase max-md:hidden">{group.label}</div>
          {group.items.map((item) => (
            <a
              key={item.tab}
              href={buildHash(item.tab)}
              aria-current={item.tab === active ? "page" : undefined}
              className={`rounded-lg border-l-2 px-2.5 py-1.5 text-md whitespace-nowrap no-underline hover:no-underline ${item.tab === active ? "border-accent bg-panel-2 font-semibold text-fg" : "border-transparent text-muted hover:bg-panel hover:text-fg"}`}
            >
              {item.label}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

function ScopeBar() {
  const { scope, setRepo, setScope } = useScope();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const name = repos.data?.find((r) => r.id === scope.repo || r.name === scope.repo)?.name ?? scope.repo;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className={field}
        value={scope.repo ?? ""}
        onChange={(e) => setRepo(e.target.value === "" ? null : e.target.value)}
        aria-label="Project"
      >
        <option value="">All projects</option>
        {(repos.data ?? []).map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      {scope.repo !== null && (
        <fieldset className="m-0 inline-flex min-w-0 gap-1 rounded-lg border border-line bg-panel p-1">
          <legend className="sr-only">Write scope</legend>
          {(["project", "user"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={scope.scope === s}
              onClick={() => setScope(s)}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-sm capitalize ${scope.scope === s ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
            >
              {s}
            </button>
          ))}
        </fieldset>
      )}
      <span className="sr-only">{scopeLabel(scope, name)}</span>
    </div>
  );
}

function ScopeBanner() {
  const { scope } = useScope();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  if (scope.repo === null) return null;
  const repo = repos.data?.find((r) => r.id === scope.repo || r.name === scope.repo);
  const where = scope.scope === "project" ? `${repo?.path ?? scope.repo}/.arise` : "~/.arise";
  return (
    <div className="flex flex-wrap items-center gap-x-3 border-b border-accent/25 bg-accent/8 px-6 py-2 text-sm max-md:px-3.5">
      <b className="text-pill-agent">{repo?.name ?? scope.repo}</b>
      <span className="text-muted">
        Reading with the project layer. Registry and config writes go to <code className="font-mono text-fg">{where}</code>.
      </span>
    </div>
  );
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const qc = useQueryClient();
  const [accountsOpen, setAccountsOpen] = useState(false);
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 5000 });
  const toggle = useMutation({
    mutationFn: () => (health.data?.stop ? api.resume() : api.stopAll()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["health"] }),
  });
  return (
    <div className="grid min-h-dvh grid-cols-[224px_minmax(0,1fr)] max-md:grid-cols-1">
      <aside className="sticky top-0 z-5 h-dvh border-r border-line bg-bg-2/80 backdrop-blur-[10px] max-md:static max-md:h-auto max-md:border-r-0 max-md:border-b">
        <div className="flex items-center gap-2.5 border-b border-line px-5 py-4 max-md:border-b-0 max-md:py-3">
          <span className="grid size-7.5 place-items-center rounded-[9px] bg-linear-135 from-accent to-accent-2 font-extrabold shadow-logo">
            A
          </span>
          <span className="text-xl font-bold tracking-[0.12em] uppercase">Arise</span>
        </div>
        <Sidebar route={route} />
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-5 flex flex-wrap items-center gap-3 border-b border-line bg-bg/80 px-6 py-3 backdrop-blur-[10px] max-md:static max-md:px-3.5">
          <ScopeBar />
          <span className="ml-auto flex gap-2">
            <button type="button" className={ghostButton} onClick={() => setAccountsOpen(true)}>
              Models
            </button>
            <button type="button" className={health.data?.stop ? dangerButton : ghostButton} onClick={() => toggle.mutate()}>
              {health.data?.stop ? "Resume" : "Stop all"}
            </button>
          </span>
        </header>
        <ScopeBanner />
        <main className="mx-auto w-full max-w-350 px-6 py-6 max-md:px-3.5">{children}</main>
      </div>
      {accountsOpen && (
        <>
          <button type="button" aria-label="Close models" className={backdrop} onClick={() => setAccountsOpen(false)} />
          <AccountsPanel onClose={() => setAccountsOpen(false)} />
        </>
      )}
    </div>
  );
}
