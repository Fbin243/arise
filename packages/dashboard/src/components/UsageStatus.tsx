import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type ProviderProfile } from "../api";
import { groupProfiles } from "../provider-groups";
import { updateSettings, useSettings } from "../settings-store";
import { ActionButton } from "./ActionButton";
import { EmptyState, ErrorState, LoadingIndicator } from "./EmptyState";
import { ProfileUsage } from "./ProfileUsage";
import { ProviderUsageLink } from "./ProviderUsageLink";
import { IconButton } from "./IconButton";
import { RefreshUsage } from "./RefreshUsage";
import { ProviderSection } from "./ProviderSection";
import { UsageOverview } from "./UsageOverview";
import { useDismissLayer } from "../use-dismiss-layer";
import { usePresence } from "../motion";
import { Reveal } from "./Reveal";

function usePopupTop(trigger: RefObject<HTMLButtonElement | null>, visible: boolean) {
  const [top, setTop] = useState(68);
  useEffect(() => {
    if (!visible) return;
    const header = trigger.current?.closest("header");
    const place = () => setTop(Math.max(8, header?.getBoundingClientRect().bottom ?? 60) + 8);
    place();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    if (header) observer?.observe(header);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [trigger, visible]);
  return top;
}

function UsageProfiles({ profiles }: { profiles: ProviderProfile[] }) {
  const groups = groupProfiles(profiles);
  return <>
    <UsageOverview providers={groups.length} profiles={profiles} />
    {groups.map((group) => <ProviderSection key={group.id} id={group.id} name={group.name} count={group.profiles.length}>
      {group.profiles.map((profile) => <article key={profile.id} data-nav-item={profile.id} aria-label={`${profile.provider} · ${profile.label}`}
        className="grid min-w-0 gap-3 border border-accent/20 bg-panel p-3">
        <div className="min-w-0"><b className="block wrap-anywhere text-md">{profile.label}</b>
          <span className="text-2xs text-muted wrap-anywhere">{profile.provider} · {profile.method} · {profile.active ? "Active" : "Standby"}</span></div>
        {profile.needsAuth && <p className="text-xs text-bad">Sign-in required</p>}
        <ProfileUsage usage={profile.usage} />
        <ProviderUsageLink provider={profile.provider} method={profile.method} />
      </article>)}
    </ProviderSection>)}
  </>;
}

export function UsageStatus({ onOpen }: { onOpen: () => void }) {
  const { usageStatusVisible } = useSettings();
  const presence = usePresence(usageStatusVisible);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLElement>(null);
  useDismissLayer(usageStatusVisible, popup, () => updateSettings({ usageStatusVisible: false }), { trigger, preserveNavigation: true });
  const top = usePopupTop(trigger, usageStatusVisible);
  const profiles = useQuery({ queryKey: ["provider-profiles"], queryFn: api.profiles, enabled: usageStatusVisible,
    refetchInterval: usageStatusVisible ? 60_000 : false });
  const hide = () => { updateSettings({ usageStatusVisible: false }); trigger.current?.focus(); };
  return <>
    <IconButton ref={trigger} icon="gauge" label={usageStatusVisible ? "Hide usage" : "Show usage"}
      aria-expanded={usageStatusVisible} aria-controls={usageStatusVisible ? id : undefined}
      tone={usageStatusVisible ? "primary" : "neutral"}
      onClick={() => updateSettings({ usageStatusVisible: !usageStatusVisible })} />
    {presence.mounted && createPortal(
      <aside ref={popup} id={id} data-nav-scope data-state={presence.state} inert={!usageStatusVisible} aria-label="Provider usage status" style={{ top, maxHeight: `calc(100dvh - ${top + 16}px)` }}
        className="motion-drop fixed right-4 z-50 grid w-[min(25rem,calc(100vw-2rem))] gap-3 overflow-y-auto overscroll-contain border border-accent/40 bg-bg-2 p-4 shadow-2xl">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 font-display text-lg font-semibold text-accent">Profile usage</h2>
          <RefreshUsage />
          <ActionButton icon="settings" label="Manage profiles in Models" onClick={onOpen} />
          <ActionButton icon="hide" label="Hide usage" onClick={hide} />
        </div>
        <Reveal loading={profiles.isPending} fallback={<LoadingIndicator label="Loading usage…" />}>
        {profiles.error && <ErrorState message={profiles.error.message} onRetry={() => void profiles.refetch()} />}
        {profiles.data?.length === 0 && <EmptyState title="No saved profiles" hint="Add a profile in Models to see usage here." />}
        {profiles.data && profiles.data.length > 0 && <UsageProfiles profiles={profiles.data} />}
        </Reveal>
        <p className="text-2xs text-dim">Reported by the provider · refreshes every minute. Missing limits and reset times stay unknown.</p>
      </aside>, document.body)}
  </>;
}
