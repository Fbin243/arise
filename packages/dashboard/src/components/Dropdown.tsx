import { Icon } from "./Icon";
import { useDismissLayer } from "../use-dismiss-layer";
import { Presence, usePresenceState } from "./Presence";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { classifyKey, filterIndexes, matchIndex, placeMenu, revealMenuOption, SEARCH_MIN, stepIndex, type Placement } from "../dropdown";
import { field } from "../ui";

export interface DropdownOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

interface Props {
  value: string;
  options: readonly DropdownOption[];
  label: string;
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  chosen?: readonly string[];
  compact?: boolean;
}

function chosenIndexes(options: readonly DropdownOption[], value: string, chosen: readonly string[] | undefined): ReadonlySet<number> {
  const values = chosen ?? [value];
  return new Set(options.flatMap((option, index) => (values.includes(option.value) ? [index] : [])));
}

function triggerText({ value, options, placeholder, chosen }: Props, selected: number): string {
  if (chosen !== undefined) {
    const labels = options.filter((option) => chosen.includes(option.value)).map((option) => option.label);
    return labels.length > 0 ? labels.join(", ") : (placeholder ?? "");
  }
  return options[selected]?.label ?? (placeholder ?? value);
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

interface Refs {
  trigger: RefObject<HTMLButtonElement | null>;
  menu: RefObject<HTMLDivElement | null>;
}

function inside(refs: Refs, target: EventTarget | null): boolean {
  return target instanceof Node && (refs.menu.current?.contains(target) === true || refs.trigger.current?.contains(target) === true);
}

function useDismiss(open: boolean, refs: Refs, close: () => void): void {
  useDismissLayer(open, refs.menu, close, { trigger: refs.trigger });
  useEffect(() => {
    if (!open) return;
    const origin = refs.trigger.current?.getBoundingClientRect();
    const away = (e: Event) => {
      if (e.target instanceof Node && refs.menu.current?.contains(e.target)) return;
      const current = refs.trigger.current?.getBoundingClientRect();
      if (current?.top !== origin?.top || current?.left !== origin?.left) close();
    };
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close, refs]);
}

function useTypeahead(find: (text: string) => void, resetKey: string) {
  const typed = useRef({ text: "", timer: 0 });
  useEffect(() => {
    typed.current.text = "";
    return () => window.clearTimeout(typed.current.timer);
  }, [resetKey]);
  return (char: string) => {
    window.clearTimeout(typed.current.timer);
    typed.current.text += char;
    typed.current.timer = window.setTimeout(() => {
      typed.current.text = "";
    }, TYPEAHEAD_MS);
    find(typed.current.text);
  };
}

interface ListProps {
  id: string;
  label: string;
  options: readonly DropdownOption[];
  visible: readonly number[];
  selected: ReadonlySet<number>;
  multiple: boolean;
  active: number;
  searchable: boolean;
  query: string;
  style: CSSProperties | undefined;
  menu: RefObject<HTMLDivElement | null>;
  searchBox: RefObject<HTMLInputElement | null>;
  onQuery: (next: string) => void;
  onSearchKey: (e: KeyboardEvent<HTMLInputElement>) => void;
  onKey: (e: KeyboardEvent<HTMLElement>) => void;
  onLeave: (e: FocusEvent<HTMLElement>) => void;
  onActive: (index: number) => void;
  onPick: (index: number) => void;
}

function OptionRow({
  id,
  option,
  index,
  position,
  size,
  selected,
  active,
  onActive,
  onPick,
}: Pick<ListProps, "id" | "selected" | "active" | "onActive" | "onPick"> & {
  option: DropdownOption;
  index: number;
  position: number;
  size: number;
}) {
  const isSelected = selected.has(index);
  const disabled = option.disabled === true;
  return (
    <div
      id={`${id}-${String(index)}`}
      role="option"
      tabIndex={-1}
      aria-selected={isSelected}
      aria-disabled={disabled || undefined}
      aria-posinset={position}
      aria-setsize={size}
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={() => onActive(index)}
      onClick={() => onPick(index)}
      onFocus={() => onActive(index)}
      className={`flex min-h-8 items-center gap-2 px-3 py-1.5 text-md ${disabled ? "cursor-not-allowed text-muted" : "cursor-pointer text-fg"} ${index === active ? "bg-panel-2" : ""}`}
    >
      <span aria-hidden="true" className={`w-3 shrink-0 text-accent ${isSelected ? "" : "invisible"}`}>
        ✓
      </span>
      <span className="min-w-0 wrap-anywhere">{option.label}</span>
    </div>
  );
}

function DropdownList(p: ListProps) {
  const state = usePresenceState();
  const position = Math.max(0, p.visible.indexOf(p.active));
  const [windowStart, setWindowStart] = useState(() => Math.max(0, position - 20));
  const start = position < windowStart || position >= windowStart + 60 ? Math.max(0, position - 20) : windowStart;
  const shown = p.visible.slice(start, start + 60);
  return (
    <div
      ref={p.menu}
      data-state={state}
      inert={state === "closed"}
      id={`${p.id}-list`}
      role="listbox"
      aria-label={p.label}
      aria-multiselectable={p.multiple || undefined}
      tabIndex={-1}
      aria-activedescendant={p.visible.includes(p.active) ? `${p.id}-${String(p.active)}` : undefined}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement) return;
        p.onKey(e);
      }}
      onBlur={p.onLeave}
      style={p.style}
      className="motion-drop z-60 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain border border-edge bg-panel py-1 text-fg shadow-lg"
    >
      {p.searchable && (
        <input
          ref={p.searchBox}
          type="search"
          value={p.query}
          aria-label={`Search ${p.label}`}
          placeholder="Search…"
          autoComplete="off"
          onChange={(e) => p.onQuery(e.target.value)}
          onKeyDown={p.onSearchKey}
          onBlur={p.onLeave}
          className={`${field} sticky top-0 z-10 mx-2 mb-1 w-[calc(100%-1rem)]`}
        />
      )}
      {p.visible.length === 0 && <div className="px-3 py-2 text-md text-muted">No matches</div>}
      {start > 0 && <button type="button" className="w-full px-3 py-2 text-left text-sm text-accent"
        onClick={() => { const next = Math.max(0, start - 40); setWindowStart(next); p.onActive(p.visible[next] ?? p.active); }}>Earlier options</button>}
      {segments(p.options, shown).map((seg) => (
        <Group key={seg.items[0]?.index ?? "empty"} id={`${p.id}-g-${String(seg.items[0]?.index ?? "")}`} name={seg.group}>
          {seg.items.map(({ option, index }) => (
            <OptionRow
              key={option.value}
              id={p.id}
              option={option}
              index={index}
              position={p.visible.indexOf(index) + 1}
              size={p.visible.length}
              selected={p.selected}
              active={p.active}
              onActive={p.onActive}
              onPick={p.onPick}
            />
          ))}
        </Group>
      ))}
      {start + shown.length < p.visible.length && <button type="button" className="w-full px-3 py-2 text-left text-sm text-accent"
        onClick={() => { const next = start + 40; setWindowStart(next); p.onActive(p.visible[next] ?? p.active); }}>More options</button>}
    </div>
  );
}

