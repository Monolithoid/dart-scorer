import { describe, expect, it } from "vitest";

import { LiveCheck } from "./live-check";
import type { Realignment } from "./realign";

const fitting: Realignment = {
  clicks: [],
  shiftMm: 0.5,
  match: 0.9,
  fit: 0.85,
  fitBefore: 0.85,
  better: false,
  likeness: 0.9,
};

describe("LiveCheck", () => {
  it("says ok only after several checks agree", () => {
    const check = new LiveCheck();

    expect([1, 2, 3, 4].map(() => check.see(fitting))).toEqual(["checking", "checking", "ok", "ok"]);
  });

  it.each([
    ["lost", null],
    ["moved", { ...fitting, better: true }],
    ["poor", { ...fitting, fitBefore: 0.4 }],
    ["poor", { ...fitting, shiftMm: 8 }],
  ] as const)("starts counting again after %s", (state, found) => {
    const check = new LiveCheck();
    for (let i = 0; i < 3; i++) check.see(fitting);

    expect(check.see(found)).toBe(state);
    expect(check.see(fitting)).toBe("checking");
  });

  it("forgets on reset", () => {
    const check = new LiveCheck();
    for (let i = 0; i < 3; i++) check.see(fitting);
    check.reset();

    expect(check.see(fitting)).toBe("checking");
  });
});
