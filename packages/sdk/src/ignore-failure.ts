export function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function ignoreFailure(task: Promise<unknown>, report: (message: string) => void): Promise<void> {
  try {
    await task;
  } catch (error) {
    report(failureMessage(error));
  }
}

export async function fallbackValue<T>(task: Promise<T>, value: T, report: (message: string) => void): Promise<T> {
  try {
    return await task;
  } catch (error) {
    report(failureMessage(error));
    return value;
  }
}
