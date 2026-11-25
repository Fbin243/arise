async function settled(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch (error) {
    return void String(error);
  }
}

export class ReloadGate {
  private active = 0;
  private pending: Promise<void> | undefined;
  private drained: (() => void) | undefined;

  async enter(needsReload: () => boolean, reload: () => Promise<void>): Promise<() => void> {
    let reloaded = false;
    for (;;) {
      if (this.pending !== undefined) {
        await settled(this.pending);
        continue;
      }
      if (reloaded || !needsReload()) return this.admit();
      reloaded = true;
      await this.exclusive(reload);
    }
  }

  exclusive(reload: () => Promise<void>): Promise<void> {
    const previous = this.pending;
    const run = (async () => {
      if (previous !== undefined) await settled(previous);
      if (this.active > 0) {
        await new Promise<void>((resolve) => {
          this.drained = resolve;
        });
      }
      await reload();
    })();
    const tracked = run.finally(() => {
      if (this.pending === tracked) this.pending = undefined;
    });
    this.pending = tracked;
    return tracked;
  }

  private admit(): () => void {
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      if (this.active === 0) {
        this.drained?.();
        this.drained = undefined;
      }
    };
  }
}
