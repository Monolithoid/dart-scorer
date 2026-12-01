import { describe, expect, it } from "vitest";
import { describeReading } from "./second-opinion";

const usage = { model: "m", effort: "", seconds: 4.2, input_tokens: 900, output_tokens: 60 };

describe("describeReading", () => {
  it("names each dart", () => {
    const darts = [
      { ring: "triple" as const, sector: 14, points: 42 },
      { ring: "bull" as const, sector: null, points: 50 },
    ];
    expect(describeReading({ ...usage, darts }, "14:03:12")).toBe(
      "LLM reads on the 14:03:12 image: T14 · Bull (m, 4.2 s, 900 + 60 tokens)",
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
