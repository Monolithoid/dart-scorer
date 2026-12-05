/** The darts of a game, made from what the LLM reads on the board. */

import { RADIUS, scoreAt, SECTOR_DEGREES, SECTORS, type Score } from "./board";
import type { Dart } from "./games/match";
import type { Point } from "./homography";
import type { RecordedDart } from "./recorder";
import { viewToBoard } from "./view";

export interface ReadDart extends Score {
  /** Positions in view pixels; null when not asked for, or unusable. */
  tip: Point | null;
  tail: Point | null;
}

/** Middle of the zone of a score, in board millimetres; null for a miss. */
export function zoneCentre({ ring, sector }: Score): Point | null {
  if (ring === "miss") return null;
  if (ring === "bull") return { x: 0, y: 0 };
  if (ring === "outer-bull") return { x: 0, y: -(RADIUS.bull + RADIUS.outerBull) / 2 };
  const radius = {
    triple: (RADIUS.tripleInner + RADIUS.tripleOuter) / 2,
    double: (RADIUS.doubleInner + RADIUS.doubleOuter) / 2,
    // The outer single, the larger of the two.
    single: (RADIUS.tripleOuter + RADIUS.doubleInner) / 2,
  }[ring];
  const angle = (SECTORS.findIndex((s) => s === sector) * SECTOR_DEGREES * Math.PI) / 180;
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
}

/** Whether the tip read lies in the zone of the score read. */
export function tipAgrees({ tip, ring, sector }: ReadDart): boolean {
  if (!tip) return false;
  const { x, y } = viewToBoard(tip);
  const there = scoreAt(x, y);
  return there.ring === ring && there.sector === sector;
}

/**
 * The dart to enter: at the tip read if it gives the score read, otherwise in the
 * middle of the zone. The score read prevails over the position.
 */
export function enteredDart(read: ReadDart): Dart {
  if (read.ring === "miss") return { tip: null };
  return { tip: tipAgrees(read) ? viewToBoard(read.tip!) : zoneCentre(read) };
}

const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/**
 * The three darts of a detected volley once read: the n-th read replaces the n-th
 * detected. A detected tip already in the zone read is kept, being closer to the
 * dart than the middle of that zone.
 * @returns the darts, and whether their positions suggest another pairing, which
 *   puts the order in doubt.
 */
export function replacing(
  detected: readonly Dart[],
  read: readonly RecordedDart[],
): { darts: RecordedDart[]; doubtful: boolean } {
  const darts = read.map((dart, i): RecordedDart => {
    const { tip } = detected[i];
    if (dart.origin !== "llm-zone" || !tip || !dart.tip) return dart;
    const [there, said] = [scoreAt(tip.x, tip.y), scoreAt(dart.tip.x, dart.tip.y)];
    return there.ring === said.ring && there.sector === said.sector
      ? { tip, origin: "detected" }
      : dart;
  });
  const apart = (order: number[]) =>
    order.reduce((sum, from, to) => {
      const [a, b] = [read[from].tip, detected[to].tip];
      return sum + (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);
    }, 0);
  const asListed = apart(ORDERS[0]);
  return { darts, doubtful: ORDERS.some((order) => apart(order) < asListed - 1e-6) };
}

/** Draws on the view each dart as the LLM places it: a line from tip to back. */
export function drawReadDarts(
  context: CanvasRenderingContext2D,
  darts: readonly ReadDart[],
): void {
  context.save();
  context.strokeStyle = context.fillStyle = "#39ff14";
  context.lineWidth = 2;
  for (const { tip, tail } of darts) {
    if (tip && tail) {
      context.beginPath();
      context.moveTo(tip.x, tip.y);
      context.lineTo(tail.x, tail.y);
      context.stroke();
    }
    if (tip) {
      context.beginPath();
      context.arc(tip.x, tip.y, 4, 0, 2 * Math.PI);
      context.fill();
    }
  }
  context.restore();
}
