import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { use, useLayoutEffect, useMemo, useRef } from "react";
import { codeHighlight, codeTheme, documentChange, languageSupport } from "../code-editor-setup";
import type { LoadedEditorProps } from "./CodeEditor";

const external = Annotation.define<boolean>();

interface Settings {
  ariaLabel?: string;
  id?: string;
  readOnly?: boolean;
  disabled?: boolean;
  placeholder?: string;
}

function settingsOf(settings: Settings): Extension {
  const attributes = {
    spellcheck: "false",
    autocapitalize: "off",
    autocorrect: "off",
    ...(settings.ariaLabel === undefined ? {} : { "aria-label": settings.ariaLabel }),
    ...(settings.id === undefined ? {} : { id: settings.id }),
  };
  return [
    EditorState.readOnly.of(settings.readOnly === true || settings.disabled === true),
    EditorView.editable.of(settings.disabled !== true),
    EditorView.contentAttributes.of(attributes),
    settings.placeholder === undefined ? [] : placeholder(settings.placeholder),
  ];
}

function baseExtensions(): Extension {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    syntaxHighlighting(codeHighlight),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    codeTheme,
  ];
}

export function CodeMirrorEditor({ focused, ...props }: LoadedEditorProps) {
  const language = use(languageSupport(props.language));
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ props, language, focused });
  const compartments = useMemo(() => ({ language: new Compartment(), settings: new Compartment() }), []);
  const { ariaLabel, id, readOnly, disabled, value } = props;
  const hint = props.placeholder;

  useLayoutEffect(() => {
    latest.current = { props, language, focused };
  });

  useLayoutEffect(() => {
    const parent = host.current;
    if (parent === null) return;
    const initial = latest.current;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: initial.props.value,
        extensions: [
          baseExtensions(),
          compartments.language.of(initial.language),
          compartments.settings.of(settingsOf(initial.props)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged || update.transactions.some((transaction) => transaction.annotation(external) === true)) return;
            latest.current.props.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    const target = initial.props.focusRef;
    if (target) target.current = editor.contentDOM;
    if (initial.focused.current) editor.focus();
    return () => {
      if (target?.current === editor.contentDOM) target.current = null;
      view.current = null;
      editor.destroy();
    };
  }, [compartments]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (editor === null) return;
    const change = documentChange(editor.state.doc.toString(), value);
    if (change !== null) editor.dispatch({ changes: change, annotations: external.of(true) });
  }, [value]);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: compartments.language.reconfigure(language) });
  }, [compartments, language]);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: compartments.settings.reconfigure(settingsOf({ ariaLabel, id, readOnly, disabled, placeholder: hint })) });
  }, [compartments, ariaLabel, id, readOnly, disabled, hint]);

  return (
    <div
      ref={host}
      data-code-editor={props.language}
      className={`flex w-full max-w-full min-w-0 flex-col overflow-hidden border border-edge bg-bg font-mono text-sm text-fg transition-[border-color] duration-150 ease-sys focus-within:border-accent ${disabled === true ? "opacity-55" : ""} ${props.className ?? ""}`}
      style={{ minHeight: props.minHeight, maxHeight: props.maxHeight ?? "70vh" }}
      onKeyDown={props.onKeyDown}
    />
  );
}
