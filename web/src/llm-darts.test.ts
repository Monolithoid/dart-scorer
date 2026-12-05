import { replacing } from "./llm-darts";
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

describe("replacing", () => {
  const at = (x: number, y: number) => ({ tip: { x, y } });
  const detected = [at(0, -60), at(60, 0), at(0, 60)];

  it("keeps a detected tip already in the zone read", () => {
    const read = [at(0, -135), at(135, 0), at(-135, 0)].map((d) => ({ ...d, origin: "llm-zone" as const }));
    const { darts } = replacing([at(0, -140), ...detected.slice(1)], read);

    expect(darts[0]).toEqual({ ...at(0, -140), origin: "detected" });
    expect(darts[2]).toEqual(read[2]);
  });

  it("doubts the order when the positions pair the darts otherwise", () => {
    const read = detected.map((d) => ({ ...d, origin: "llm" as const }));

    expect(replacing(detected, read).doubtful).toBe(false);
    expect(replacing(detected, [read[1], read[0], read[2]]).doubtful).toBe(true);
  });
});
