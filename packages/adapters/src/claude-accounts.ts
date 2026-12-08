import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

interface State {
  accounts: Record<string, string>;
  sessions: Record<string, string>;
}

function strings(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((item) => typeof item === "string")
  );
}

function stateOf(value: unknown): State {
  if (
    typeof value !== "object" ||
    value === null ||
    !("accounts" in value) ||
    !("sessions" in value) ||
    !strings(value.accounts) ||
    !strings(value.sessions)
  )
    throw new Error("Invalid native account routing state");
  return { accounts: value.accounts, sessions: value.sessions };
}

export class ClaudeAccounts {
  private readonly state: State;
  private readonly file: string;
  readonly root: string;

  constructor(root: string) {
    this.root = join(root, "native-accounts");
    this.file = join(root, "native-accounts.json");
    this.state = existsSync(this.file) ? stateOf(JSON.parse(readFileSync(this.file, "utf8"))) : { accounts: {}, sessions: {} };
    for (const directory of Object.values(this.state.accounts)) this.validate(directory);
    const directories = Object.values(this.state.accounts);
    if (new Set(directories).size !== directories.length) throw new Error("Native account namespaces must be unique");
    if (Object.values(this.state.sessions).some((credential) => this.directory(credential) === undefined)) {
      throw new Error("Native session account is missing");
    }
  }

  bind(credential: string, directory: string): void {
    this.validate(directory);
    const previous = this.state.accounts[credential];
    if (previous !== undefined && previous !== directory) throw new Error("Native account identity cannot be changed");
    if (Object.entries(this.state.accounts).some(([id, existing]) => id !== credential && existing === directory)) {
      throw new Error("Native namespace already belongs to another account");
    }
    const accounts = { ...this.state.accounts, [credential]: directory };
    this.save({ ...this.state, accounts });
    this.state.accounts = accounts;
  }

  unbind(credential: string): void {
    if (this.directory(credential) === undefined) return;
    if (Object.values(this.state.sessions).includes(credential)) throw new Error("Native account still owns sessions");
    const accounts = { ...this.state.accounts };
    delete accounts[credential];
    this.save({ ...this.state, accounts });
    this.state.accounts = accounts;
  }

  directory(credential: string): string | undefined {
    return this.state.accounts[credential];
  }

  credential(session: string): string | undefined {
    return this.state.sessions[session];
  }

  sessions(): string[] {
    return Object.keys(this.state.sessions);
  }

  forget(session: string): void {
    delete this.state.sessions[session];
    this.save();
  }

  pin(session: string, credential: string): void {
    if (this.directory(credential) === undefined) throw new Error("Native account is not isolated");
    const previous = this.credential(session);
    if (previous !== undefined && previous !== credential) throw new Error("Native session account cannot be changed");
    if (previous !== undefined) return;
    this.state.sessions[session] = credential;
    this.save();
  }

  move(session: string, expected: string, credential: string): void {
    if (this.credential(session) !== expected) throw new Error("Native session account changed during transfer");
    if (this.directory(credential) === undefined) throw new Error("Native account is not isolated");
    const sessions = { ...this.state.sessions, [session]: credential };
    this.save({ ...this.state, sessions });
    this.state.sessions = sessions;
  }

  private validate(directory: string): void {
    const path = relative(this.root, directory);
    if (!/^[0-9a-f-]{36}\/claude$/.test(path)) throw new Error("Native account namespace is outside the owned account root");
  }

  private save(state = this.state): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
}
