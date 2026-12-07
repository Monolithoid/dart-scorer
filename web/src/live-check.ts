/** What the successive realignments of a live camera say about the calibration. */

import { calibrate } from "./calibration";
import { applyHomography, type Point } from "./homography";
import { MIN_FIT, realign, type Realignment } from "./realign";
import type { Pixels } from "./rectify";

/** Successive checks that must agree before the calibration is said to be good. */
const CHECKS = 3;
/** Largest disagreement with the board of a calibration said to be good. */
const MAX_SHIFT_MM = 3;

export type LiveState =
  /** The calibration fits, and has for a while. */
  | "ok"
  | "checking"
  /** The calibration is to be replaced by the one just found. */
  | "moved"
  /** The board is found, but the calibration does not fit it well enough. */
  | "poor"
  /** The board is not where the calibration expects it. */
  | "lost";

/**
 * The board in a live image: where it was last, else where the player
 * calibrated. Found back there, the calibration is always to be replaced.
 */
export function locate(
  frame: Pixels,
  { clicks, home }: { clicks: readonly Point[]; home?: readonly Point[] },
  rim: readonly number[],
): Realignment | null {
  // The camera has usually not moved: the wide searches only when needed.
  const near = realign(frame, clicks, rim, false) ?? realign(frame, clicks, rim);
  if (near || !home) return near;
  const back = realign(frame, home, rim);
  return back && { ...back, better: true };
}

/**
 * The board whose bull the player says is at `bull`, in camera pixels: its size
 * and slant are taken from where it was last, else from where it was calibrated.
 */
export function locateAt(
  frame: Pixels,
  { clicks, home }: { clicks: readonly Point[]; home?: readonly Point[] },
  rim: readonly number[],
  bull: Point,
): Realignment | null {
  for (const shape of home ? [clicks, home] : [clicks]) {
    const centre = applyHomography(calibrate(shape), { x: 0, y: 0 });
    const moved = shape.map(({ x, y }) => ({
      x: x + bull.x - centre.x,
      y: y + bull.y - centre.y,
    }));
    const found = realign(frame, moved, rim);
    if (found) return { ...found, better: true };
  }
  return null;
}

export class LiveCheck {
  private fitting = 0;

  reset(): void {
    this.fitting = 0;
  }

  see(found: Realignment | null): LiveState {
    const fits =
      found !== null &&
      !found.better &&
      found.fitBefore >= MIN_FIT &&
      found.shiftMm <= MAX_SHIFT_MM;
    this.fitting = fits ? this.fitting + 1 : 0;
    if (!found) return "lost";
    if (found.better) return "moved";
    if (!fits) return "poor";
    return this.fitting >= CHECKS ? "ok" : "checking";
  }
}
