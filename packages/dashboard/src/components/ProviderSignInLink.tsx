import { useState } from "react";
import { ActionLabel } from "./Icon";
import { button, field } from "../ui";
import { ExternalLink } from "./ExternalLink";

export function ProviderSignInLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManual(false);
    } catch {
      setManual(true);
    }
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <ExternalLink className={`${button} text-center`} href={url}><ActionLabel icon="external" label="Open sign-in page" showLabel /></ExternalLink>
        <button type="button" className={button} onClick={() => void copy()}><ActionLabel icon={copied ? "check" : "clipboard"} label={copied ? "Link copied" : "Copy sign-in link"} /></button>
      </div>
      <p className="text-xs text-muted">Sign-in opens in your default browser. If it does not open, copy the link into your browser.</p>
      {manual && <label className="grid gap-1 text-xs text-muted">Copy this sign-in link manually
        <input aria-label="Sign-in link" className={field} readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      </label>}
    </div>
  );
}
