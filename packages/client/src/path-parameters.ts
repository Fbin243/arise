function encodeParameters(input: unknown): unknown {
  if (typeof input !== "object" || input === null || !("param" in input)) return input;
  const parameters = input.param;
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) return input;
  const param = Object.fromEntries(
    Object.entries(parameters).map(([key, value]: [string, unknown]) => {
      if (typeof value !== "string") throw new Error("URL parameters must be strings");
      if (value.length === 0 || value === "." || value === "..") throw new Error("URL parameters must be exact nonempty identifiers");
      return [key, encodeURIComponent(value)];
    }),
  );
  return { ...input, param };
}

export function withEncodedParameters<Client extends object>(client: Client): Client {
  return new Proxy(client, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value === "function" || (typeof value === "object" && value !== null)) return withEncodedParameters(value);
      return value;
    },
    apply(target, receiver: unknown, args: unknown[]): unknown {
      const [input, ...rest] = args;
      if (typeof target !== "function") throw new Error("Invalid client operation");
      return Reflect.apply(target, receiver, [encodeParameters(input), ...rest]);
    },
  });
}
