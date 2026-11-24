interface BootLog {
  info(fields: { path: string }, message: string): void;
  error(fields: { err: string }, message: string): void;
}

export function initializeService<T>(create: (onBackup: (path: string) => void) => T, log: BootLog): T {
  try {
    return create((path) => log.info({ path }, "database backup created before migration"));
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : String(error) }, "service startup refused");
    throw error;
  }
}
