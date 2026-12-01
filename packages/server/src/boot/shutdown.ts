import { SHUTDOWN_GRACE_MS } from "../app/quest-service.js";

export const SHUTDOWN_BUDGET_MS = SHUTDOWN_GRACE_MS + 5000;

export async function stopWithin(stop: () => Promise<void>, budgetMs: number = SHUTDOWN_BUDGET_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), budgetMs);
  });
  try {
    return await Promise.race([stop().then(() => true as const), expired]);
  } finally {
    clearTimeout(timer);
  }
}
