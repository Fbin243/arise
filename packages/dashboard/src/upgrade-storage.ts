const OPERATION_KEY = "arise.upgrade.operation";

export function operationId(): string | null {
  try {
    const id = localStorage.getItem(OPERATION_KEY);
    return id !== null && /^[a-zA-Z0-9-]{3,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function saveOperation(id: string): string | null {
  try {
    localStorage.setItem(OPERATION_KEY, id);
    return null;
  } catch {
    return "Operation is being monitored, but browser storage is unavailable. Keep this page open and record the operation ID.";
  }
}

export function forgetOperation(id: string): string | null {
  try {
    if (localStorage.getItem(OPERATION_KEY) === id) localStorage.removeItem(OPERATION_KEY);
    return null;
  } catch {
    return "Could not clear the saved operation. It may reappear if you reload the dashboard.";
  }
}

export function onOperationChange(receive: (id: string | null) => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === OPERATION_KEY || event.key === null) receive(operationId());
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
