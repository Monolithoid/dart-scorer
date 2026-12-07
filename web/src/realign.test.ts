import { describe, expect, it } from "vitest";
import { RADIUS, SECTOR_DEGREES } from "./board";
import { calibrate, LANDMARKS } from "./calibration";
import { locate, locateAt } from "./live-check";
import { applyHomography, homographyFrom, type Point } from "./homography";
import { realign, rimOf } from "./realign";

const SIZE = 600;
/** The view of the camera that took the test image, slightly from the side. */
const CLICKS: Point[] = [
  { x: 310, y: 95 },
  { x: 505, y: 300 },
  { x: 295, y: 510 },
  { x: 100, y: 290 },
];

/** Colour of a board at (x, y) in millimetres, with marks around it. */
function boardColour({ x, y }: Point): [number, number, number] {
  const radius = Math.hypot(x, y);
  const degrees = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
  if (radius > 215) return [150, 120, 80];
  if (radius > RADIUS.doubleOuter) {
    // Marks unevenly spread, standing for the numbers.
    const mark = Math.sin(degrees / 7) + Math.sin(degrees / 17 + 1) + Math.sin(degrees / 37) > 0.4;
    return mark && radius > 176 && radius < 200 ? [190, 180, 140] : [20, 20, 20];
  }
  const dark = Math.floor(degrees / SECTOR_DEGREES + 0.5) % 2 === 0;
  const scoring =
    (radius >= RADIUS.tripleInner && radius <= RADIUS.tripleOuter) ||
    radius >= RADIUS.doubleInner;
  if (radius <= RADIUS.outerBull) return [40, 110, 60];
  if (scoring) return dark ? [170, 40, 30] : [40, 110, 60];
  return dark ? [20, 20, 20] : [180, 150, 90];
}

function photograph(clicks: readonly Point[]) {
  const toBoard = homographyFrom(
    clicks,
    LANDMARKS.map((l) => l.board),
  );
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Four samples per pixel, to smooth the edges.
      const colours = [0.25, 0.75].flatMap((dx) =>
        [0.25, 0.75].map((dy) => boardColour(applyHomography(toBoard, { x: x + dx, y: y + dy }))),
      );
      for (let c = 0; c < 3; c++) {
        data[(y * SIZE + x) * 4 + c] = colours.reduce((sum, colour) => sum + colour[c], 0) / 4;
      }
    }
  }
  return { data, width: SIZE, height: SIZE };
}

/** The clicks of a camera for which the board has moved, in millimetres. */
function disturbed(dx: number, dy: number, degrees: number): Point[] {
  const toCamera = calibrate(CLICKS);
  const radians = (degrees * Math.PI) / 180;
  return LANDMARKS.map(({ board: { x, y } }) =>
    applyHomography(toCamera, {
      x: Math.cos(radians) * x - Math.sin(radians) * y + dx,
      y: Math.sin(radians) * x + Math.cos(radians) * y + dy,
    }),
  );
}

/** Largest distance between two calibrations, in camera pixels (about 1 per mm). */
function distance(a: readonly Point[], b: readonly Point[]): number {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
}

describe("realign", () => {
  const frame = photograph(CLICKS);
  const rim = rimOf(frame, CLICKS)!;

  it.each([
    [8, -5, 0],
    [-25, 18, 5],
    [30, 30, -9],
  ])("finds the board again after a move of (%d, %d) mm and %d°", (dx, dy, degrees) => {
    const found = realign(frame, disturbed(dx, dy, degrees), rim)!;

    expect(distance(found.clicks, CLICKS)).toBeLessThan(1.5);
    expect(found.better).toBe(true);
    expect(found.shiftMm).toBeGreaterThan(5);
  });

  it("keeps a calibration that already fits", () => {
    const found = realign(frame, CLICKS, rim)!;

    expect(found.better).toBe(false);
    expect(found.shiftMm).toBeLessThan(1.5);
  });

  it("follows a very small move without searching", () => {
    const found = realign(frame, disturbed(3, -2, 0), rim, false)!;

    expect(distance(found.clicks, CLICKS)).toBeLessThan(1.5);
  });

  it("does not find a large move without searching", () => {
    expect(realign(frame, disturbed(30, 30, -9), rim, false)).toBeNull();
  });

  it("finds a lost board again where it was calibrated", () => {
    const lost = disturbed(0, 0, 90);

    expect(locate(frame, { clicks: lost }, rim)).toBeNull();
    const found = locate(frame, { clicks: lost, home: CLICKS }, rim)!;
    expect(distance(found.clicks, CLICKS)).toBeLessThan(1.5);
    expect(found.better).toBe(true);
  });

  it("finds a board far from its last place once its bull is pointed at", () => {
    const far = CLICKS.map(({ x, y }) => ({ x: x + 150, y: y - 80 }));
    const bull = applyHomography(calibrate(CLICKS), { x: 0, y: 0 });

    expect(locate(frame, { clicks: far }, rim)).toBeNull();
    const found = locateAt(frame, { clicks: far }, rim, { x: bull.x + 6, y: bull.y - 4 })!;
    expect(distance(found.clicks, CLICKS)).toBeLessThan(1.5);
  });

  // The sectors look the same every two: only the marks around tell.
  it.each([36, 90, 180])("refuses a board turned by %d°", (degrees) => {
    expect(realign(frame, disturbed(0, 0, degrees), rim)).toBeNull();
  });

  it("refuses an image without a board", () => {
    const blank = { data: new Uint8ClampedArray(SIZE * SIZE * 4).fill(128), width: SIZE, height: SIZE };

    expect(realign(blank, CLICKS, rim)).toBeNull();
  });
});

describe("rimOf", () => {
  it("is null when the number ring leaves the image", () => {
    const frame = { data: new Uint8ClampedArray(100 * 100 * 4), width: 100, height: 100 };

    expect(rimOf(frame, CLICKS)).toBeNull();
  });
});
