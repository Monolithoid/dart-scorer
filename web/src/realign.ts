/**
 * Realignment of a calibration after the camera has moved a little: the board
 * is looked for around its last known place, then the calibration is fitted to
 * the edges of the sectors and rings. The pattern of the board repeats every
 * two sectors, so the result is checked against the numbers around the board,
 * as seen at calibration. A large move needs new clicks.
 */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
import { calibrate, LANDMARKS } from "./calibration";
import {
  applyHomography,
  homographyFrom,
  solve,
  type Homography,
  type Point,
} from "./homography";
import type { Pixels } from "./rectify";

export interface Realignment {
  /** Corrected calibration clicks, in camera pixels. */
  clicks: Point[];
  /** Largest move of a calibration point, in millimetres on the board. */
  shiftMm: number;
  /** How much the image looks like a board there: correlation, at most 1. */
  match: number;
  /** Share of the edges found where the new calibration puts them. */
  fit: number;
  /** The same share for the calibration that was given. */
  fitBefore: number;
  /**
   * Whether the new calibration fits clearly better: otherwise the camera has
   * not moved enough to replace a calibration the player has checked.
   */
  better: boolean;
  /** Likeness of the numbers around the board to the reference, at most 1. */
  likeness: number;
}

/** Search range of the first stage: a move, a turn and a change of size. */
const MOVES_MM = range(-40, 40, 5);
const TURNS_DEGREES = range(-12, 12, 3);
const SIZES = [0.9, 0.95, 1, 1.05, 1.1];
/** Half-widths of the successive edge searches, in millimetres. */
const SEARCHES_MM = [6, 4, 3, 2, 2, 1.5];
const STEP_MM = 0.5;
/** Weakest colour change taken for an edge, between two points 2 mm apart. */
const MIN_EDGE = 10;
/** An edge this close to its expected place fits, in millimetres. */
const FIT_MM = 1.5;
/** Below these, the result is not trusted. */
const MIN_MATCH = 0.6;
const MIN_FIT = 0.6;
const MIN_LIKENESS = 0.45;
/** Gain of fit above which the new calibration is clearly better. */
const MIN_GAIN = 0.15;
/** Circles of the number ring that make the reference, in millimetres. */
const RIM_RADII = [180, 184, 188, 192, 196];
const RIM_ANGLES = 180;
/** Number of values of a rim. */
export const RIM_LENGTH = RIM_RADII.length * RIM_ANGLES;

function range(from: number, to: number, step: number): number[] {
  return Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
}

/** Board millimetres at a radius and a clockwise angle from the top. */
function polar(radius: number, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180;
  return { x: radius * Math.sin(radians), y: -radius * Math.cos(radians) };
}

/** Points inside the single areas, +1 on a light sector and -1 on a dark one. */
const PATTERN = SECTORS.flatMap((_, sector) =>
  [-5, 0, 5].flatMap((offset) =>
    [30, 45, 60, 75, 88, 118, 132, 147].map((radius) => ({
      at: polar(radius, sector * SECTOR_DEGREES + offset),
      value: sector % 2 === 0 ? -1 : 1,
    })),
  ),
);

/** A point of an edge of the board, and the direction across it. */
interface Edge {
  at: Point;
  normal: Point;
  /**
   * What changes across the edge: the lightness between two sectors, the excess
   * of red over green on a ring (red or green inside, black or cream outside).
   */
  across: "lightness" | "redness";
  /** Whether it grows along the normal. */
  rises: boolean;
}

