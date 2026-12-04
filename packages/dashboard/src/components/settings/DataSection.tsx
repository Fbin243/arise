import { useState } from "react";
import { ActionLabel } from "../Icon";
import { importSettings, serializeSettings } from "../../settings";
import { getSettings, replaceSettings, resetSettings } from "../../settings-store";
import { button, dangerButton, ghostButton, primaryButton } from "../../ui";
import { ConfirmDialog } from "../ConfirmDialog";
import { CodeEditor } from "../CodeEditor";
import { Presence } from "../Presence";
import { ProblemList } from "../EmptyState";
import { useToast } from "../Toast";
import { Row, Section } from "./controls";

function download(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "arise-settings.json";
  link.click();
  URL.revokeObjectURL(url);
}

export function DataSection() {
  const toast = useToast();
  const [text, setText] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const runImport = () => {
    const result = importSettings(text);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setText("");
    replaceSettings(result.settings);
    toast.push("ok", "Settings imported");
  };
  const readFile = (file: File | undefined) => {
    if (file === undefined) return;
    file
      .text()
      .then((content) => {
        setText(content);
        setErrors([]);
      })
      .catch(() => setErrors(["Could not read the file"]));
  };
  return (
    <Section title="Backup and reset">
      <Row name="Export">
        <button type="button" className={button} onClick={() => download(serializeSettings(getSettings()))}>
          <ActionLabel icon="download" label="Export settings" />
        </button>
      </Row>
      <Row name="Import">
        <div className="flex w-full flex-col gap-2">
          <CodeEditor
            language="json"
            className="text-xs"
            minHeight="7rem"
            ariaLabel="Settings JSON"
            placeholder='{"version": 1, "theme": "shadow"}'
            value={text}
            onChange={setText}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="file"
              accept="application/json,.json"
              aria-label="Settings file"
              className="min-w-0 max-w-full text-xs text-muted file:mr-3 file:min-h-9 file:cursor-pointer file:border file:border-edge file:bg-panel-2 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-fg hover:file:border-accent"
              onChange={(e) => readFile(e.target.files?.[0])}
            />
            <button type="button" className={primaryButton} disabled={text.trim() === ""} onClick={runImport}>
              <ActionLabel icon="upload" label="Import" showLabel />
            </button>
            <button type="button" className={ghostButton} onClick={() => setText(serializeSettings(getSettings()))}>
              <ActionLabel icon="copy" label="Load current" />
            </button>
          </div>
          <ProblemList problems={errors} />
        </div>
      </Row>
      <Row name="Reset">
        <button type="button" className={dangerButton} onClick={() => setConfirmReset(true)}>
          <ActionLabel icon="reset" label="Reset all settings" showLabel />
        </button>
      </Row>
      <Presence show={confirmReset}>
        <ConfirmDialog
          title="Reset all settings?"
          confirmLabel="Reset"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            resetSettings();
            setConfirmReset(false);
            toast.push("ok", "Settings reset to defaults");
          }}
        >
          <p className="text-md text-muted">Theme, typography, layout and keyboard shortcuts return to their defaults.</p>
        </ConfirmDialog>
      </Presence>
    </Section>
  );
}
