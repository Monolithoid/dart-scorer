import { describe, expect, it } from "vitest";
import { describeReading } from "./llm-reading";

const usage = { model: "m", effort: "", seconds: 4.2, input_tokens: 900, output_tokens: 60 };
const unplaced = { tip: null, tail: null };

describe("describeReading", () => {
  it("names each dart", () => {
    const darts = [
      { ring: "triple" as const, sector: 14, points: 42, ...unplaced },
      { ring: "bull" as const, sector: null, points: 50, ...unplaced },
    ];
    expect(describeReading({ ...usage, darts }, "14:03:12")).toBe(
      "LLM reads on the 14:03:12 image: T14 · Bull (m, 4.2 s, 900 + 60 tokens).",
    );
  });

  it("counts the tips that agree with the scores", () => {
    const centre = { x: 400, y: 400 };
    const darts = [
      { ring: "bull" as const, sector: null, points: 50, tip: centre, tail: null },
      { ring: "single" as const, sector: 5, points: 5, tip: centre, tail: null },
    ];
    expect(describeReading({ ...usage, darts }, "14:03:12")).toContain(
      "Tips inside the zone read: 1 of 2.",
    );
  });

  it("names the effort asked for", () => {
    expect(describeReading({ ...usage, effort: "low", darts: [] }, "14:03:12")).toContain(
      "(m, effort low, 4.2 s",
    );
  });

  it("says when it sees none", () => {
    expect(describeReading({ ...usage, darts: [] }, "14:03:12")).toContain(": no dart (");
  });
});
