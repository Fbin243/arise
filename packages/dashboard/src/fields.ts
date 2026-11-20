import type { RegistryKind } from "./api-types";

export type FieldKind = "text" | "number" | "textarea" | "select" | "bool" | "list" | "map" | "json" | "refs" | "ref" | "model";

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  options?: string[];
  refKind?: RegistryKind;
  hint?: string;
  placeholder?: string;
  rows?: number;
  mono?: boolean;
  wide?: boolean;
}
