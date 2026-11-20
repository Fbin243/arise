import { expect, test } from "bun:test";
import { expandAnswers, parseQuestions } from "./questions.js";

const BODY = [
  "1. Which database?",
  "A. Postgres",
  "B. SQLite",
  "Recommended: B",
  "2. Need auth",
  "more detail here",
  "Recommended: yes",
].join("\n");

test("parses numbered questions with options and the recommended answer", () => {
  const questions = parseQuestions(BODY);
  expect(questions).toHaveLength(2);
  expect(questions[0]).toEqual({
    number: 1,
    text: "Which database?",
    options: [
      { key: "A", label: "Postgres" },
      { key: "B", label: "SQLite" },
    ],
    recommended: "B",
  });
  expect(questions[1]).toMatchObject({ number: 2, text: "Need auth more detail here", options: [], recommended: "yes" });
});

test("expands short answers and keeps free text unchanged", () => {
  const questions = parseQuestions(BODY);
  expect(expandAnswers(questions, "1A; 2=custom")).toBe("1. Which database? -> Postgres\n2. Need auth more detail here -> custom");
  expect(expandAnswers(questions, "1B")).toContain("-> SQLite");
  expect(expandAnswers(questions, "1A")).toContain("2. Need auth more detail here -> yes");
  expect(expandAnswers(questions, "just do it")).toBe("just do it");
  expect(expandAnswers([], "1A")).toBe("1A");
});
