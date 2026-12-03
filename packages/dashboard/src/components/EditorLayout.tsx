import { type FormEventHandler, type ReactNode, useId, useState } from "react";
import { problemsOf } from "../api";
import { draftResult, type EditorValidation, type ValidationResult } from "../editor-validation";
import { formatSchedule } from "../time";
import { ActionLabel } from "./Icon";

interface SaveAction {
  onClick?: () => void;
  pending: boolean;
  disabled?: boolean;
  shortcuts?: string;
  saved?: boolean;
  failed?: boolean;
}

interface Props {
  heading: string;
  label: string;
  secondary?: ReactNode;
  children: ReactNode;
  className: string;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  save: SaveAction;
  validation: EditorValidation;
}

interface Check {
  inputs: readonly unknown[];
  pending: boolean;
  result?: ValidationResult;
}

function sameInputs(left: readonly unknown[], right: readonly unknown[]) {
  return left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
}

function useValidation(validation: EditorValidation, saving: boolean) {
  const inputs = [...validation.inputs, saving];
  const [check, setCheck] = useState<Check | null>(null);
  const current = check !== null && sameInputs(check.inputs, inputs) ? check : null;
  if (check !== current) setCheck(current);
  const run = async () => {
    if (current?.pending || saving) return;
    const pending: Check = { inputs, pending: true };
    setCheck(pending);
    let result: ValidationResult;
    try {
      result = await validation.check();
    } catch (error) {
      result = draftResult(problemsOf(error), "");
    }
    setCheck((latest) => latest === pending ? { inputs, pending: false, result } : latest);
  };
  return { current, run };
}

function ValidationFeedback({ result }: { result: ValidationResult }) {
  const verdict = result.ok ? result.detail ?? "Passed validation." : "Validation failed.";
  return (
    <div className={`wrap-anywhere ${result.ok ? "text-ok" : "text-bad"}`}>
      <p>{result.label}: {verdict}</p>
      {result.problems.length > 0 && (
        <ul className="list-disc pl-5">{result.problems.map((problem, index) => <li key={`${String(index)}:${problem}`}>{problem}</li>)}</ul>
      )}
      {result.nextRuns !== undefined && result.nextRuns.length > 0 && (
        <div className="mt-1 text-muted">
          <p>Next runs</p>
          <ul className="font-mono">{result.nextRuns.map((time) => <li key={time}>{formatSchedule(time)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function EditorHeader({ heading, secondary, save, validation, submits }: Omit<Props, "label" | "children" | "className" | "onSubmit"> & { submits: boolean }) {
  const { current, run } = useValidation(validation, save.pending);
  const pending = current?.pending === true;
  const feedback = useId();
  return (
    <header className="flex min-w-0 basis-full flex-col">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="min-w-0 font-display text-2xl leading-tight font-semibold wrap-anywhere">{heading}</h2>
        {secondary && <div className="flex min-w-0 flex-wrap items-center gap-2">{secondary}</div>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button type={submits ? "submit" : "button"} className="icon-action text-ok" disabled={save.disabled || save.pending}
            onClick={save.onClick} aria-keyshortcuts={save.shortcuts}>
            <ActionLabel icon={save.pending ? "loader" : "saveAll"} label="Save" busy={save.pending} />
          </button>
          <button type="button" className="icon-action text-accent" disabled={pending || save.pending} onClick={() => void run()}
            aria-describedby={feedback}>
            <ActionLabel icon={pending ? "loader" : "check"} label="Validate" busy={pending} />
          </button>
        </div>
      </div>
      <div id={feedback} role="status" aria-atomic="true" className="text-sm text-muted not-empty:mt-2">
        {save.pending && <p>Saving…</p>}
        {save.failed && <p className="text-bad">Save failed.</p>}
        {save.saved && !pending && current?.result === undefined && <p>Saved.</p>}
        {pending && <p>Validating…</p>}
        {current?.result && <ValidationFeedback result={current.result} />}
      </div>
    </header>
  );
}

export function EditorLayout({ heading, label, secondary, children, className, onSubmit, save, validation }: Props) {
  const content = (
    <>
      <EditorHeader heading={heading} secondary={secondary} save={save} validation={validation} submits={onSubmit !== undefined} />
      {children}
    </>
  );
  if (onSubmit !== undefined) return <form data-refresh-editor="" aria-label={label} className={className} onSubmit={onSubmit}>{content}</form>;
  return <section data-refresh-editor="" aria-label={label} className={className}>{content}</section>;
}
