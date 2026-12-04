import { Icon } from "./Icon";
import { useCallback, useMemo, useState } from "react";
import Pagination from "react-paginate";
import { clampPage, DEFAULT_PAGE_SIZE, PAGE_SIZES, pageItems, parsePage, sliceOf } from "../paging";
import { field, ghostButton, hint, iconButton } from "../ui";
import { Dropdown } from "./Dropdown";
import { usePagingFind } from "../paging-find";

function paginationComponent(component: typeof Pagination | { default: typeof Pagination }) {
  return "default" in component ? component.default : component;
}

const ReactPaginate = paginationComponent(Pagination);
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

const pageButton = `${ghostButton} inline-flex min-w-9 items-center justify-center px-2 tabular-nums hover:border-fg hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-55 aria-disabled:hover:border-edge aria-disabled:hover:text-muted`;
const activePage = "border-accent! bg-accent! font-semibold text-accent-ink! hover:text-accent-ink!";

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
      <label className="flex items-center gap-2">
        <span className={hint}>Go to</span>
        <input
        type="number"
        inputMode="numeric"
        aria-label="Go to page"
        placeholder={`1–${String(pages)}`}
        className={`${field} w-20 tabular-nums`}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <button type="submit" className={ghostButton} disabled={target === null}>Go</button>
    </form>
  );
}

export function Pager({ label, page, size, total, onPage, onSize }: PagerProps) {
  if (total <= DEFAULT_PAGE_SIZE) return null;
  const slice = sliceOf(page, total, size);
  return (
    <div role="group" aria-label={`${label} pagination`} className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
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
        <ReactPaginate
          pageCount={slice.pages}
          forcePage={slice.page - 1}
          disableInitialCallback
          onPageChange={({ selected }) => onPage(selected + 1)}
          marginPagesDisplayed={2}
          pageRangeDisplayed={slice.pages <= 5 ? slice.pages : 1}
          breakLabel="…"
          previousLabel={<Icon name="back" />}
          nextLabel={<Icon name="forward" />}
          previousAriaLabel="Previous page"
          nextAriaLabel="Next page"
          ariaLabelBuilder={(number) => `Page ${String(number)}`}
          containerClassName="m-0 flex list-none flex-wrap items-center gap-1 p-0"
          pageLinkClassName={pageButton}
          previousLinkClassName={iconButton}
          nextLinkClassName={iconButton}
          breakLinkClassName={pageButton}
          activeClassName=""
          activeLinkClassName={activePage}
          disabledClassName=""
        />
        {slice.pages > 5 && <GoToPage pages={slice.pages} onPage={onPage} />}
      </div>
    </div>
  );
}
