import { diagnosticText } from "../diagnostic";

export function MessageDetails({ message }: { message: string }) {
  const detail = diagnosticText(message);
  return <div className="min-w-0 max-w-full max-h-64 overflow-y-auto overscroll-contain text-left wrap-anywhere whitespace-pre-wrap">
    {detail.items ? <>
      <p className="mb-2 font-medium text-fg">{detail.heading}</p>
      <ul className="m-0 list-disc space-y-2 pl-4">
        {detail.items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}
      </ul>
    </> : detail.text}
  </div>;
}
