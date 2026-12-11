import { ACTION_LABEL, type View } from "./view.js";

const VISIBLE_STEPS = 6;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const MARK =
  '<svg viewBox="0 0 28 28" width="96" height="96" aria-hidden="true"><path d="M0.5 0.5 H21 L27.5 7 V27.5 H7 L0.5 21 Z" fill="#070b12" stroke="#5cc8f5"/><path d="M8 20 L14 7 L20 20 M10.6 15 H17.4" fill="none" stroke="#dbe7f2" stroke-width="1.6" stroke-linecap="square"/></svg>';

const BRAND = `<header>${MARK}</header>`;

const LOADER =
  '<svg class="sys-loader" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><polygon data-rune="outer" points="12,1.5 21.1,6.75 21.1,17.25 12,22.5 2.9,17.25 2.9,6.75" stroke-dasharray="9 5"/><polygon data-rune="inner" points="12,5.5 17.63,8.75 17.63,15.25 12,18.5 6.37,15.25 6.37,8.75" stroke-dasharray="4 3" stroke-width="1"/><polygon data-rune="core" points="12,9.5 14.5,12 12,14.5 9.5,12" fill="currentColor" stroke="none"/></svg>';

function stepsOf(view: View, steps: readonly string[]): string {
  const lines = (steps.length === 0 ? [view.message] : steps).slice(-VISIBLE_STEPS);
  const last = lines.length - 1;
  const items = lines
    .map((line, index) => {
      const loader = index === last && view.tone === "busy" ? LOADER : "";
      return `<li class="${index === last ? "now" : "done"}">${loader}<span>${escapeHtml(line)}</span></li>`;
    })
    .join("");
  return `<ol class="steps">${items}</ol>`;
}

function failureOf(view: View): string {
  const message = view.message === "" ? "" : `<p class="msg">${escapeHtml(view.message)}</p>`;
  return `<h1>${escapeHtml(view.title)}</h1>${message}`;
}

export function renderView(view: View, steps: readonly string[] = []): string {
  const buttons = view.actions
    .map((action) => `<button type="button" data-action="${action}">${escapeHtml(ACTION_LABEL[action])}</button>`)
    .join("");
  const actions = buttons === "" ? "" : `<div class="actions">${buttons}</div>`;
  const role = view.tone === "error" ? "alert" : "status";
  const content = view.tone === "error" ? failureOf(view) : stepsOf(view, steps);
  return `<main class="${view.tone}" role="${role}">${BRAND}${content}${actions}</main>`;
}
