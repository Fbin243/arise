import type { ApiClient, BodyOf, Success } from "./api.js";

export type SurfaceMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type SurfaceRisk = "R" | "N" | "X" | "W" | "D";

export function surfaceOperation<const Method extends SurfaceMethod, const Path extends `/api/${string}`, const Risk extends SurfaceRisk>(
  method: Method,
  path: Path,
  risk: Risk,
) {
  return { method, path, risk } as const;
}

type AtPath<Node, Path extends string> = Path extends `${infer Head}/${infer Tail}`
  ? Head extends keyof Node
    ? AtPath<Node[Head], Tail>
    : never
  : Path extends keyof Node
    ? Node[Path]
    : never;

export type SurfaceEndpoint<Operation extends { path: string; method: SurfaceMethod }> = Operation extends {
  path: `/${infer Path}`;
  method: infer Method extends SurfaceMethod;
}
  ? `$${Lowercase<Method>}` extends keyof AtPath<ApiClient, Path>
    ? AtPath<ApiClient, Path>[`$${Lowercase<Method>}`]
    : never
  : never;

export type SurfaceInput<Endpoint> = Endpoint extends (...args: infer Args) => unknown ? Args[0] : never;
export type SurfaceOutput<Endpoint> = Endpoint extends (...args: never[]) => infer Result ? Success<BodyOf<Awaited<Result>>> : never;
