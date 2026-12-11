import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { button, hint } from "../../ui";
import { desktopBridge } from "../../desktop-updater";
import { desktopOwned, type UpgradeActions } from "../../use-upgrade-actions";
import { useVersion } from "../../use-version";
import { upgradeApi, type UpgradeChannel, type UpgradeVersions } from "../../upgrade-api";
import { authFailure } from "../../upgrade-model";
import { Dropdown } from "../Dropdown";
import { ExternalLink } from "../ExternalLink";
import { DesktopUpgradeControls } from "./DesktopUpgradeControls";
import { UpgradeReview } from "./UpgradeReview";
import { UpgradeDetails } from "./UpgradeDetails";

type Installation = NonNullable<ReturnType<typeof useVersion>["identity"]>["installation"];
type VersionEntry = UpgradeVersions["versions"][number];
const TONES = { ok: "text-muted", stale: "text-warn", unavailable: "text-dim" } as const;
const PREFERENCES_KEY = ["upgrade-preferences"] as const;
const CHECK_INTERVAL = 6 * 60 * 60_000;

function useUpgradePreferences() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: PREFERENCES_KEY,
    queryFn: upgradeApi.preferences,
    retry: (count, error) => !authFailure(error) && count < 1,
  });
  const save = useMutation({
    mutationFn: upgradeApi.setPreferences,
    onSuccess: (value) => client.setQueryData(PREFERENCES_KEY, value),
  });
  return { query, save };
}

function useVersions(channel: UpgradeChannel, open: boolean, automatic: boolean, version: string | undefined) {
  const client = useQueryClient();
  const key = ["upgrade-versions", channel, version] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => upgradeApi.versions(channel),
    enabled: open || automatic,
    staleTime: CHECK_INTERVAL,
    refetchInterval: automatic ? CHECK_INTERVAL : false,
    refetchOnWindowFocus: automatic,
    refetchOnReconnect: automatic,
    retry: (count, error) => !authFailure(error) && count < 1,
  });
  const refresh = useMutation({
    mutationFn: () => client.fetchQuery({
      queryKey: key, queryFn: () => upgradeApi.versions(channel, true), staleTime: 0, retry: false,
    }),
  });
  return { query, refresh };
}

function DesktopUnavailable() {
  return (
    <>
      <h3 className="font-semibold">Desktop updater unavailable</h3>
      <p>This shell has no compatible recoverable updater. Use a manual installation of an official desktop release.
        Releases without updater support need one final manual installation when an updater-enabled release becomes available.</p>
      <p>Wait for running work to finish before quitting. Never replace the bundled daemon with a standalone CLI archive.
        Debian installations must be updated through the package manager, not replaced with an AppImage.</p>
    </>
  );
}

