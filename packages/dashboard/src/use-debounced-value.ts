import { useEffect, useState } from "react";

export function useDebouncedValue(value: string, delay = 180, enabled = true): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay, enabled]);
  return settled;
}
