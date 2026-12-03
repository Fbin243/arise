import { useCallback, useState } from "react";

export function useEditorDraft<T>(source: T) {
  const [state, setState] = useState(() => ({ base: source, value: source }));
  const current = state.base !== source && (state.base === state.value || state.value === source)
    ? { base: source, value: source }
    : state;
  if (current !== state) setState(current);
  const set = useCallback((value: T | ((previous: T) => T)) => setState((old) => ({
    ...old,
    value: value instanceof Function ? value(old.value) : value,
  })), []);
  const reset = useCallback((value: T) => setState({ base: value, value }), []);
  return {
    value: current.value,
    dirty: current.base !== current.value,
    set,
    reset,
  };
}
