import { useCallback, useEffect, useRef, useState } from "react";
import { iconTarget } from "./tooltip";

export function useTooltipTarget(id: string) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const active = useRef<HTMLElement | null>(null);
  const pending = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  }, []);
  const show = useCallback((next: HTMLElement | null) => { active.current = next; setTarget(next); }, []);
  const hide = useCallback(() => { clear(); show(null); }, [clear, show]);
  useEffect(() => {
    function enter(event: Event) {
      if ("pointerType" in event && event.pointerType === "touch") return;
      if (event.target instanceof Node && document.getElementById(id)?.contains(event.target)) { clear(); return; }
      const next = iconTarget(event.target);
      if (!next || next === pending.current) return;
      if (next === active.current) { clear(); return; }
      const delay = event.type === "focusin" || active.current ? 0 : 300;
      clear();
      show(null);
      pending.current = next;
      timer.current = setTimeout(() => { clear(); if (next.isConnected) show(next); }, delay);
    }
    function leave(event: Event) {
      if ("relatedTarget" in event && event.relatedTarget instanceof Node) {
        if (active.current?.contains(event.relatedTarget) || pending.current?.contains(event.relatedTarget) || document.getElementById(id)?.contains(event.relatedTarget)) return;
      }
      clear();
      timer.current = setTimeout(hide, 120);
    }
    function escape(event: KeyboardEvent) {
      const target = active.current;
      if (event.key !== "Escape" || !target) return;
      const modal = event.target instanceof Element ? event.target.closest("dialog[open]") : null;
      hide();
      if (modal && !modal.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    const observer = new MutationObserver(() => { if (active.current && !active.current.isConnected) hide(); });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("pointerover", enter);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", enter);
    document.addEventListener("focusout", leave);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("click", hide, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      clear();
      observer.disconnect();
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", enter);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("click", hide, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, [clear, hide, id, show]);
  return { target, hide };
}
