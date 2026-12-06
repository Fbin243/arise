import type { ArgDef, ArgsDef, CommandDef, Resolvable, SubCommandsDef } from "citty";
import { type ParseArgsConfig, parseArgs as parseTokens } from "node:util";
import { CliError } from "./output.js";

interface ValueRule {
  rejectOptionLikeValue?: boolean;
  validateValue?: (value: string) => void;
}

type Option = NonNullable<ParseArgsConfig["options"]>[string] & ValueRule;
type Options = Record<string, Option>;

interface NamedDispatch {
  command: object;
  children: SubCommandsDef;
}

function aliases(value: string | string[] | undefined): string[] {
  return typeof value === "string" ? [value] : (value ?? []);
}

function resolveDefinition<T>(value: Resolvable<T> | undefined): T | Promise<T> | undefined {
  return typeof value === "function" ? (value as () => T | Promise<T>)() : value;
}

function optionDefinitions(args: Record<string, ArgDef & ValueRule>): Options {
  const options: Options = {};
  for (const [name, def] of Object.entries(args)) {
    if (def.type === "positional") continue;
    const camel = name.replace(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase());
    const kebab = name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
    const type = def.type === "boolean" ? "boolean" : "string";
    const explicit = "alias" in def ? aliases(def.alias) : [];
    const rejectOptionLikeValue = def.type === "enum" || def.rejectOptionLikeValue === true;
    const valueRule = def.validateValue === undefined ? {} : { validateValue: def.validateValue };
    for (const key of [name, camel, kebab, ...explicit]) {
      options[key] = {
        type,
        ...(key.length === 1 ? { short: key } : {}),
        rejectOptionLikeValue,
        ...valueRule,
      };
    }
  }
  return options;
}

function unknownOption(name: string): never {
  const option = name.split("=", 1)[0] ?? name;
  throw new CliError("INVALID_ARGUMENT", `Unknown option: ${option}`);
}

function beforeTerminator(args: string[]): string[] {
  const terminator = args.indexOf("--");
  return terminator < 0 ? args : args.slice(0, terminator);
}

function optionTokens(args: string[], options: Options) {
  const retained = beforeTerminator(args)
    .map((arg, index) => ({ arg, index }))
    .filter(({ arg }) => !arg.startsWith("--no-"));
  const parsed = parseTokens({
    args: retained.map(({ arg }) => arg),
    options,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  return parsed.tokens.map((token) => ({ ...token, index: retained[token.index]?.index ?? token.index }));
}

function isHelpFlag(arg: string | undefined): boolean {
  return arg === "--help" || arg === "-h";
}

export function hasHelpFlag(args: string[]): boolean {
  const first = args.find((arg) => arg === "--" || isHelpFlag(arg));
  return isHelpFlag(first);
}

function validateNegations(args: string[], options: Options): void {
  for (const arg of beforeTerminator(args)) {
    if (!arg.startsWith("--no-")) continue;
    const name = arg.split("=", 1)[0] ?? arg;
    if (options[name.slice(5)]?.type !== "boolean") unknownOption(name);
  }
}

function validateSeparateValue(value: string, name: string, options: Options): void {
  if (!value.startsWith("-") || value === "-" || Number.isFinite(Number(value))) return;
  for (const token of optionTokens([value], options)) {
    if (token.kind === "option" && !Object.hasOwn(options, token.name) && !isHelpFlag(value)) unknownOption(token.rawName);
  }
  throw new CliError("INVALID_ARGUMENT", `Missing value for ${name}`);
}

function validateOptions(args: string[], options: Options): void {
  validateNegations(args, options);
  for (const token of optionTokens(args, options)) {
    if (token.kind !== "option") continue;
    if (isHelpFlag(args[token.index])) continue;
    if (!Object.hasOwn(options, token.name)) unknownOption(token.rawName);
    const option = options[token.name];
    if (option?.type !== "string") continue;
    if (token.value === undefined) throw new CliError("INVALID_ARGUMENT", `Missing value for ${token.rawName}`);
    if (token.inlineValue === false && option.rejectOptionLikeValue) validateSeparateValue(token.value, token.rawName, options);
    option.validateValue?.(token.value);
  }
}

export async function resolveNamedInvocation(rawArgs: string[], args: Resolvable<ArgsDef> | undefined, children: SubCommandsDef) {
  const options = optionDefinitions((await resolveDefinition(args)) ?? {});
  const prompt = optionTokens(rawArgs, options).find((token) => token.kind === "positional");
  if (prompt === undefined || !Object.hasOwn(children, prompt.value)) return;
  const child = await resolveDefinition(children[prompt.value]);
  if (child === undefined) return;
  return { child, index: prompt.index };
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
    const invocation = await resolveNamedInvocation(rawArgs, args, named.children);
    if (invocation !== undefined) {
      validateOptions(rawArgs.slice(0, invocation.index), options);
      await validateCommandOptions(invocation.child, rawArgs.slice(invocation.index + 1), named);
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