const EDGES: Edge[] = [
  // Between sectors: the normal goes clockwise.
  ...SECTORS.flatMap((_, sector) => {
    const degrees = (sector + 0.5) * SECTOR_DEGREES;
    const normal = polar(1, degrees + 90);
    return [30, 42, 54, 66, 78, 90, 116, 128, 140, 152].map((radius) => ({
      at: polar(radius, degrees),
      normal,
      across: "lightness" as const,
      rises: sector % 2 === 0,
    }));
  }),
  // Outer edges of the triple and double rings: the normal goes outwards. The
  // inner edges are left out, as the width of the rings differs between boards.
  ...[RADIUS.tripleOuter, RADIUS.doubleOuter].flatMap(
    (radius) =>
      SECTORS.flatMap((_, sector) =>
        [-6, -2, 2, 6].map((offset) => {
          const degrees = sector * SECTOR_DEGREES + offset;
          // Outwards, redness falls from red to black (dark sectors) and
          // rises from green to cream or black (light ones).
          return {
            at: polar(radius, degrees),
            normal: polar(1, degrees),
            across: "redness" as const,
            rises: sector % 2 === 1,
          };
        }),
      ),
  ),
];

/** Colour of the pixel at a camera position; null outside the image. */
function colourAt({ data, width, height }: Pixels, { x, y }: Point): number[] | null {
  // Pixel centres are at half-integer coordinates.
  const sx = x - 0.5;
  const sy = y - 0.5;
  if (!(sx >= 0 && sy >= 0 && sx < width - 1 && sy < height - 1)) return null;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const i = (y0 * width + x0) * 4;
  const below = i + width * 4;
  return [0, 1, 2].map(
    (c) =>
      (data[i + c] * (1 - fx) + data[i + 4 + c] * fx) * (1 - fy) +
      (data[below + c] * (1 - fx) + data[below + 4 + c] * fx) * fy,
  );
}

function luminance([r, g, b]: number[]): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function redness([r, g]: number[]): number {
  return r - g;
}

/**
 * The lightness around the number ring, circle by circle: it tells how the board
 * is turned. Null if the ring is not wholly in the image.
 */
export function rimOf(frame: Pixels, clicks: readonly Point[]): number[] | null {
  const boardToCamera = calibrate(clicks);
  const rim: number[] = [];
  for (const radius of RIM_RADII) {
    for (let i = 0; i < RIM_ANGLES; i++) {
      const at = polar(radius, (i * 360) / RIM_ANGLES);
      const colour = colourAt(frame, applyHomography(boardToCamera, at));
      if (!colour) return null;
      rim.push(Math.round(luminance(colour)));
    }
  }
  return rim;
}

/** Correlation of two rims, each circle taken around its own mean. */
function likenessOf(a: readonly number[], b: readonly number[]): number {
  const centred = (rim: readonly number[]) =>
    RIM_RADII.flatMap((_, circle) => {
      const values = rim.slice(circle * RIM_ANGLES, (circle + 1) * RIM_ANGLES);
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      return values.map((v) => v - mean);
    });
  const x = centred(a);
  const y = centred(b);
  const dot = (u: number[], v: number[]) => u.reduce((sum, value, i) => sum + value * v[i], 0);
  const norm = Math.sqrt(dot(x, x) * dot(y, y));
  return norm > 0 ? dot(x, y) / norm : 0;
}

/** A small move of the board plane: turn, size, then shift. */
interface Move {
  x: number;
  y: number;
  degrees: number;
  size: number;
}

function moved({ x, y, degrees, size }: Move): Homography {
  const radians = (degrees * Math.PI) / 180;
  const c = size * Math.cos(radians);
  const s = size * Math.sin(radians);
  return [c, -s, x, s, c, y, 0, 0, 1];
}

function compose(a: Homography, b: Homography): Homography {
  const product = [0, 1, 2].flatMap((row) =>
    [0, 1, 2].map((column) =>
      [0, 1, 2].reduce((sum, k) => sum + a[row * 3 + k] * b[k * 3 + column], 0),
    ),
  );
  return product.map((value) => value / product[8]);
}

