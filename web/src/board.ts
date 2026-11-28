/**
 * Dartboard geometry. Coordinates are in millimetres from the centre of the
 * bull, x to the right and y downwards (as in an image), 20 at the top.
 */

/** Outer radius of each ring, in millimetres. */
export const RADIUS = {
  bull: 6.35,
  outerBull: 15.9,
  tripleInner: 99,
  tripleOuter: 107,
  doubleInner: 162,
  doubleOuter: 170,
} as const;

/** Sector numbers, clockwise from the top. */
export const SECTORS = [
  20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
] as const;

export const SECTOR_DEGREES = 360 / SECTORS.length;

export type Ring = "bull" | "outer-bull" | "single" | "triple" | "double" | "miss";

export interface Score {
  ring: Ring;
  /** Sector number; null for the bull, the outer bull and a miss. */
  sector: number | null;
  points: number;
}

/**
 * Score of a dart whose tip is at (x, y). A real tip never sits exactly on a
 * wire, so which side wins there is not guaranteed (rounding).
 * Throws on a non-finite position, which means the caller's mapping failed.
 */
export function scoreAt(x: number, y: number): Score {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new RangeError(`Invalid tip position: (${x}, ${y})`);
  }
  const radius = Math.hypot(x, y);

  if (radius <= RADIUS.bull) return { ring: "bull", sector: null, points: 50 };
  if (radius <= RADIUS.outerBull) return { ring: "outer-bull", sector: null, points: 25 };
  if (radius > RADIUS.doubleOuter) return { ring: "miss", sector: null, points: 0 };

  const sector = sectorAt(x, y);
  if (radius >= RADIUS.tripleInner && radius <= RADIUS.tripleOuter) {
    return { ring: "triple", sector, points: 3 * sector };
  }
  if (radius >= RADIUS.doubleInner) return { ring: "double", sector, points: 2 * sector };
  return { ring: "single", sector, points: sector };
}

/** Sector number in the direction of (x, y). Meaningless at the centre itself. */
export function sectorAt(x: number, y: number): number {
  // Clockwise angle from the top, in degrees, within [0, 360).
  const angle = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
  // The 20 is centred on the top, so it starts half a sector before it.
  const index = Math.floor((angle + SECTOR_DEGREES / 2) / SECTOR_DEGREES) % SECTORS.length;
  return SECTORS[index];
}
