import type { ReactNode } from "react";

export function ExternalLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const desktop = typeof window !== "undefined" && "__ARISE_DESKTOP__" in window;
  return <a href={href} target={desktop ? "_self" : "_blank"} rel="noopener noreferrer" className={className}>{children}</a>;
}
