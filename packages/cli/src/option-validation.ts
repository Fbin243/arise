import { type ArgsDef, type CommandDef, parseArgs, type Resolvable, type SubCommandsDef } from "citty";
import { type ParseArgsConfig, parseArgs as parseTokens } from "node:util";
import { CliError } from "./output.js";

type Options = NonNullable<ParseArgsConfig["options"]>;

interface NamedDispatch {
  command: object;
  select: (prompt: string | undefined, rawArgs: string[]) => SubCommandsDef[string] | undefined;
}

function aliases(value: string | string[] | undefined): string[] {
  return typeof value === "string" ? [value] : (value ?? []);
}

function resolveDefinition<T>(value: Resolvable<T> | undefined): T | Promise<T> | undefined {
  return typeof value === "function" ? (value as () => T | Promise<T>)() : value;
}

function optionDefinitions(args: ArgsDef): Options {
  const options: Options = {};
  for (const [name, def] of Object.entries(args)) {
    if (def.type === "positional") continue;
    const camel = name.replace(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase());
    const kebab = name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
    const type = def.type === "boolean" ? "boolean" : "string";
    const explicit = "alias" in def ? aliases(def.alias) : [];
    for (const key of [name, camel, kebab, ...explicit]) {
      options[key] = { type, ...(key.length === 1 ? { short: key } : {}) };
    }
  }
  return options;
}

function unknownOption(name: string): never {
  throw new CliError("INVALID_ARGUMENT", `Unknown option: ${name}`);
}

function validateOptions(args: string[], options: Options): void {
  const terminator = args.indexOf("--");
  const tokens = args.slice(0, terminator < 0 ? args.length : terminator).filter((arg) => {
    if (!arg.startsWith("--no-")) return true;
    const name = arg.split("=", 1)[0] ?? arg;
    if (options[name.slice(5)]?.type !== "boolean") unknownOption(name);
    return false;
  });
  const parsed = parseTokens({ args: tokens, options, allowPositionals: true, strict: false, tokens: true });
  for (const token of parsed.tokens) {
    if (token.kind === "option" && !Object.hasOwn(options, token.name)) unknownOption(token.rawName);
  }
}

function subCommandIndex(args: string[], options: Options): number {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === undefined || arg === "--") break;
    if (!arg.startsWith("-")) return index;
    if (!arg.includes("=") && options[arg.replace(/^-{1,2}/u, "")]?.type === "string") index++;
  }
  return -1;
}

async function findSubCommand(commands: SubCommandsDef, name: string): Promise<CommandDef | undefined> {
  if (Object.hasOwn(commands, name)) return resolveDefinition(commands[name]);
  for (const definition of Object.values(commands)) {
    const command = await resolveDefinition(definition);
    const meta = await resolveDefinition(command?.meta);
    if (aliases(meta?.alias).includes(name)) return command;
  }
  return undefined;
}

export async function validateCommandOptions(command: CommandDef, rawArgs: string[], named: NamedDispatch): Promise<void> {
  const args = (await resolveDefinition(command.args)) ?? {};
  const options = optionDefinitions(args);
  if (command === named.command) {
    const parsed = parseArgs(rawArgs, { ...args, prompt: { type: "positional", required: false } });
    const child = await resolveDefinition(named.select(parsed._[0], rawArgs));
    if (child !== undefined) {
      validateOptions(rawArgs.slice(0, 1), options);
      await validateCommandOptions(child, rawArgs.slice(1), named);
      return;
    }
  }
  const commands = await resolveDefinition(command.subCommands);
  const index = commands === undefined ? -1 : subCommandIndex(rawArgs, options);
  const name = rawArgs[index];
  if (commands !== undefined && name !== undefined) {
    validateOptions(rawArgs.slice(0, index), options);
    const child = await findSubCommand(commands, name);
    if (child !== undefined) {
      await validateCommandOptions(child, rawArgs.slice(index + 1), named);
      return;
    }
  }
  validateOptions(rawArgs, options);
}
