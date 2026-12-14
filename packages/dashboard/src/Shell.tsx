import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Dropdown } from "./components/Dropdown";
import { ExternalLink } from "./components/ExternalLink";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { AccountsPanel } from "./AccountsPanel";
import { HealthIndicator } from "./components/DoctorPanel";
import { KeymapHelp } from "./components/KeymapHelp";
import { scopeLabel } from "./components/RegistryEditor";
import { enterPage, stepSidebar } from "./list-nav";
import { NAV, navTabOf } from "./nav";
import { repositoryOptions } from "./repository-options";
import { buildHash, navigate, parseHash, type Route } from "./router";
import { useScope } from "./scope";
import { updateSettings, useSettings } from "./settings-store";
import { useListMemory } from "./use-list-memory";
import { go, runCommand, useKeymap } from "./use-keymap";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { RestartButton } from "./components/RestartButton";
import { RuntimeBanner } from "./components/RuntimeBanner";
import { DaemonVersionButton } from "./components/upgrade/DaemonVersionButton";
import { UpgradeBanner } from "./components/upgrade/UpgradeBanner";
import { useUpgradeActions } from "./use-upgrade-actions";
import { WhichKey } from "./components/WhichKey";
import { UsageStatus } from "./components/UsageStatus";
import { QuestAlerts } from "./components/QuestAlerts";
import { JanitorStatus } from "./components/settings/JanitorSection";
import { Icon } from "./components/Icon";
import { Presence } from "./components/Presence";
import { IconButton } from "./components/IconButton";
import { IconTooltip } from "./components/IconTooltip";
import { PageFindScope } from "./components/PageFind";
import { SidebarResizeHandle } from "./components/SidebarResizeHandle";
import type { PaletteEntry } from "./palette";
import { QuestComposerRequest } from "./quest-composer-request";
import { label, tab, tabOff, tabOn, tabs } from "./ui";

function Mark() {
  return (
    <img src="/mark.svg" width="28" height="28" alt="" className="shrink-0" />
  );
}

function ModelsButton({ onOpen }: { onOpen: () => void }) {
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers, staleTime: 30_000 });
  return (
    <IconButton icon="users" busy={providers.isPending} label="Models" shortcutAction="models" onClick={onOpen} />
  );
}

