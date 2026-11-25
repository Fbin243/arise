import { describe, expect, it } from "bun:test";
import { formatDateTime, formatSchedule, formatTime, timeOptions } from "./time";

const AFTERNOON = new Date(2026, 0, 5, 15, 4, 9).getTime();

describe("time formatting", () => {
  it("maps formats to hour cycle options", () => {
    expect(timeOptions("12h")).toEqual({ hour12: true });
    expect(timeOptions("24h")).toEqual({ hour12: false });
    expect(timeOptions("auto")).toEqual({});
  });

  it("renders the 24 hour clock and the 12 hour clock differently", () => {
    expect(formatTime(AFTERNOON, "24h")).toContain("15");
    expect(formatTime(AFTERNOON, "12h")).not.toContain("15");
    expect(formatTime(AFTERNOON, "12h")).toBe(new Date(AFTERNOON).toLocaleTimeString(undefined, { hour12: true }));
  });

  it("includes the year in schedules and the date in date times", () => {
    expect(formatSchedule(AFTERNOON, "24h")).toContain("2026");
    expect(formatSchedule(AFTERNOON, "24h")).toContain("15");
    expect(formatDateTime(AFTERNOON, "24h")).toContain("2026");
    expect(formatDateTime(AFTERNOON, "24h")).toContain("15");
  });

  it("defaults to the stored time format", () => {
    expect(formatTime(AFTERNOON)).toBe(formatTime(AFTERNOON, "auto"));
    expect(formatDateTime(AFTERNOON)).toBe(formatDateTime(AFTERNOON, "auto"));
    expect(formatSchedule(AFTERNOON)).toBe(formatSchedule(AFTERNOON, "auto"));
  });
});
