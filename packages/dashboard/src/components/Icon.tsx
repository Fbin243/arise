import {
  Activity, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Bell, Blocks, BookOpen, Bot, Braces,
  CalendarClock, ChartNoAxesCombined, Check, ChevronDown, ChevronRight, CircleCheck, CircleHelp,
  ClipboardCopy, Clock, Code, Copy, Download, Eye, EyeOff, FilePlus2, FileText, Folder, FolderOpen, Gauge, GitBranch, KeyRound,
  List, LoaderCircle, Maximize, Menu, MessageSquare, Minus, Package, PanelLeftClose, PanelLeftOpen, Paperclip,
  Pause, Pencil, Pin, PinOff, Play, Plus, Power, RefreshCw, RotateCcw, Save, SaveAll, Search, Send, Settings, ShieldCheck,
  SkipForward, Square, Terminal, Trash2, Unplug, Upload, Users, Webhook, Wrench, X, ZoomIn, ZoomOut,
} from "lucide-react";
import type { ActionId } from "../keymap";
import { RunningIndicator } from "./RunningIndicator";

const icons = {
  activity: Activity, back: ArrowLeft, forward: ArrowRight, external: ArrowUpRight, blocks: Blocks,
  bell: Bell, book: BookOpen, bot: Bot, braces: Braces, calendar: CalendarClock, chart: ChartNoAxesCombined,
  check: Check, down: ChevronDown, arrowDown: ArrowDown, right: ChevronRight, success: CircleCheck, help: CircleHelp,
  clipboard: ClipboardCopy, clock: Clock, code: Code, copy: Copy, download: Download, eye: Eye,
  hide: EyeOff, file: FileText, gauge: Gauge, branch: GitBranch, key: KeyRound, list: List,
  loader: LoaderCircle, maximize: Maximize, menu: Menu, message: MessageSquare, minus: Minus,
  package: Package, collapse: PanelLeftClose, expand: PanelLeftOpen, pause: Pause, edit: Pencil,
  play: Play, plus: Plus, power: Power, refresh: RefreshCw, reset: RotateCcw, save: Save,
  search: Search, send: Send, settings: Settings, approve: ShieldCheck, skip: SkipForward,
  stop: Square, terminal: Terminal, delete: Trash2, disconnect: Unplug, upload: Upload,
  users: Users, webhook: Webhook, wrench: Wrench, close: X, zoomIn: ZoomIn, zoomOut: ZoomOut,
  end: ArrowDownToLine, filePlus: FilePlus2, attach: Paperclip, saveAll: SaveAll, folder: Folder, folderOpen: FolderOpen,
  pin: Pin, unpin: PinOff,
};

export type IconName = keyof typeof icons;

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  const Glyph = icons[name];
  return <Glyph aria-hidden="true" focusable="false" size={16} strokeWidth={1.75} className={`shrink-0 ${className}`} />;
}

export function ActionLabel({ icon, label, showLabel = false, busy, shortcutAction }: { icon: IconName; label: string; showLabel?: boolean; busy?: boolean; shortcutAction?: ActionId }) {
  return <span title={label} aria-busy={busy || undefined} data-shortcut-action={shortcutAction} data-icon-action={showLabel ? undefined : ""} className="inline-flex items-center justify-center gap-2 align-middle">
    {busy ? <RunningIndicator compact decorative /> : <Icon name={icon} />}<span className={showLabel ? "" : "sr-only"}>{label}</span>
  </span>;
}
