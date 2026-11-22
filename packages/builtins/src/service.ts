import type { AriseClient, Channel, ClientPart } from "@arise/sdk";

export interface ServiceHandle {
  stop(): Promise<void>;
  channels?: readonly Channel[];
}

export interface BuiltinService {
  requires: readonly ClientPart[];
  start(client: AriseClient, config: unknown): Promise<ServiceHandle>;
}