interface MenuState {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  active: number;
  setActive: (index: number) => void;
  place: Placement | null;
  selected: number;
  chosen: ReadonlySet<number>;
  multiple: boolean;
  searchable: boolean;
  visible: number[];
  show: (at: number) => void;
  pick: (index: number) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  menu: RefObject<HTMLDivElement | null>;
  searchBox: RefObject<HTMLInputElement | null>;
  refs: Refs;
}

function useMenuState({ value, options, onChange, chosen: values }: Pick<Props, "value" | "options" | "onChange" | "chosen">): MenuState {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const refs = useMemo(() => ({ trigger, menu }), []);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<Placement | null>(null);
  const multiple = values !== undefined;
  const chosen = useMemo(() => chosenIndexes(options, value, values), [options, value, values]);
  const firstChosen = chosen.values().next().value ?? -1;
  const selected = multiple ? firstChosen : options.findIndex((o) => o.value === value);
  const searchable = options.length >= SEARCH_MIN;
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, refs, close);
  useEffect(() => {
    if (open && searchable) searchBox.current?.focus({ preventScroll: true });
  }, [open, searchable]);
  useEffect(() => {
    const option = document.getElementById(`${id}-${String(active)}`);
    if (open && menu.current && option) revealMenuOption(menu.current, option);
  }, [open, active, id]);
  const show = (at: number) => {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setPlace(placeMenu(rect, window.innerHeight, window.innerWidth));
    setActive(Math.max(at, 0));
    setQuery("");
    setOpen(true);
  };
  const pick = (index: number) => {
    const option = options[index];
    if (option === undefined || option.disabled === true) return;
    onChange(option.value);
    if (multiple) return;
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const visible = useMemo(() => filterIndexes(options, query), [options, query]);
  return {
    id,
    open,
    setOpen,
    query,
    setQuery,
    active,
    setActive,
    place,
    selected,
    chosen,
    multiple,
    searchable,
    visible,
    show,
    pick,
    trigger,
    menu,
    searchBox,
    refs,
  };
}

