import { createContext } from "react";

export const QuestComposerRequest = createContext<(() => void) | null>(null);
