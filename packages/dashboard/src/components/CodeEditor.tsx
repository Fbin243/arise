import { lazy, Suspense, useRef, type KeyboardEvent, type RefObject } from "react";
import type { CodeLanguage } from "../code-editor-setup";
import { field } from "../ui";

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language: CodeLanguage;
  ariaLabel?: string;
  id?: string;
  className?: string;
  minHeight?: string;
  maxHeight?: string;
  readOnly?: boolean;
  disabled?: boolean;
  placeholder?: string;
  focusRef?: RefObject<HTMLElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}

export interface LoadedEditorProps extends CodeEditorProps {
  focused: RefObject<boolean>;
}

function PlainCodeEditor({ focused, ...props }: CodeEditorProps & { focused?: RefObject<boolean> }) {
  const { focusRef } = props;
  return (
    <textarea
      ref={(node) => {
        if (focusRef) focusRef.current = node;
      }}
      id={props.id}
      aria-label={props.ariaLabel}
      className={`${field} w-full resize-y font-mono text-sm leading-relaxed ${props.className ?? ""}`}
      style={{ minHeight: props.minHeight }}
      rows={3}
      wrap="off"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      value={props.value}
      readOnly={props.readOnly}
      disabled={props.disabled}
      placeholder={props.placeholder}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={props.onKeyDown}
      onFocus={() => {
        if (focused) focused.current = true;
      }}
      onBlur={(event) => {
        if (focused && event.currentTarget.isConnected) focused.current = false;
      }}
    />
  );
}

const LoadedEditor = lazy(() =>
  import("./CodeMirrorEditor").then(
    (module) => ({ default: module.CodeMirrorEditor }),
    () => ({ default: PlainCodeEditor }),
  ),
);

export function codeEditorSupported(): boolean {
  return typeof globalThis.MutationObserver === "function"
    && typeof globalThis.ResizeObserver === "function"
    && typeof globalThis.requestAnimationFrame === "function";
}

export function CodeEditor(props: CodeEditorProps) {
  const focused = useRef(false);
  if (!codeEditorSupported()) return <PlainCodeEditor {...props} />;
  return (
    <Suspense fallback={<PlainCodeEditor {...props} focused={focused} />}>
      <LoadedEditor {...props} focused={focused} />
    </Suspense>
  );
}