/** Correlation between the pattern and the image under a calibration. */
function matchOf(frame: Pixels, boardToCamera: Homography, stride = 1): number {
  let n = 0;
  let sum = 0;
  let squares = 0;
  let values = 0;
  let valueSquares = 0;
  let products = 0;
  for (let i = 0; i < PATTERN.length; i += stride) {
    const { x, y } = applyHomography(boardToCamera, PATTERN[i].at);
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (!(px >= 0 && py >= 0 && px < frame.width && py < frame.height)) return -1;
    const o = (py * frame.width + px) * 4;
    const grey = 0.299 * frame.data[o] + 0.587 * frame.data[o + 1] + 0.114 * frame.data[o + 2];
    const value = PATTERN[i].value;
    n++;
    sum += grey;
    squares += grey * grey;
    values += value;
    valueSquares += value * value;
    products += grey * value;
  }
  const variance = (squares - (sum * sum) / n) * (valueSquares - (values * values) / n);
  return variance > 0 ? (products - (sum * values) / n) / Math.sqrt(variance) : 0;
}

/** First stage: the best move around the current place of the board. */
function roughly(frame: Pixels, current: Homography): Homography {
  let best: Move = { x: 0, y: 0, degrees: 0, size: 1 };
  let score = matchOf(frame, current, 3);
  const consider = (move: Move) => {
    const value = matchOf(frame, compose(current, moved(move)), 3);
    if (value > score) {
      score = value;
      best = move;
    }
  };
  for (const x of MOVES_MM) {
    for (const y of MOVES_MM) {
      for (const degrees of TURNS_DEGREES) {
        for (const size of SIZES) consider({ x, y, degrees, size });
      }
    }
  }
  // Then closer and closer around the best one.
  for (let step = 1; step > 0.1; step /= 2) {
    const from = best;
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        for (const dd of [-1, 0, 1]) {
          for (const ds of [-1, 0, 1]) {
            consider({
              x: from.x + dx * 2.5 * step,
              y: from.y + dy * 2.5 * step,
              degrees: from.degrees + dd * 1.5 * step,
              size: from.size + ds * 0.025 * step,
            });
          }
        }
      }
    }
  }
  return compose(current, moved(best));
}

/**
 * How far along its normal, in millimetres, each edge is from where the
 * calibration puts it; null when no clear edge is in reach.
 */
function offsets(frame: Pixels, boardToCamera: Homography, reach: number): (number | null)[] {
  // Colours 1 mm on each side of a candidate place.
  const half = Math.round(1 / STEP_MM);
  const steps = Math.round(reach / STEP_MM) + half;
  return EDGES.map(({ at, normal, across, rises }) => {
    const colours = range(-steps, steps, 1).map((k) =>
      colourAt(
        frame,
        applyHomography(boardToCamera, {
          x: at.x + k * STEP_MM * normal.x,
          y: at.y + k * STEP_MM * normal.y,
        }),
      ),
    );
    if (colours.includes(null)) return null;
    const strength = range(half, colours.length - 1 - half, 1).map((k) => {
      const feature = across === "lightness" ? luminance : redness;
      const rise = feature(colours[k + half]!) - feature(colours[k - half]!);
      return rises ? rise : -rise;
    });
    const peak = strength.indexOf(Math.max(...strength));
    // At the end of the reach, the edge may well be further.
    if (strength[peak] < MIN_EDGE || peak === 0 || peak === strength.length - 1) return null;
    const [a, b, c] = [strength[peak - 1], strength[peak], strength[peak + 1]];
    const curve = a - 2 * b + c;
    const fraction = curve < 0 ? (a - c) / (2 * curve) : 0;
    return (peak + fraction - (strength.length - 1) / 2) * STEP_MM;
  });
}

/** Millimetres by which the unknowns of the fit are divided, to be of a size. */
const UNIT = 100;

/**
 * The small distortion of the board plane that best brings each edge to the
 * offset found, giving less weight to the edges far from the others.
 */