function searchKey(m: MenuState, e: KeyboardEvent<HTMLInputElement>): void {
  if (e.nativeEvent.isComposing) return;
  if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    const target = m.visible[stepIndex(e.key, Math.max(m.visible.indexOf(m.active), 0), m.visible.length)];
    if (target !== undefined) m.setActive(target);
  } else if (e.key === "Enter") {
    e.preventDefault();
    m.menu.current?.focus({ preventScroll: true });
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    m.setOpen(false);
    m.trigger.current?.focus({ preventScroll: true });
  } else if (e.key === "Tab") {
    m.setOpen(false);
  }
}

function useMenuKeys(m: MenuState, { options, onChange }: Pick<Props, "options" | "onChange">) {
  const search = useTypeahead((text) => {
    const indexes = m.open ? m.visible : options.map((_, index) => index);
    const found = matchIndex(indexes.map((index) => options[index]?.label ?? ""), indexes.indexOf(m.open ? m.active : m.selected), text);
    const index = indexes[found];
    if (index === undefined) return;
    const option = options[index];
    if (m.open) m.setActive(index);
    else if (!m.multiple && option !== undefined && option.disabled !== true) onChange(option.value);
  }, `${String(m.open)}:${m.query}`);
  const onQuery = (next: string) => {
    m.setQuery(next);
    const first = filterIndexes(options, next)[0];
    if (first !== undefined) m.setActive(first);
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => searchKey(m, e);
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (m.open && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "/" || e.key === "h") && m.searchable) {
      e.preventDefault();
      m.searchBox.current?.focus({ preventScroll: true });
      return;
    }
    switch (classifyKey(e, { open: m.open, searchable: m.searchable })) {
      case "open":
        e.preventDefault();
        m.show(m.selected);
        return;
      case "open-query":
        e.preventDefault();
        m.show(m.selected);
        onQuery(e.key);
        return;
      case "navigate":
        e.preventDefault();
        m.setActive(m.visible[stepIndex(e.key, m.visible.indexOf(m.active), m.visible.length)] ?? -1);
        return;
      case "pick":
        e.preventDefault();
        if (m.visible.includes(m.active)) m.pick(m.active);
        return;
      case "escape":
        e.preventDefault();
        e.stopPropagation();
        m.setOpen(false);
        m.trigger.current?.focus({ preventScroll: true });
        return;
      case "tab":
        m.setOpen(false);
        return;
      case "type":
        e.preventDefault();
        search(e.key);
        return;
      case "none":
        return;
    }
  };
  return { onQuery, onSearchKey, onKey };
}

export function Dropdown(props: Props) {
  const { options, label, className = "", disabled = false } = props;
  const m = useMenuState(props);
  const keys = useMenuKeys(m, props);
  const { id, open, selected, active, trigger } = m;
  const text = triggerText(props, selected);
  const empty = m.chosen.size === 0;
  const leave = (e: FocusEvent<HTMLElement>) => {
    if (!inside(m.refs, e.relatedTarget)) m.setOpen(false);
  };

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
        aria-required={props.required || undefined}
        disabled={disabled}
        className={`${field} flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60`}
        onClick={() => (open ? m.setOpen(false) : m.show(selected))}
        onKeyDown={keys.onKey}
        onBlur={leave}
      >
        {!props.compact && <span className={`min-w-0 truncate ${empty && props.placeholder !== undefined ? "text-muted" : ""}`}>{text}</span>}
        <Icon name="down" className="text-muted" />
      </button>
      <Presence show={open}>
        <DropdownList
          id={id}
          label={label}
          options={options}
          visible={m.visible}
          selected={m.chosen}
          multiple={m.multiple}
          active={active}
          searchable={m.searchable}
          query={m.query}
          style={m.place === null ? undefined : { ...m.place, position: "fixed" }}
          menu={m.menu}
          searchBox={m.searchBox}
          onQuery={keys.onQuery}
          onSearchKey={keys.onSearchKey}
          onKey={keys.onKey}
          onLeave={leave}
          onActive={m.setActive}
          onPick={m.pick}
        />
      </Presence>
    </div>
  );
}
