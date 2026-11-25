import { useCallback, useState, type ReactNode } from "react";
import { Dropdown } from "./components/Dropdown";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { AccountsPanel } from "./AccountsPanel";
import { HealthIndicator } from "./components/DoctorPanel";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { scopeLabel } from "./components/RegistryEditor";
import { enterPage, stepSidebar } from "./list-nav";
import { NAV, navTabOf } from "./nav";
import { buildHash, type Route } from "./router";
import { useScope } from "./scope";
import { updateSettings, useSettings } from "./settings-store";
import { useListMemory } from "./use-list-memory";
import { go, runCommand, useShortcuts } from "./use-shortcuts";
import { CommandPalette } from "./components/CommandPalette";
import { RestartButton } from "./components/RestartButton";
import { RuntimeBanner } from "./components/RuntimeBanner";
import { WhichKey } from "./components/WhichKey";
import type { PaletteEntry } from "./palette";
import { dangerButton, ghostButton, iconButton, label, tab, tabOff, tabOn, tabs } from "./ui";

function Mark() {
  return (
    <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28" className="shrink-0">
      <path d="M0.5 0.5 H21 L27.5 7 V27.5 H7 L0.5 21 Z" fill="none" stroke="var(--color-accent)" />
      <path d="M8 20 L14 7 L20 20 M10.6 15 H17.4" fill="none" stroke="var(--color-fg)" strokeWidth="1.6" strokeLinecap="square" />
    </svg>
  );
}

function Sidebar({ route }: { route: Route }) {
  const active = navTabOf(route.tab);
  const [inside, setInside] = useState(false);
  const known = NAV.some((g) => g.items.some((i) => i.tab === active));
  return (
    <>
      <nav
        aria-label="Main"
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const horizontal = getComputedStyle(e.currentTarget).flexDirection === "row";
          const intent = sidebarIntent(e.key, horizontal);
          if (intent === undefined) return;
          if (intent === "enter") enterPage();
          else stepSidebar(intent);
          e.preventDefault();
        }}
        onFocus={() => setInside(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setInside(false);
        }}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-3 py-5 max-md:flex-none max-md:flex-row max-md:gap-4 max-md:overflow-x-auto max-md:px-2 max-md:py-1.5 max-md:[scrollbar-width:none]"
      >
        {NAV.map((group) => (
          <div key={group.label} className="flex flex-col max-md:flex-row max-md:items-center max-md:gap-0.5">
            <div className={`${label} px-3 pb-2 text-3xs text-dim max-md:hidden`}>{group.label}</div>
            {group.items.map((item) => {
              const on = item.tab === active;
              const first = !known && group === NAV[0] && item === group.items[0];
              return (
                <a
                  key={item.tab}
                  tabIndex={on || first ? 0 : -1}
                  href={buildHash(item.tab)}
                  aria-current={on ? "page" : undefined}
                  className={`flex items-center gap-2.5 border-l-2 px-3 py-1.5 text-md whitespace-nowrap no-underline transition-colors duration-150 hover:no-underline max-md:border-b-2 max-md:border-l-0 max-md:px-2.5 ${on ? "border-accent bg-accent/8 font-medium text-accent" : "border-transparent text-muted hover:bg-panel hover:text-fg focus-visible:bg-accent/15"}`}
                >
                  {item.label}
                </a>
              );
            })}
          </div>
        ))}
      </nav>
      {inside && (
        <p className="m-0 shrink-0 border-t border-line px-4 py-2 text-xs text-muted max-md:hidden">
          j/k open page · Enter or l into page · Ctrl+B back
        </p>
      )}
    </>
  );
}

export function sidebarIntent(key: string, horizontal: boolean): 1 | -1 | "first" | "last" | "enter" | undefined {
  const next = horizontal ? "ArrowRight" : "ArrowDown";
  const prev = horizontal ? "ArrowLeft" : "ArrowUp";
  if (key === next) return 1;
  if (key === prev) return -1;
  if (key === "Home") return "first";
  if (key === "End") return "last";
  return key === "Enter" || (!horizontal && key === "ArrowRight") ? "enter" : undefined;
}

