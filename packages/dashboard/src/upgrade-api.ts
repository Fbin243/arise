import { type ApiClient, type Data, unwrap } from "@arise/client";
import { http } from "./api";

type Routes = ApiClient["api"]["upgrade"];
export type UpgradeVersions = Data<Routes["versions"]["$get"]>;
export type UpgradeInspection = Data<Routes["inspect"]["$post"]>;
export type UpgradeOperation = Data<Routes["operations"][":id"]["$get"]>;
export type UpgradeChannel = UpgradeInspection["channel"];
type ApplyBody = Parameters<Routes["apply"]["$post"]>[0]["json"];

export const upgradeApi = {
  versions: (channel: UpgradeChannel, refresh = false) =>
    unwrap(http().api.upgrade.versions.$get({ query: { channel, refresh: refresh ? "true" : "false" } })),
  preferences: () => unwrap(http().api.upgrade.preferences.$get()),
  setPreferences: (automaticChecks: boolean) => unwrap(http().api.upgrade.preferences.$put({ json: { automaticChecks } })),
  inspect: (target: string, channel: UpgradeChannel, newerOnly?: true) =>
    unwrap(http().api.upgrade.inspect.$post({ json: { target, channel, ...(newerOnly && { newerOnly }) } })),
  apply: (json: ApplyBody) => unwrap(http().api.upgrade.apply.$post({ json })),
  operation: (id: string, signal?: AbortSignal) =>
    unwrap(http().api.upgrade.operations[":id"].$get({ param: { id } }, { init: { signal } })),
  cancel: (id: string) => unwrap(http().api.upgrade.operations[":id"].cancel.$post({ param: { id }, json: {} })),
};
