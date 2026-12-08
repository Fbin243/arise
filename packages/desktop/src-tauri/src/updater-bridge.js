if (window === window.top) {
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  Object.defineProperty(window, "__ARISE_SESSION__", {
    value: Object.freeze({ reconnect: () => invoke("reconnect") }),
  });
  Object.defineProperty(window, "__ARISE_UPDATER__", {
    value: Object.freeze({
      protocol: 1,
      status: () => invoke("updater_status"),
      review: (tag) => invoke("updater_review", { tag: tag ?? null }),
      download: (reviewId) => invoke("updater_download", { reviewId }),
      cancel: () => invoke("updater_cancel"),
      install: (reviewId, confirmed) => invoke("updater_install", { reviewId, confirmed }),
    }),
  });
}
