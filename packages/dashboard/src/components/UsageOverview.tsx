import type { ProviderProfile } from "../api";
import { Icon, type IconName } from "./Icon";

function Total({ count, label, icon, tone }: { count: number; label: string; icon: IconName; tone: string }) {
  return <div className={`grid min-w-0 gap-2 p-3 ${tone}`}>
    <dt className="flex min-w-0 flex-wrap items-center gap-1.5 text-2xs"><Icon name={icon} />{label}</dt>
    <dd className="font-mono text-2xl leading-none font-semibold tabular-nums">{count}</dd>
  </div>;
}

function Status({ count, label, icon, tone, hint }: { count: number; label: string; icon: IconName; tone: string; hint: string }) {
  return <span title={hint} data-count={count}
    className={`inline-flex min-w-0 items-center gap-1.5 px-2 py-1.5 text-2xs ${count > 0 ? tone : "bg-panel text-dim"}`}>
    <Icon name={icon} /><b className="font-mono tabular-nums">{count}</b><span>{label}</span>
  </span>;
}

export function UsageOverview({ providers, profiles }: { providers: number; profiles: ProviderProfile[] }) {
  return <section aria-label="Usage overview" className="grid min-w-0 gap-2">
    <dl className="grid grid-cols-3 gap-2">
      <Total count={providers} label="Providers" icon="blocks" tone="bg-accent/10 text-accent" />
      <Total count={profiles.length} label="Profiles" icon="users" tone="bg-accent/10 text-accent" />
      <Total count={profiles.filter((profile) => profile.active).length} label="Active" icon="power" tone="bg-ok/10 text-ok" />
    </dl>
    <div className="flex flex-wrap gap-1.5">
      <Status count={profiles.filter((profile) => profile.usage.status === "exhausted").length}
        label="Exhausted" icon="pause" tone="bg-bad/10 text-bad" hint="Profiles with a reported exhausted quota." />
      <Status count={profiles.filter((profile) => profile.usage.status === "unavailable").length}
        label="Quota unknown" icon="help" tone="bg-warn/10 text-warn" hint="The provider has not reported quota. This does not mean the quota is exhausted." />
      <Status count={profiles.filter((profile) => profile.needsAuth).length}
        label="Need sign-in" icon="key" tone="bg-bad/10 text-bad" hint="Profiles that require authentication." />
    </div>
  </section>;
}
