import { type ApiClient, type Data, unwrap } from "@arise/client";
import { http } from "./api";

type Routes = ApiClient["api"]["upgrade"];
export type UpgradeCheck = Data<Routes["check"]["$get"]>;
export type UpgradeInspection = Data<Routes["inspect"]["$post"]>;
export type UpgradeOperation = Data<Routes["operations"][":id"]["$get"]>;
export type UpgradeChannel = UpgradeInspection["channel"];
type ApplyBody = Parameters<Routes["apply"]["$post"]>[0]["json"];

export const upgradeApi = {
  check: (channel: UpgradeChannel, refresh = false) =>
    unwrap(http().api.upgrade.check.$get({ query: { channel, refresh: refresh ? "true" : "false" } })),
  inspect: (channel: UpgradeChannel) => unwrap(http().api.upgrade.inspect.$post({ json: { channel } })),
  apply: (json: ApplyBody) => unwrap(http().api.upgrade.apply.$post({ json })),
  operation: (id: string, signal?: AbortSignal) =>
    unwrap(http().api.upgrade.operations[":id"].$get({ param: { id } }, { init: { signal } })),
  cancel: (id: string) => unwrap(http().api.upgrade.operations[":id"].cancel.$post({ param: { id }, json: {} })),
};
