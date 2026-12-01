import { describe, expect, it } from "vitest";
import { RADIUS, scoreAt, SECTORS, type Ring } from "./board";
import { enteredDart, tipAgrees, zoneCentre, type ReadDart } from "./llm-darts";
import { boardToView } from "./view";

const read = (ring: Ring, sector: number | null, tip = null as ReadDart["tip"]): ReadDart => ({
  ring,
  sector,
  points: 0,
  tip,
  tail: null,
});

describe("zoneCentre", () => {
  it("scores what it stands for", () => {
    const zones = [
      ...SECTORS.flatMap((sector) =>
        (["single", "double", "triple"] as const).map((ring) => read(ring, sector)),
      ),
      read("bull", null),
      read("outer-bull", null),
    ];
    for (const zone of zones) {
      const { x, y } = zoneCentre(zone)!;
      expect(scoreAt(x, y)).toMatchObject({ ring: zone.ring, sector: zone.sector });
    }
  });
});

describe("enteredDart", () => {
  const inTriple20 = { x: 0, y: -(RADIUS.tripleInner + 1) };

  it("keeps a tip that gives the score read", () => {
    const dart = read("triple", 20, boardToView(inTriple20));
    expect(tipAgrees(dart)).toBe(true);
    expect(enteredDart(dart).tip!.y).toBeCloseTo(inTriple20.y);
  });

  it("prefers the score to a tip elsewhere", () => {
    const dart = read("triple", 6, boardToView(inTriple20));
    expect(tipAgrees(dart)).toBe(false);
    expect(enteredDart(dart).tip).toEqual(zoneCentre(dart));
  });

  it("enters a miss without a position", () => {
    expect(enteredDart(read("miss", null, { x: 10, y: 10 }))).toEqual({ tip: null });
  });
});
