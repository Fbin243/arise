import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { frameBatch } from "./frame-batch";

export function useFrameState<T>(initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(initial);
  const current = useRef(value);
  const batch = useMemo(() => frameBatch<T>((values) => {
    const latest = values.at(-1);
    if (latest !== undefined) setValue(latest);
  }, undefined, 1), []);
  useEffect(() => () => batch.cancel(), [batch]);
  const update = useMemo<Dispatch<SetStateAction<T>>>(() => (next) => {
    current.current = next instanceof Function ? next(current.current) : next;
    batch.push(current.current);
  }, [batch]);
  return [value, update];
}
