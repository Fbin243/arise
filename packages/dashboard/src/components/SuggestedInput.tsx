import type { InputHTMLAttributes } from "react";
import { Dropdown, type DropdownOption } from "./Dropdown";

interface Props {
  input: InputHTMLAttributes<HTMLInputElement>;
  options: readonly DropdownOption[];
  onChange: (value: string) => void;
  label: string;
}

export function SuggestedInput({ input, options, onChange, label }: Props) {
  return <div className="relative min-w-0">
    <input {...input} aria-label={label} onChange={(event) => onChange(event.target.value)}
      className={`${input.className ?? ""} w-full pr-12`} />
    {options.length > 0 && <Dropdown compact label={`${label} suggestions`} value="" options={options}
      disabled={input.disabled ?? false} className="absolute top-0 right-0" onChange={onChange} />}
  </div>;
}