function ManualUpgrade({ installation }: { installation: Installation }) {
  const desktop = desktopOwned(installation);
  return (
    <section aria-label="Manual upgrade" className="grid gap-2">
      <h3 className="font-semibold">{installation.manual?.title ?? "Upgrade manually"}</h3>
      {desktop && <DesktopUnavailable />}
      <p>{installation.reason}</p>
      {installation.manual && <ol>{installation.manual.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
      {installation.manual && <p className={hint}>Documentation: {installation.manual.doc}</p>}
      {!desktop && <p className={hint}>Only this daemon installation is affected. The desktop shell and a CLI on another machine are not upgraded.</p>}
    </section>
  );
}

function InstallationControls({ installation, children }: { installation: Installation | undefined; children: ReactNode }) {
  if (!installation) return <p>Reconnect to the daemon before upgrading.</p>;
  const native = desktopBridge();
  if (native && desktopOwned(installation)) return <DesktopUpgradeControls bridge={native} />;
  return (
    <>
      {children}
      {(!installation.canApply || desktopOwned(installation)) && <ManualUpgrade installation={installation} />}
    </>
  );
}

function catalogText(catalog: UpgradeVersions | undefined) {
  if (catalog === undefined) return "Not checked yet";
  if (catalog.status === "unavailable") return `Release catalog unavailable: ${catalog.reason.message}`;
  if (catalog.status === "stale") return `Release catalog is stale. ${catalog.reason?.message ?? "Check again before upgrading."}`;
  if (catalog.versions.length === 0) return "No releases published for this channel.";
  return "Choose an exact release to review before installing.";
}

function releaseOption(entry: VersionEntry) {
  const reason = entry.reason ? ` · ${entry.reason.message}` : "";
  return { value: entry.version, label: `${entry.version} · ${entry.channel} · ${entry.relation}${reason}`, disabled: !entry.available };
}

function ReleasePicker({ versions, disabled, actions }: { versions: VersionEntry[]; disabled: boolean; actions: UpgradeActions }) {
  const latest = versions.find((entry) => entry.relation === "newer" && entry.available);
  const inspect = (entry: VersionEntry) => actions.inspect(entry.version, entry.channel);
  return (
    <div className="grid gap-2">
      {latest && <button className={`${button} justify-self-start`} type="button" disabled={disabled}
        onClick={() => actions.inspect(latest.version, latest.channel, true)}>Upgrade</button>}
      <div className="grid gap-1">
        Select a release
        <Dropdown label="Select a release" className="w-full" value="" placeholder="Choose a version…"
          disabled={disabled || versions.length === 0} options={versions.map(releaseOption)} onChange={(version) => {
            const entry = versions.find((candidate) => candidate.version === version);
            if (entry?.available) inspect(entry);
          }} />
      </div>
      {latest && <ExternalLink href={latest.notesUrl}>Release notes: {latest.version}</ExternalLink>}
    </div>
  );
}

function isPageSearch(target: EventTarget | null) {
  return target instanceof Element && target.closest("[data-page-find]") !== null;
}

function useVersionPopover() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    heading.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target) && !isPageSearch(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return { open, setOpen, anchor, trigger, heading };
}

export function DaemonVersionButton({ actions }: { actions: UpgradeActions }) {
  const { display, identity } = useVersion();
  const { open, setOpen, anchor, trigger, heading } = useVersionPopover();
  const [channel, setChannel] = useState<UpgradeChannel>("stable");
  const dialog = useId();
  const preferences = useUpgradePreferences();
  const automatic = !preferences.query.isError && preferences.query.data?.automaticChecks === true;
  const versions = useVersions(channel, open, automatic, identity?.productVersion);
  const installation = identity?.installation;
  return (
    <div ref={anchor} className="relative" onBlur={(event) => {
      if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget) && !isPageSearch(event.relatedTarget)) setOpen(false);
    }} onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} type="button" data-testid="arise-version" aria-label={`Arise daemon version: ${display.text}`}
        title={display.title} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? dialog : undefined}
        className={`font-mono text-xs whitespace-nowrap ${TONES[display.tone]}`} onClick={() => setOpen(!open)}>{display.text}</button>
      {open && <div id={dialog} role="dialog" aria-labelledby={`${dialog}-title`}
        className="absolute top-full right-0 z-10 mt-3 flex max-h-[min(44rem,calc(100dvh-6rem))] w-[min(34rem,calc(100vw-1.5rem))] flex-col border border-line-2 bg-panel text-sm shadow-lg max-md:fixed max-md:inset-x-3 max-md:top-28 max-md:mt-0 max-md:max-h-[calc(100dvh-8rem)] max-md:w-auto">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 id={`${dialog}-title`} ref={heading} tabIndex={-1} className="font-display text-lg font-semibold">Arise updates</h2>
            <p className="text-xs text-muted">Daemon {display.text}</p>
          </div>
          <button type="button" aria-label="Close updates" className="px-2 py-1 text-xs text-muted hover:text-fg focus-visible:text-accent"
            onClick={() => { setOpen(false); trigger.current?.focus(); }}>Close</button>
        </div>
        <div className="grid min-h-0 gap-3 overflow-y-auto overscroll-contain px-4 py-3">
          <InstallationControls installation={installation}>
            <UpdatePreference preference={preferences} />
            <ReleaseControls {...{ channel, setChannel, versions, actions }}
              eligible={installation?.canApply === true && !desktopOwned(installation) && display.tone === "ok"} />
          </InstallationControls>
          <UpgradeDetails title="Installation details" text={`${installation?.kind ?? "Unavailable"} ${installation?.destination ?? "Unknown destination"}`}>
            <p>Installation: {installation?.kind ?? "Unavailable"}</p>
            <p>Destination: {installation?.destination ?? "Unknown destination"}</p>
          </UpgradeDetails>
        </div>
      </div>}
    </div>
  );
}

function UpdatePreference({ preference }: { preference: ReturnType<typeof useUpgradePreferences> }) {
  const { query, save } = preference;
  return (
    <div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={query.data?.automaticChecks === true}
          disabled={query.data === undefined || query.isError || save.isPending}
          onChange={(event) => save.mutate(event.target.checked)} />
        Automatically check for updates
      </label>
      <p className={hint}>Checks only. Installing a release always requires confirmation.</p>
      {(save.error || query.error) && <p role="alert">{save.error?.message ?? query.error?.message}</p>}
    </div>
  );
}

export function ScopeAlert() {
  return <p role="alert">This review belongs to a different daemon or installation. Do not submit it here.
    Reconnect to its original daemon to establish the outcome before starting another upgrade.</p>;
}

interface ReleaseControlsProps {
  channel: UpgradeChannel;
  setChannel: (channel: UpgradeChannel) => void;
  versions: ReturnType<typeof useVersions>;
  actions: UpgradeActions;
  eligible: boolean;
}

function ReleaseControls({ channel, setChannel, versions, actions, eligible }: ReleaseControlsProps) {
  const { query, refresh } = versions;
  const data = query.data;
  const busy = actions.pending || actions.recovery || actions.id !== null;
  const fresh = data?.status === "fresh" && !query.isError;
  return (
    <>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={channel === "prerelease"} disabled={busy} onChange={(event) => {
          actions.resetReview();
          refresh.reset();
          setChannel(event.target.checked ? "prerelease" : "stable");
        }} />
        Include prereleases
      </label>
      <button type="button" className={`${button} justify-self-start`} disabled={query.isFetching || refresh.isPending}
        onClick={() => refresh.mutate()}>Check for updates</button>
      <p role="status">{catalogText(data)}</p>
      {data?.checkedAt != null && <p className={hint}>Last checked: {new Date(data.checkedAt).toLocaleString()}</p>}
      {(query.error || refresh.error) && <p role="alert">{query.error?.message ?? refresh.error?.message}</p>}
      {!actions.recovery && actions.id === null && actions.error && <p role="alert">{actions.error}</p>}
      {eligible && fresh && <ReleasePicker versions={data.versions} actions={actions} disabled={busy} />}
      {actions.blocked && !actions.recovery && <ScopeAlert />}
      {eligible && !actions.recovery && actions.review && <UpgradeReview review={actions.review} pending={busy} blocked={actions.blocked} onConfirm={actions.confirm} />}
    </>
  );
}
