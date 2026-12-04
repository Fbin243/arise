import { useCallback, useMemo, useState } from "react";
import { clampPage, DEFAULT_PAGE_SIZE, PAGE_SIZES, pageItems, pageTokens, parsePage, sliceOf } from "../paging";
import { field, ghostButton, hint } from "../ui";
import { Dropdown } from "./Dropdown";
import { Icon } from "./Icon";
import { usePagingFind } from "../paging-find";

const SIZE_KEY = "arise.pageSize";
const pageMemory = new Map<string, number>();

function loadSize(): number {
  try {
    const n = Number(window.localStorage.getItem(SIZE_KEY));
    return PAGE_SIZES.includes(n) ? n : DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
}

function saveSize(size: number): void {
  try {
    window.localStorage.setItem(SIZE_KEY, String(size));
  } catch (error) {
    void error;
  }
}

export interface Paging<T> {
  rows: T[];
  pager: PagerProps;
  findRef: (element: HTMLElement | null) => void;
  findProps: (item: T) => { "data-find-document": string | undefined; "data-page-find-indexed": string | undefined };
}

export interface PagerProps {
  label: string;
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
}

export function usePaging<T>(items: readonly T[], label: string, resetKey = "", text?: (item: T) => string): Paging<T> {
  const [page, setPageState] = useState(() => pageMemory.get(label) ?? 1);
  const setPage = useCallback((next: number) => {
    pageMemory.set(label, next);
    setPageState(next);
  }, [label]);
  const [size, setSize] = useState(loadSize);
  const [seen, setSeen] = useState(resetKey);
  if (seen !== resetKey) {
    setSeen(resetKey);
    setPage(1);
  }
  const find = usePagingFind(items, text, size);
  const current = clampPage(find.page ?? page, items.length, size);
  const rows = useMemo(() => pageItems(items, current, size), [items, current, size]);
  const onSize = (next: number) => {
    saveSize(next);
    setSize(next);
    setPage(1);
  };
  return { rows, findRef: find.findRef, findProps: find.findProps, pager: { label, page: current, size, total: items.length, onPage: setPage, onSize } };
}

const pageButton = `${ghostButton} min-w-9 justify-center px-2 tabular-nums`;
const activePage = "border-accent! bg-accent! font-semibold text-bg! enabled:hover:text-bg!";

function GoToPage({ pages, onPage }: { pages: number; onPage: (page: number) => void }) {
  const [value, setValue] = useState("");
  const target = parsePage(value, pages);
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (target === null) return;
        onPage(target);
        setValue("");
      }}
    >
      <input
        type="number"
        inputMode="numeric"
        aria-label="Go to page"
        placeholder={`1–${String(pages)}`}
        className={`${field} w-20 tabular-nums`}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className={ghostButton} disabled={target === null}>Go</button>
    </form>
  );
}

export function Pager({ label, page, size, total, onPage, onSize }: PagerProps) {
  if (total <= DEFAULT_PAGE_SIZE) return null;
  const slice = sliceOf(page, total, size);
  const tokens = pageTokens(slice.page, slice.pages);
  return (
    <nav aria-label={`${label} pagination`} className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p role="status" className={hint}>
        {`${String(slice.from)}–${String(slice.to)} of ${String(slice.total)}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Dropdown
          label="Rows per page"
          value={String(size)}
          options={PAGE_SIZES.map((n) => ({ value: String(n), label: `${String(n)} / page` }))}
          onChange={(v) => onSize(Number(v))}
          className="w-32"
        />
        <ul className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
          <li>
            <button
              type="button"
              className={pageButton}
              aria-label="Previous page"
              data-shortcut-action="page.prev"
              disabled={slice.page <= 1}
              onClick={() => onPage(slice.page - 1)}
            >
              <Icon name="back" />
            </button>
          </li>
          {tokens.map((t) =>
            typeof t === "number" ? (
              <li key={t}>
                <button
                  type="button"
                  className={`${pageButton} ${t === slice.page ? activePage : ""}`}
                  aria-label={`Page ${String(t)}`}
                  aria-current={t === slice.page ? "page" : undefined}
                  onClick={() => onPage(t)}
                >
                  {t}
                </button>
              </li>
            ) : (
              <li key={t} aria-hidden="true" className="px-1 text-dim">
                …
              </li>
            ),
          )}
          <li>
            <button
              type="button"
              className={pageButton}
              aria-label="Next page"
              data-shortcut-action="page.next"
              disabled={slice.page >= slice.pages}
              onClick={() => onPage(slice.page + 1)}
            >
              <Icon name="forward" />
            </button>
          </li>
        </ul>
        {slice.pages > 5 && <GoToPage pages={slice.pages} onPage={onPage} />}
      </div>
    </nav>
  );
}
