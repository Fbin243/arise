import { API_VERSION, type Module } from "@arise/sdk";
import { repoCommitAction, repoPushAction, repoRebaseAction } from "./actions.js";

export const repo: Module = {
  id: "repo",
  apiVersion: API_VERSION,
  description: "Git for quests that have a repository: commit, rebase and push actions",
  actions: [repoCommitAction, repoPushAction, repoRebaseAction],
};
