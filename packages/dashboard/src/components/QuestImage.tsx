import { useState } from "react";
import { ExternalLink, linkStyle } from "./ExternalLink";

const githubBlob = /^https:\/\/github\.com\/[a-z0-9-]+\/[a-z0-9_.-]+\/blob\/(?:[a-f0-9]{7,40}|arise-evidence)\/[^?#]+\?raw=true$/i;
const credentialParam = /^(?:.*(?:token|secret|password|signature|authorization|credential)|auth|api[-_]?key|key|sig|x-amz-.*|x-goog-.*)$/i;

function safeSource(source: string): URL | undefined {
  if (!source || /[\\\p{Cc}]/u.test(source)) return;
  try {
    const url = new URL(source, window.location.href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (url.username || url.password) return;
    const fragment = new URLSearchParams(url.hash.slice(1));
    if ([...url.searchParams.keys(), ...fragment.keys()].some((key) => credentialParam.test(key))) return;
    return url;
  } catch {
    return undefined;
  }
}

export function QuestImage({ source, alt, questId }: { source: string; alt: string; questId: string }) {
  const original = safeSource(source);
  const [status, setStatus] = useState<"original" | "resolve" | "failed">("original");
  if (!original || status === "failed") {
    return (
      <span role="status" className="my-2 block text-muted">
        Image unavailable{alt ? `: ${alt}` : "."}
        {original && (
          <> · <ExternalLink href={original.href} className={linkStyle} aria-label={alt ? `Open original image: ${alt}` : undefined}>
            Open original image
          </ExternalLink></>
        )}
      </span>
    );
  }
  const src = status === "resolve"
    ? `/api/quests/${encodeURIComponent(questId)}/evidence-image?${new URLSearchParams({ source })}`
    : source;
  return <img
    src={src}
    alt={alt}
    className="my-2 h-auto max-w-full"
    onError={() => setStatus(status === "original" && githubBlob.test(source) ? "resolve" : "failed")}
  />;
}
