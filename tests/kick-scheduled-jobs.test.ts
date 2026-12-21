import { describe, expect, it } from "vitest";
import { taskForHour } from "../netlify/functions/kick-scheduled-jobs.mjs";

describe("backup timer for the scheduled jobs", () => {
  it("starts the emails at 06, 09 and 12 UTC, the import on other even hours, nothing otherwise", () => {
    expect([6, 9, 12].map(taskForHour)).toEqual(["digest", "digest", "digest"]);
    expect([0, 2, 4, 8, 10, 14, 22].map(taskForHour)).toEqual(Array(7).fill("sync"));
    expect([1, 3, 7, 11, 13, 23].map(taskForHour)).toEqual(Array(6).fill(null));
  });
});