function ScopeBar() {
  const { scope, setRepo, setScope } = useScope();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const name = repos.data?.find((r) => r.id === scope.repo || r.name === scope.repo)?.name ?? scope.repo;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Dropdown
        className="max-w-60"
        label="Project"
        value={scope.repo ?? ""}
        options={[{ value: "", label: "All projects" }, ...(repos.data ?? []).map((r) => ({ value: r.id, label: r.name }))]}
        onChange={(v) => setRepo(v === "" ? null : v)}
      />
      {scope.repo !== null && (
        <fieldset className={`m-0 p-0 ${tabs}`}>
          <legend className="sr-only">Write scope</legend>
          {(["project", "user"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={scope.scope === s}
              onClick={() => setScope(s)}
              className={`${tab} ${scope.scope === s ? tabOn : tabOff}`}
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bg-2 px-6 py-2 text-sm max-md:px-3.5">
      <b className="font-medium text-fg">{repo?.name ?? scope.repo}</b>
      <span className="min-w-0 text-muted">
        Writes to <code className="break-all text-fg">{where}</code>
      </span>
    </div>
  );
}

function SidebarToggle({ collapsed }: { collapsed: boolean }) {
  return (
    <button
      type="button"
      className={iconButton}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      onClick={() => updateSettings({ sidebarCollapsed: !collapsed })}
    >
      <svg aria-hidden="true" width="14" height="12" viewBox="0 0 14 12">
        <path d="M0 1 H14 M0 6 H14 M0 11 H14" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </button>
  );
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const qc = useQueryClient();
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { sidebarCollapsed } = useSettings();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((open) => !open), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const openModels = useCallback(() => setAccountsOpen(true), []);
  const hint = useShortcuts({ onHelp: toggleHelp, onCloseHelp: closeHelp, onPalette: openPalette, onModels: openModels });
  useListMemory(route);
  const pick = (entry: PaletteEntry) => {
    if (entry.target.kind === "tab") {
      go(entry.target.tab, entry.target.id);
      return;
    }
    runCommand(entry.target.command, { onHelp: toggleHelp, onModels: openModels });
  };
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 5000 });
  const toggle = useMutation({
    mutationFn: () => (health.data?.stop ? api.resume() : api.stopAll()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["health"] }),
  });
  const stopped = health.data?.stop === true;
  return (
    <div
      className={`grid min-h-dvh max-md:grid-cols-1 max-md:grid-rows-[auto_1fr] ${sidebarCollapsed ? "grid-cols-1" : "grid-cols-[13.75rem_minmax(0,1fr)]"}`}
    >
      <button
        type="button"
        onClick={() => document.getElementById("main")?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:border focus:border-accent focus:bg-panel focus:px-3 focus:py-2 focus:text-fg"
      >
        Skip to content
      </button>
      <aside
        className={`sticky top-0 z-5 flex h-dvh flex-col border-r border-line bg-bg-2 max-md:static max-md:h-auto max-md:border-r-0 max-md:border-b ${sidebarCollapsed ? "hidden" : ""}`}
      >
        <div className="flex h-15 shrink-0 items-center justify-between border-b border-line pr-3 max-md:h-13 max-md:border-b-0">
          <a
            href={buildHash("quests")}
            className="flex h-full items-center gap-3 px-5 text-fg no-underline hover:no-underline max-md:px-3.5"
          >
            <Mark />
            <span className="font-display text-xl leading-none font-bold tracking-[0.24em] uppercase">Arise</span>
          </a>
          <SidebarToggle collapsed={false} />
        </div>
        <Sidebar route={route} />
      </aside>
      <div className="min-w-0">
        <RuntimeBanner />
        <header className="sticky top-0 z-5 flex min-h-15 flex-wrap items-center gap-3 border-b border-line bg-bg px-6 py-2.5 max-md:static max-md:gap-2 max-md:px-3.5">
          {sidebarCollapsed && <SidebarToggle collapsed />}
          <ScopeBar />
          <span className="ml-auto flex items-center gap-2 max-md:gap-1.5">
            <HealthIndicator stopped={stopped} known={health.data !== undefined} />
            <button
              type="button"
              className={`${ghostButton} max-sm:px-2`}
              aria-label="Open command palette"
              aria-keyshortcuts="Control+K Meta+K"
              onClick={openPalette}
            >
              Search
            </button>
            <button type="button" className={`${ghostButton} max-sm:px-2`} onClick={() => setAccountsOpen(true)}>
              Models
            </button>
            <button type="button" className={`${stopped ? dangerButton : ghostButton} max-sm:px-2`} onClick={() => toggle.mutate()}>
              {stopped ? "Resume" : "Stop all"}
            </button>
            <RestartButton />
          </span>
        </header>
        <ScopeBanner />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[90rem] px-6 py-7 max-md:px-3.5 max-md:py-5 focus:outline-none">
          {children}
        </main>
      </div>
      {hint !== null && <WhichKey hint={hint} />}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onPick={pick} />}
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
      {accountsOpen && <AccountsPanel onClose={() => setAccountsOpen(false)} />}
    </div>
  );
}
