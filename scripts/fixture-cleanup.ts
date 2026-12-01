type Result<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function withFixtureCleanup<T>(work: () => Promise<T>, cleanup: () => Promise<void>): Promise<T> {
  const primary = await settle(work);
  const finished = await settle(cleanup);
  if (!primary.ok && !finished.ok) {
    throw new AggregateError([primary.error, finished.error], "fixture work and cleanup failed", { cause: primary.error });
  }
  if (!primary.ok) throw primary.error;
  if (!finished.ok) throw finished.error;
  return primary.value;
}
