import { chip, field, ghostButton, laneText, num, pill, primaryButton, sysWindow, stepTone } from "../../ui";
import { Section } from "./controls";
import { ExternalLink } from "../ExternalLink";
import { ActionLabel } from "../Icon";

export function PreviewPanel() {
  return (
    <Section title="Preview">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-4 py-4">
        <div className={`${sysWindow} flex flex-col gap-2 p-4`}>
          <h3 className="font-display text-xl font-semibold">Refactor the payment retry queue</h3>
          <p className="text-md text-muted">Agents are splitting the work across three steps. Last update two minutes ago.</p>
          <div className="flex gap-1" aria-hidden="true">
            <span className={`h-1 flex-1 ${stepTone.done}`} />
            <span className={`h-1 flex-1 ${stepTone.current}`} />
            <span className={`h-1 flex-1 ${stepTone.todo}`} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={pill("working")}>working</span>
            <span className={chip}>PR #128</span>
          </div>
          <div className="font-mono text-2xs text-dim">feat/retry-queue</div>
        </div>
        <div className="flex flex-col items-start gap-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButton}>
              <ActionLabel icon="check" label="Primary" showLabel />
            </button>
            <button type="button" className={ghostButton}>
              <ActionLabel icon="settings" label="Ghost" />
            </button>
          </div>
          <input className={`${field} w-full`} placeholder="Text field" aria-label="Preview field" />
          <p className="text-md">
            Body text with <ExternalLink dashboard href="#/settings">a sample link</ExternalLink>, <code>inline code</code> and <span className={num}>1,234.56</span>.
          </p>
          <p className="flex gap-3 text-md">
            <span className={laneText.needs_you}>Needs you</span>
            <span className={laneText.waiting}>Waiting</span>
            <span className={laneText.cleared}>Cleared</span>
          </p>
        </div>
      </div>
    </Section>
  );
}
