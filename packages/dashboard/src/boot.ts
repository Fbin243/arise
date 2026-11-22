import { appearanceOf, applyAppearance } from "./appearance";
import { getSettings, subscribeSettings } from "./settings-store";

const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function startAppearance(): void {
  const media = window.matchMedia(LIGHT_QUERY);
  const apply = () => applyAppearance(document.documentElement, appearanceOf(getSettings(), media.matches));
  apply();
  subscribeSettings(apply);
  media.addEventListener("change", apply);
}