function distortion(found: (number | null)[]): Homography {
  const measures = EDGES.flatMap(({ at, normal }, i) => {
    const offset = found[i];
    if (offset === null) return [];
    const x = at.x / UNIT;
    const y = at.y / UNIT;
    const across = normal.x * x + normal.y * y;
    // The effect on the offset of each of the 8 entries, to first order.
    const row = [
      normal.x * x, normal.x * y, normal.x,
      normal.y * x, normal.y * y, normal.y,
      -across * x, -across * y,
    ];
    return [{ row, offset: offset / UNIT }];
  });
  let entries = new Array<number>(8).fill(0);
  for (let pass = 0; pass < 5; pass++) {
    // Normal equations of the weighted least squares.
    const system = range(0, 7, 1).map(() => new Array<number>(9).fill(0));
    for (const { row, offset } of measures) {
      const error = offset - row.reduce((sum, v, k) => sum + v * entries[k], 0);
      const weight = pass === 0 ? 1 : 1 / (1 + (error / (1 / UNIT)) ** 2);
      for (let a = 0; a < 8; a++) {
        for (let b = 0; b < 8; b++) system[a][b] += weight * row[a] * row[b];
        system[a][8] += weight * row[a] * offset;
      }
    }
    entries = solve(system);
  }
  const [a, b, c, d, e, f, g, h] = entries;
  return [1 + a, b, c * UNIT, d, 1 + e, f * UNIT, g / UNIT, h / UNIT, 1];
}

/** Share of the edges found within reach of where the calibration puts them. */
function fitOf(frame: Pixels, boardToCamera: Homography): number {
  const near = offsets(frame, boardToCamera, 3).filter((o) => o !== null && Math.abs(o) <= FIT_MM);
  return near.length / EDGES.length;
}

/** Largest distance between two sets of clicks, in millimetres on the board. */
function shift(from: readonly Point[], to: readonly Point[]): number {
  const boardToCamera = calibrate(from);
  const distances = LANDMARKS.map(({ board }, i) => {
    // Camera pixels per millimetre near this calibration point.
    const inner = applyHomography(boardToCamera, { x: board.x * 0.99, y: board.y * 0.99 });
    const scale = Math.hypot(inner.x - from[i].x, inner.y - from[i].y) / (RADIUS.doubleOuter * 0.01);
    return Math.hypot(to[i].x - from[i].x, to[i].y - from[i].y) / scale;
  });
  return Math.max(...distances);
}

/**
 * The calibration of `clicks` fitted to the board seen in `frame`; null if the
 * board cannot be found near its last place. `rim` is the number ring as it was
 * when the calibration was made (see `rimOf`).
 */
export function realign(
  frame: Pixels,
  clicks: readonly Point[],
  rim: readonly number[],
): Realignment | null {
  const initial = calibrate(clicks);
  try {
    let current = roughly(frame, initial);
    for (const reach of SEARCHES_MM) {
      current = compose(current, distortion(offsets(frame, current, reach)));
    }
    const corrected = LANDMARKS.map((l) => applyHomography(current, l.board));
    // Throws if this cannot be a view of the board.
    const result = calibrate(corrected);
    const match = matchOf(frame, result);
    const fit = fitOf(frame, result);
    const seen = rimOf(frame, corrected);
    const likeness = seen ? likenessOf(rim, seen) : 0;
    if (match < MIN_MATCH || fit < MIN_FIT || likeness < MIN_LIKENESS) return null;
    const fitBefore = fitOf(frame, initial);
    return {
      clicks: corrected,
      shiftMm: shift(clicks, corrected),
      match,
      fit,
      fitBefore,
      better: fit - fitBefore >= MIN_GAIN,
      likeness,
    };
  } catch (error) {
    // Degenerate fit: too few edges, or all in one place.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Where camera points of the board plane are once the calibration has moved from
 * the clicks `from` to the clicks `to`. Only approximate for a point off that
 * plane, such as the back of a dart, if the camera has changed place.
 */
export function carried(from: readonly Point[], to: readonly Point[]): (point: Point) => Point {
  const move = homographyFrom(from, to);
  return (point) => applyHomography(move, point);
}
