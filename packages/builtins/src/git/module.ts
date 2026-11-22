import { API_VERSION, type Module } from "@arise/sdk";
import { repoCommitAction, repoDiffAction, repoPushAction, repoRebaseAction } from "./actions.js";

export const repo: Module = {
  id: "repo",
  apiVersion: API_VERSION,
  description: "Git for quests that have a repository: diff, commit, rebase and push actions",
  actions: [repoDiffAction, repoCommitAction, repoPushAction, repoRebaseAction],
};
