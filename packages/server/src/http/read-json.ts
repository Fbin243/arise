export async function readJsonRecord(input: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await input;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch (error) {
    void error;
    return {};
  }
}
