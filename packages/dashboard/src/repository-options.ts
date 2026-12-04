import type { Repo } from "./api";
import type { DropdownOption } from "./components/Dropdown";

export function repositoryOptions(emptyLabel: string, repos: readonly Repo[] = []): DropdownOption[] {
  const counts = new Map<string, number>();
  for (const { name } of repos) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [
    { value: "", label: emptyLabel },
    ...repos.map(({ id, name, path }) => ({
      value: id,
      label: counts.get(name) === 1 ? name : `${name} — ${path}`,
    })),
  ];
}
