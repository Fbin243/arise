import { ActionLabel, Icon } from "../components/Icon";
import { MessageDetails } from "../components/MessageDetails";
import { ExternalLink } from "../components/ExternalLink";
import { button, primaryButton } from "../ui";

export type ErrorKind = "render" | "connection" | "not-found";

const errors = {
  render: { code: "Application error", title: "Something went wrong", description: "Arise could not display this page. Try again, or return to your quests to continue." },
  connection: { code: "Connection unavailable", title: "Arise is out of reach", description: "The dashboard could not reach the daemon. Check that Arise is running, then try the connection again." },
  "not-found": { code: "404 · Page not found", title: "This page does not exist", description: "The link may be outdated or the page may have moved. Return to your quests and choose a page from the navigation." },
} satisfies Record<ErrorKind, { code: string; title: string; description: string }>;

export function ErrorPage({ kind = "render", message, onRetry, onHome, busy = false }: {
  kind?: ErrorKind;
  message?: string;
  onRetry?: () => void;
  onHome?: () => void;
  busy?: boolean;
}) {
  const error = errors[kind];
  return (
    <section role="alert" aria-label="Arise error" className="mx-auto grid w-full min-w-0 max-w-3xl py-6 sm:py-12">
      <div className="sys-alert frame">
        <span className="sys-scan" aria-hidden="true" />
        <div className="grid min-w-0 gap-7 p-5 sm:p-8">
          <div className="flex items-center gap-3">
            <img src="/mark.svg" width="36" height="36" alt="" />
            <span className="font-display text-lg font-semibold tracking-[0.2em] uppercase">Arise</span>
            <span className="sys-tag ml-auto">[Warning]</span>
            <span className="text-bad"><Icon name="disconnect" /></span>
          </div>
          <div className="grid min-w-0 gap-3">
            <p className="font-mono text-xs tracking-wide text-accent uppercase">{error.code}</p>
            <h1 className="sys-glitch w-fit max-w-full font-display text-3xl leading-tight font-semibold wrap-anywhere">{error.title}</h1>
            <p className="sys-reveal max-w-[60ch] border-l-2 border-bad/60 pl-3 text-base leading-relaxed text-muted">{error.description}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-3 max-sm:*:w-full">
            {onRetry && <button type="button" className={primaryButton} disabled={busy} onClick={onRetry}>
              <ActionLabel icon="refresh" label={busy ? "Trying again…" : "Try again"} showLabel />
            </button>}
            <ExternalLink dashboard href="#/quests" onClick={onHome} className={`${onRetry ? button : primaryButton} inline-flex items-center justify-center no-underline hover:no-underline`}>
              <ActionLabel icon="back" label="Back to quests" showLabel />
            </ExternalLink>
            {kind !== "not-found" && <button type="button" className={button} onClick={() => window.location.reload()}>
              <ActionLabel icon="reset" label="Reload dashboard" showLabel />
            </button>}
          </div>
          {message && <details className="min-w-0 border border-line bg-bg/60 p-4 text-muted">
            <summary className="cursor-pointer text-md text-fg">Technical details</summary>
            <div className="mt-3 min-w-0 font-mono text-xs"><MessageDetails message={message} /></div>
          </details>}
        </div>
      </div>
    </section>
  );
}
