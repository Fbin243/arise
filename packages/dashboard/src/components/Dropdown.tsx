import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { filterIndexes, matchIndex, placeMenu, SEARCH_MIN, stepIndex, type Placement } from "../dropdown";
import { field } from "../ui";

export interface DropdownOption {
  value: string;
  label: string;
  group?: string;
}

interface Props {
  value: string;
  options: readonly DropdownOption[];
  label: string;
  onChange: (value: string) => void;
  className?: string;
}

interface Segment {
  group: string | null;
  items: { option: DropdownOption; index: number }[];
}

function segments(options: readonly DropdownOption[], visible: readonly number[]): Segment[] {
  const out: Segment[] = [];
  visible.forEach((index) => {
    const option = options[index];
    if (option === undefined) return;
    const group = option.group ?? null;
    const last = out[out.length - 1];
    if (last !== undefined && last.group === group) last.items.push({ option, index });
    else out.push({ group, items: [{ option, index }] });
  });
  return out;
}

function Group({ id, name, children }: { id: string; name: string | null; children: ReactNode }) {
  if (name === null) return <>{children}</>;
  return (
    <fieldset aria-labelledby={id} className="m-0 min-w-0 border-0 p-0">
      <div id={id} className="px-3 pt-2 pb-1 font-mono text-xs text-muted uppercase">
        {name}
      </div>
      {children}
    </fieldset>
  );
}

const TYPEAHEAD_MS = 700;

export function Dropdown({ value, options, label, onChange, className = "" }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", timer: 0 });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<Placement | null>(null);
  const selected = options.findIndex((o) => o.value === value);
  const current = options[selected];
  const searchable = options.length >= SEARCH_MIN;
  const visible = filterIndexes(options, query);
  const move = (key: string) => {
    const at = visible.indexOf(active);
    const next = stepIndex(key, Math.max(at, 0), visible.length);
    const target = visible[next];
    if (target !== undefined) setActive(target);
  };

  const show = useCallback((at: number) => {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setPlace(placeMenu(rect, window.innerHeight));
    setActive(Math.max(at, 0));
    setQuery("");
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const pick = (index: number) => {
    const option = options[index];
    if (option !== undefined) onChange(option.value);
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (menu.current?.contains(target) === true || trigger.current?.contains(target) === true) return;
      setOpen(false);
    };
    const away = (e: Event) => {
      if (e.target instanceof Node && menu.current?.contains(e.target) === true) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);

  useEffect(() => {
    if (open && searchable) searchBox.current?.focus();
  }, [open, searchable]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-${String(active)}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  const search = (char: string) => {
    window.clearTimeout(typed.current.timer);
    typed.current.text += char;
    typed.current.timer = window.setTimeout(() => {
      typed.current.text = "";
    }, TYPEAHEAD_MS);
    const found = matchIndex(
      options.map((o) => o.label),
      open ? active : selected,
      typed.current.text,
    );
    if (found < 0) return;
    if (open) setActive(found);
    else onChange(options[found]?.value ?? value);
  };

  const onQuery = (next: string) => {
    setQuery(next);
    const first = filterIndexes(options, next)[0];
    if (first !== undefined) setActive(first);
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      move(e.key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (visible.includes(active)) pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const leave = (e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node && (menu.current?.contains(next) === true || trigger.current?.contains(next) === true)) return;
    close();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const nav = ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key);
    if (!open) {
      if (nav || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show(selected);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (searchable) {
          e.preventDefault();
          show(selected);
          onQuery(e.key);
        } else {
          search(e.key);
        }
      }
      return;
    }
    if (nav) {
      e.preventDefault();
      setActive(stepIndex(e.key, active, options.length));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      search(e.key);
    }
  };

  const style: CSSProperties | undefined = place === null ? undefined : { ...place, position: "fixed" };
  return (
    <div className={`relative inline-block min-w-0 ${className}`}>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${String(active)}` : undefined}
        className={`${field} flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 text-left`}
        onClick={() => (open ? setOpen(false) : show(selected))}
        onKeyDown={onKey}
        onBlur={leave}
      >
        <span className="min-w-0 truncate">{current?.label ?? value}</span>
        <svg aria-hidden="true" width="10" height="6" viewBox="0 0 10 6" className="shrink-0 text-muted">
          <path d="M1 1 L5 5 L9 1" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && (
        <div
          ref={menu}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          style={style}
          className="z-60 overflow-y-auto border border-edge bg-panel py-1 text-fg shadow-lg"
        >
          {searchable && (
            <input
              ref={searchBox}
              type="search"
              value={query}
              aria-label={`Search ${label}`}
              placeholder="Search…"
              autoComplete="off"
              onChange={(e) => onQuery(e.target.value)}
              onKeyDown={onSearchKey}
              onBlur={leave}
              className={`${field} sticky top-0 z-10 mx-2 mb-1 w-[calc(100%-1rem)]`}
            />
          )}
          {visible.length === 0 && <div className="px-3 py-2 text-md text-muted">No matches</div>}
          {segments(options, visible).map((seg) => (
            <Group key={seg.group ?? "none"} id={`${id}-g-${seg.group ?? ""}`} name={seg.group}>
              {seg.items.map(({ option, index }) => (
                <div
                  key={option.value}
                  id={`${id}-${String(index)}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={() => pick(index)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") pick(index);
                  }}
                  className={`flex min-h-8 cursor-pointer items-center gap-2 px-3 py-1.5 text-md text-fg ${index === active ? "bg-panel-2" : ""}`}
                >
                  <span aria-hidden="true" className={`w-3 shrink-0 text-accent ${index === selected ? "" : "invisible"}`}>
                    ✓
                  </span>
                  <span className="min-w-0 wrap-anywhere">{option.label}</span>
                </div>
              ))}
            </Group>
          ))}
        </div>
      )}
    </div>
  );
}
