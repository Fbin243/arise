import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Scope, ScopeName } from "./api-types";

interface ScopeApi {
  scope: Scope;
  setRepo: (repo: string | null) => void;
  setScope: (scope: ScopeName) => void;
}

const KEY = "arise.scope";

function load(): Scope {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (typeof raw === "object" && raw !== null) {
      const repo = "repo" in raw && typeof raw.repo === "string" ? raw.repo : null;
      const scope: ScopeName = "scope" in raw && raw.scope === "project" && repo !== null ? "project" : "user";
      return { scope, repo };
    }
  } catch {
    return { scope: "user", repo: null };
  }
  return { scope: "user", repo: null };
}

const ScopeContext = createContext<ScopeApi>({ scope: { scope: "user", repo: null }, setRepo: () => undefined, setScope: () => undefined });

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [scope, setState] = useState<Scope>(load);
  const store = useCallback((next: Scope) => {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
  }, []);
  const setRepo = useCallback((repo: string | null) => store({ repo, scope: repo === null ? "user" : "project" }), [store]);
  const setScope = useCallback(
    (name: ScopeName) => store({ repo: scope.repo, scope: scope.repo === null ? "user" : name }),
    [store, scope.repo],
  );
  const api = useMemo(() => ({ scope, setRepo, setScope }), [scope, setRepo, setScope]);
  return <ScopeContext.Provider value={api}>{children}</ScopeContext.Provider>;
}

export function useScope(): ScopeApi {
  return useContext(ScopeContext);
}
