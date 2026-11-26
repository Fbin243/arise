import { safeWebUrl } from "./provider-form";

export function reserveSignInWindow(): Window | null {
  if ("__ARISE_DESKTOP__" in window) return null;
  let popup: Window | null = null;
  try {
    popup = window.open("about:blank", "_blank");
    if (popup) {
      popup.opener = null;
      popup.document.title = "Connecting to provider…";
      if (popup.document.body) popup.document.body.textContent = "Preparing your secure sign-in page…";
    }
    return popup;
  } catch {
    popup?.close();
    return null;
  }
}

export function openSignInWindow(url: string | undefined, popup: Window | null): boolean {
  const safe = safeWebUrl(url);
  if (!safe) {
    popup?.close();
    return false;
  }
  if ("__ARISE_DESKTOP__" in window) {
    const link = document.createElement("a");
    link.href = safe;
    link.target = "_self";
    link.click();
    return true;
  }
  if (!popup || popup.closed) return false;
  try {
    popup.location.replace(safe);
    return true;
  } catch {
    popup.close();
    return false;
  }
}
