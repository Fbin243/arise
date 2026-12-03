import type { ComponentPropsWithoutRef } from "react";
import { linkDestination } from "../link-destination";
import { useToast } from "./Toast";

interface Props extends Omit<ComponentPropsWithoutRef<"a">, "href" | "target" | "rel" | "download"> {
  href?: string | undefined;
  blockedReason?: string | undefined;
  dashboard?: boolean;
}

export const linkStyle = "text-accent underline underline-offset-2 hover:text-accent-hi";

export function ExternalLink({ href = "", blockedReason, dashboard = false, children, className, ...props }: Props) {
  const toast = useToast();
  const destination = linkDestination(href, dashboard);
  const reason = blockedReason ?? (destination.kind === "blocked" ? destination.reason : undefined);
  if (reason !== undefined) {
    return <button type="button" data-inline-link="" aria-label={props["aria-label"]} title={reason} className={`inline cursor-pointer text-left ${className ?? linkStyle}`} onClick={(event) => {
      event.preventDefault();
      toast.push("error", reason);
    }}>{children}</button>;
  }
  if (destination.kind === "blocked") return null;
  return <a {...props} className={className} href={destination.href} target={destination.kind === "external" ? "_blank" : undefined} rel={destination.kind === "external" ? "noopener noreferrer" : undefined}>{children}</a>;
}