function Sidebar({ route }: { route: Route }) {
  const active = navTabOf(route.tab);
  const nav = useRef<HTMLElement>(null);
  const [inside, setInside] = useState(false);
  const known = NAV.some((g) => g.items.some((i) => i.tab === active));
  useLayoutEffect(() => {
    if (nav.current) revealActiveNavLink(nav.current);
  }, [active]);
  return (
    <>
      <nav
        ref={nav}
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
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-3 py-5 max-md:flex-none max-md:flex-row max-md:gap-4 max-md:overflow-x-auto max-md:px-2 max-md:py-1.5"
      >
        {NAV.map((group) => (
          <div key={group.label} className="flex flex-col max-md:flex-row max-md:items-center max-md:gap-0.5">
            <div className={`${label} px-3 pb-2 text-3xs text-dim max-md:hidden`}>{group.label}</div>
            {group.items.map((item) => {
              const on = item.tab === active;
              const first = !known && group === NAV[0] && item === group.items[0];
              return (
                <ExternalLink
                  dashboard
                  key={item.tab}
                  tabIndex={on || first ? 0 : -1}
                  href={buildHash(item.tab)}
                  aria-current={on ? "page" : undefined}
                  className={`flex items-center gap-2.5 border-l-2 px-3 py-1.5 text-md whitespace-nowrap no-underline transition-colors duration-150 hover:no-underline max-md:border-b-2 max-md:border-l-0 max-md:px-2.5 ${on ? "border-accent bg-accent/8 font-medium text-accent" : "border-transparent text-muted hover:bg-panel hover:text-fg focus-visible:bg-accent/15"}`}
                >
                  <Icon name={item.icon} />{item.label}
                </ExternalLink>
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

export function revealActiveNavLink(nav: HTMLElement): void {
  if (nav.ownerDocument.defaultView?.getComputedStyle(nav).flexDirection !== "row") return;
  const link = nav.querySelector('a[aria-current="page"]');
  if (!link) return;
  const strip = nav.getBoundingClientRect();
  const { left, right } = link.getBoundingClientRect();
  if (left < strip.left) nav.scrollLeft += Math.floor(left - strip.left);
  else if (right > strip.right) nav.scrollLeft += Math.ceil(right - strip.right);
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

function ScopeBar({ noProjectLabel }: { noProjectLabel: string }) {
  const { scope, setRepo, setScope } = useScope();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const repoOptions = useMemo(() => repositoryOptions(noProjectLabel, repos.data), [noProjectLabel, repos.data]);
  const name = repos.data?.find((r) => r.id === scope.repo || r.name === scope.repo)?.name ?? scope.repo;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Dropdown
        className="max-w-60"
        label="Project"
        value={scope.repo ?? ""}
        options={repoOptions}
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
    <IconButton
      icon={collapsed ? "expand" : "collapse"}
      label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      shortcutAction="toggleSidebar"
      aria-expanded={!collapsed}
      className="shrink-0"
      onClick={() => updateSettings({ sidebarCollapsed: !collapsed })}
    />
  );
}

function GlobalStopButton({ stopped }: { stopped: boolean }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const changeStop = useMutation({
    mutationFn: (action: "stop" | "resume") => (action === "stop" ? api.stopAll() : api.resume()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["health"] }),
  });
  return (
    <>
      <IconButton
        icon={stopped ? "play" : "stop"}
        label={stopped ? "Resume" : "Stop all"}
        disabled={changeStop.isPending}
        tone={stopped ? "danger" : "neutral"}
        onClick={() => {
          if (stopped) changeStop.mutate("resume");
          else setAsking(true);
        }}
      />
      <Presence show={asking}>
        <ConfirmDialog
          title="Stop all projects?"
          confirmLabel="Stop all"
          confirmIcon="stop"
          danger
          disabled={changeStop.isPending}
          onConfirm={() => {
            setAsking(false);
            changeStop.mutate("stop");
          }}
          onCancel={() => setAsking(false)}
        >
          <p className="text-sm text-muted">
            Global STOP affects work across every project on this daemon, regardless of the selected project.
          </p>
          <p className="text-sm text-muted">Resume clears global STOP.</p>
        </ConfirmDialog>
      </Presence>
    </>
  );
}

function useSidebarHeading(collapsed: boolean) {
  const heading = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = heading.current;
    const source = toolbar.current;
    if (collapsed || target === null || source === null) return;
    const sync = () => target.style.setProperty("--toolbar-height", `${source.getBoundingClientRect().height}px`);
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(source, { box: "border-box" });
    return () => observer.disconnect();
  }, [collapsed]);
  return { heading, toolbar };
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const questDetail = route.tab === "quests" && route.id !== null;
  const upgrade = useUpgradeActions();
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { sidebarCollapsed, sidebarWidth } = useSettings();
  const shell = useRef<HTMLDivElement>(null);
  const { heading, toolbar } = useSidebarHeading(sidebarCollapsed);
  const [palette, setPalette] = useState<{ returnFocus: HTMLElement | null } | null>(null);
  const [composerRequested, setComposerRequested] = useState(false);
  const clearComposerRequest = useCallback(() => setComposerRequested(false), []);
  const openComposer = useCallback(() => {
    setComposerRequested(true);
    const current = parseHash(window.location.hash);
    if (current.tab !== "quests" || current.id !== null) navigate("quests");
  }, []);
  const toggleHelp = useCallback(() => setHelpOpen((open) => !open), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const openPalette = useCallback(() => {
    const focused = document.activeElement;
    setPalette({ returnFocus: focused instanceof HTMLElement ? focused : null });
  }, []);
  const openModels = useCallback(() => setAccountsOpen(true), []);
  const hint = useKeymap({ onHelp: toggleHelp, onCloseHelp: closeHelp, onPalette: openPalette, onModels: openModels, onNewQuest: openComposer });
  useListMemory(route, composerRequested);
  const pick = (entry: PaletteEntry) => {
    if (entry.target.kind === "tab") {
      go(entry.target.tab, entry.target.id);
      return;
    }
    runCommand(entry.target.command, { onHelp: toggleHelp, onModels: openModels, onNewQuest: openComposer });
  };
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 5000 });
  const stopped = health.data?.stop === true;
  return (
    <PageFindScope pageKey={`${route.tab}/${route.id ?? ""}/${route.view ?? ""}`}>
    <div
      ref={shell}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      className={`grid grid-cols-1 ${questDetail ? "h-dvh overflow-hidden max-md:grid-rows-[auto_minmax(0,1fr)]" : "min-h-dvh max-md:grid-rows-[auto_1fr]"} ${sidebarCollapsed ? "" : "md:grid-cols-[var(--sidebar-preview-width,var(--sidebar-width))_minmax(0,1fr)]"}`}
    >
      <button
        type="button"
        onClick={() => document.getElementById("main")?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:border focus:border-accent focus:bg-panel focus:px-3 focus:py-2 focus:text-fg"
      >
        Skip to content
      </button>
      <aside
        id="dashboard-sidebar"
        className={`sticky top-0 z-5 flex h-dvh flex-col border-r border-line bg-bg-2 max-md:static max-md:h-auto max-md:border-r-0 max-md:border-b ${sidebarCollapsed ? "hidden" : ""}`}
      >
        <div ref={heading} className="flex h-[var(--toolbar-height,calc(var(--spacing)*15))] shrink-0 items-center justify-between border-b border-line pr-3 max-md:h-13 max-md:border-b-0">
          <ExternalLink
            dashboard
            href={buildHash("quests")}
            className="flex h-full min-w-0 items-center gap-3 px-5 text-fg no-underline hover:no-underline max-md:px-3.5"
          >
            <Mark />
            <span className="truncate font-display text-xl leading-none font-bold tracking-[0.24em] uppercase">Arise</span>
          </ExternalLink>
          <SidebarToggle collapsed={false} />
        </div>
        <Sidebar route={route} />
        {!sidebarCollapsed && <SidebarResizeHandle shell={shell} width={sidebarWidth} />}
      </aside>
      <div className={`@container/page min-w-0 ${questDetail ? "flex min-h-0 flex-col" : ""}`}>
        <div ref={toolbar} className="sticky top-0 z-5 shrink-0 bg-bg max-md:static">
        <RuntimeBanner />
        <UpgradeBanner actions={upgrade} />
        <header data-page-header="" className="flex min-h-15 flex-wrap items-center gap-3 border-b border-line bg-bg px-6 py-2.5 max-md:gap-2 max-md:px-3.5">
          {sidebarCollapsed && <SidebarToggle collapsed />}
          <ScopeBar noProjectLabel={route.tab === "pipelines" ? "Shared pipelines" : "All projects"} />
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 max-md:gap-1.5">
            <DaemonVersionButton actions={upgrade} />
            <HealthIndicator stopped={stopped} known={health.data !== undefined} />
            <IconButton
              icon="search"
              label="Open command palette"
              shortcutAction="palette"
              onClick={(event) => setPalette({ returnFocus: event.currentTarget })}
            />
            <QuestAlerts />
            <JanitorStatus />
            <ModelsButton onOpen={openModels} />
            <UsageStatus onOpen={openModels} />
            <GlobalStopButton stopped={stopped} />
            <RestartButton />
          </div>
        </header>
        </div>
        <ScopeBanner />
        <main id="main" data-nav-page={route.tab} tabIndex={-1} className={`min-w-0 w-full focus:outline-none ${questDetail ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "mx-auto max-w-[90rem] px-6 py-7 max-md:px-3.5 max-md:py-5"}`}>
          <QuestComposerRequest.Provider value={composerRequested ? clearComposerRequest : null}>
            <div key={route.tab} className={`motion-fade ${questDetail ? "flex min-h-0 flex-1 flex-col" : ""}`}>{children}</div>
          </QuestComposerRequest.Provider>
        </main>
      </div>
      {hint !== null && <WhichKey hint={hint} />}
      <Presence show={palette !== null}>
        <CommandPalette returnFocus={palette?.returnFocus ?? null} onClose={() => setPalette(null)} onPick={pick} />
      </Presence>
      <Presence show={helpOpen}><KeymapHelp onClose={() => setHelpOpen(false)} /></Presence>
      <Presence show={accountsOpen}><AccountsPanel onClose={() => setAccountsOpen(false)} /></Presence>
      <IconTooltip />
    </div>
    </PageFindScope>
  );
}
