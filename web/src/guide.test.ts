import { describe, expect, it } from "vitest";

import { cue, type Situation } from "./guide";

const ready: Situation = {
  calibrated: true,
  drafting: false,
  over: false,
  canAdd: true,
  darts: 0,
  detector: "watching",
  justTaken: false,
  unseen: false,
  reading: false,
};

describe("cue", () => {
  it("asks for the next dart on a still, watched board", () => {
    expect(cue(ready)).toEqual({ throw: 1, text: "Throw dart 1" });
    expect(cue({ ...ready, darts: 2 }).throw).toBe(3);
  });

  it("asks for nothing in any other state", () => {
    const others: Partial<Situation>[] = [
      { calibrated: false },
      { drafting: true },
      { over: true },
      { canAdd: false },
      { darts: 3 },
      { justTaken: true },
      { reading: true },
      { detector: "unset" },
      { detector: "starting" },
      { detector: "moving" },
      { detector: "clearing" },
      { detector: "blocked" },
    ];
    for (const other of others) expect(cue({ ...ready, ...other }).throw).toBeNull();
  });

  it("asks to remove the darts even after a full volley", () => {
    expect(cue({ ...ready, detector: "clearing", canAdd: false }).text).toBe("Remove the darts");
  });

  it("says what to do when a movement gave no dart, keeping the same number", () => {
    const told = cue({ ...ready, darts: 1, unseen: true });
    expect(told.throw).toBe(2);
    expect(told.text).toContain("press Miss (M)");
  });
});
