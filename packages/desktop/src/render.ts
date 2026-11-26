import { ACTION_LABEL, type View } from "./view.js";

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function renderView(view: View): string {
  const buttons = view.actions
    .map((action) => `<button type="button" data-action="${action}">${escapeHtml(ACTION_LABEL[action])}</button>`)
    .join("");
  const spinner = view.tone === "busy" ? '<div class="spinner" aria-hidden="true"></div>' : "";
  const actions = buttons === "" ? "" : `<div class="actions">${buttons}</div>`;
  return `<main class="${view.tone}">${spinner}<h1>${escapeHtml(view.title)}</h1><p>${escapeHtml(view.message)}</p>${actions}</main>`;
}
