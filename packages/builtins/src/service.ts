import type { AriseClient, Channel } from "@arise/sdk";

export interface ServiceHandle {
  stop(): Promise<void>;
  channels?: readonly Channel[];
}

export type BuiltinService = (client: AriseClient, config: unknown) => Promise<ServiceHandle>;
