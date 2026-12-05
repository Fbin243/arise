import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";

export function Reveal({ loading, fallback, className = "", children, ref }: {
  loading: boolean; fallback: ReactNode; className?: string; children: ReactNode; ref?: Ref<HTMLDivElement>;
}) {
  const [waiting, setWaiting] = useState(false);
  const ready = useRef(!loading);
  const content = useRef(children);
  if (!loading) {
    ready.current = true;
    content.current = children;
  }
  useEffect(() => {
    if (!loading || ready.current) return;
    const timer = window.setTimeout(() => setWaiting(true), 150);
    return () => window.clearTimeout(timer);
  }, [loading]);
  const pending = loading && !ready.current;
  const animated = !pending && waiting;
  return <div ref={ref} aria-busy={loading} data-reveal={animated ? "animated" : "static"}
    className={`${pending ? "min-h-24" : ""} ${className}`.trim()}>
    {pending ? <div data-loading-placeholder="" aria-hidden={!waiting} className={waiting ? "motion-fade" : "invisible"}>{fallback}</div> :
      <div data-reveal-content="" className={`grid gap-4 ${animated ? "motion-fade" : ""}`.trim()}>{loading ? content.current : children}</div>}
  </div>;
}
