import { describe, expect, it } from "vitest";

import type { Point } from "../homography";
import { Detector, type Detection } from "./detector";
import { GREY_SIZE, toGrey, type Grey } from "./image";
import { findTip } from "./tip";

/** A board of two greys, the same at each call. */
function board(light = 0): Grey {
  return Uint8Array.from({ length: GREY_SIZE * GREY_SIZE }, (_, i) => {
    const x = i % GREY_SIZE;
    return (x % 40 < 20 ? 60 : 180) + light;
  });
}

/** Draws a dart: a thin shaft from the tip, ending in a wide flight. */
function withDart(image: Grey, tip: Point, tail: Point): Grey {
  const out = image.slice();
  const length = Math.hypot(tail.x - tip.x, tail.y - tip.y);
  const ux = (tail.x - tip.x) / length;
  const uy = (tail.y - tip.y) / length;
  for (let t = 0; t <= length; t += 0.5) {
    const half = t > 0.7 * length ? 7 : 2;
    for (let s = -half; s <= half; s += 0.5) {
      const x = Math.floor(tip.x + t * ux - s * uy);
      const y = Math.floor(tip.y + t * uy + s * ux);
      out[y * GREY_SIZE + x] = 120;
    }
  }
  return out;
}

/** Shows an image long enough for it to be looked at. */
function show(detector: Detector, image: Grey): Detection | null {
  let found: Detection | null = null;
  for (let i = 0; i < 8; i++) found = detector.see(image, null) ?? found;
  return found;
}

/** Tip in grey pixels. */
function tipOf(found: Detection | null): Point {
  expect(found?.type).toBe("dart");
  const { tip } = found as Extract<Detection, { type: "dart" }>;
  return { x: tip.x / 2, y: tip.y / 2 };
}

function expectNear(actual: Point, expected: Point): void {
  expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(3);
}

const first = { tip: { x: 150, y: 150 }, tail: { x: 230, y: 120 } };
const second = { tip: { x: 180, y: 260 }, tail: { x: 260, y: 240 } };

describe("toGrey", () => {
  it("halves the view", () => {
    const data = new Uint8ClampedArray(800 * 800 * 4).fill(100);
    const grey = toGrey({ data, width: 800, height: 800 });
    expect(grey).toHaveLength(400 * 400);
    expect(grey[0]).toBeGreaterThanOrEqual(99);
  });
});

describe("Detector", () => {
  const empty = board();
  const one = withDart(empty, first.tip, first.tail);
  const two = withDart(one, second.tip, second.tail);

  function started(): Detector {
    const detector = new Detector();
    detector.start();
    expect(show(detector, empty)).toBeNull();
    expect(detector.state).toBe("watching");
    return detector;
  }

  it("watches nothing until told the board is empty", () => {
    const detector = new Detector();
    expect(show(detector, one)).toBeNull();
    expect(show(detector, empty)).toBeNull();
    expect(detector.state).toBe("unset");
  });

  it("knows whether the board was last seen empty", () => {
    expect(new Detector().seenEmpty).toBe(false);
    const detector = started();
    expect(detector.seenEmpty).toBe(true);
    show(detector, one);
    expect(detector.seenEmpty).toBe(false);
    show(detector, empty);
    expect(detector.seenEmpty).toBe(true);
  });

  it("watches again when the volley is reopened", () => {
    const detector = started();
    show(detector, one);
    detector.endVolley();
    detector.resumeVolley();
    expectNear(tipOf(show(detector, two)), second.tip);
  });

  it("reports each dart once, at its tip", () => {
    const detector = started();
    expectNear(tipOf(show(detector, one)), first.tip);
    expect(show(detector, one)).toBeNull();
    expectNear(tipOf(show(detector, two)), second.tip);
  });

  it("waits for the image to be still", () => {
    const detector = started();
    for (let i = 0; i < 10; i++) {
      expect(detector.see(i % 2 ? one : empty, null)).toBeNull();
    }
  });

  it("ignores a change of the lighting", () => {
    const detector = started();
    expect(show(detector, board(40))).toBeNull();
  });

  it("follows a faint end towards the tip", () => {
    const detector = started();
    // The 25 mm nearest to the tip barely differ from the board.
    const image = one.slice();
    const length = Math.hypot(first.tail.x - first.tip.x, first.tail.y - first.tip.y);
    for (let i = 0; i < image.length; i++) {
      const x = (i % GREY_SIZE) - first.tip.x;
      const y = Math.floor(i / GREY_SIZE) - first.tip.y;
      const along =
        (x * (first.tail.x - first.tip.x) + y * (first.tail.y - first.tip.y)) / length;
      if (image[i] !== empty[i] && along < 25) {
        image[i] = empty[i] + (image[i] > empty[i] ? 20 : -20);
      }
    }
    expectNear(tipOf(show(detector, image)), first.tip);
  });

  it("reports the darts taken away", () => {
    const detector = started();
    show(detector, one);
    expect(show(detector, empty)).toEqual({ type: "cleared" });
    expect(show(detector, empty)).toBeNull();
  });

  it("does not take the removal of one dart for another", () => {
    const detector = started();
    show(detector, one);
    show(detector, two);
    expect(show(detector, withDart(empty, second.tip, second.tail))).toBeNull();
  });

  it("detects nothing after the volley until the board is empty", () => {
    const detector = started();
    show(detector, one);
    detector.endVolley();
    expect(show(detector, two)).toBeNull();
    expect(detector.state).toBe("clearing");
    expect(show(detector, empty)).toEqual({ type: "cleared" });
    expectNear(tipOf(show(detector, one)), first.tip);
  });

  it("is blocked by a large change", () => {
    const detector = started();
    const hand = empty.slice();
    for (let y = 100; y < 300; y++) hand.fill(120, y * GREY_SIZE + 100, y * GREY_SIZE + 300);
    expect(show(detector, hand)).toBeNull();
    expect(detector.state).toBe("blocked");
  });
});

describe("findTip", () => {
  /** A plain bar, from x = 100 to 180: its ends look alike. */
  const bar: number[] = [];
  for (let y = 200; y < 204; y++) {
    for (let x = 100; x < 180; x++) bar.push(y * GREY_SIZE + x);
  }
  /** A camera over the middle of the bar's height, `height` from the board. */
  const from = (x: number, height = 400) => ({ x, y: 404, height });

  it("takes the end towards the camera", () => {
    expectNear(half(findTip(bar, from(0))), { x: 101, y: 202 });
    expectNear(half(findTip(bar, from(800))), { x: 179, y: 202 });
  });

  it("ignores a camera seeing the dart front-on", () => {
    expect(findTip(bar, from(800, 4000))).toEqual(findTip(bar, null));
  });

  function half({ x, y }: Point): Point {
    return { x: x / 2, y: y / 2 };
  }
});

describe("Detector.accept", () => {
  function started(): Detector {
    const detector = new Detector();
    detector.start();
    show(detector, board());
    return detector;
  }

  it("does not report a dart entered by hand, and still finds the next one", () => {
    const detector = started();
    const one = withDart(board(), first.tip, first.tail);
    detector.accept();
    expect(show(detector, one)).toBeNull();
    expect(detector.state).toBe("watching");

    expectNear(tipOf(show(detector, withDart(one, second.tip, second.tail))), second.tip);
  });

  it("does not take a view still hidden as the reference", () => {
    const detector = started();
    const one = withDart(board(), first.tip, first.tail);
    detector.accept();
    const hidden = one.map((grey, i) => (i < one.length / 2 ? 0 : grey));
    expect(show(detector, hidden)).toBeNull();
    expect(detector.state).toBe("blocked");
    detector.accept();

    expect(show(detector, one)).toBeNull();
    expect(detector.state).toBe("watching");
  });

  it("asks for the darts to be removed after a volley validated at once", () => {
    const detector = started();
    const one = withDart(board(), first.tip, first.tail);
    show(detector, one);
    detector.accept();
    detector.endVolley();
    expect(detector.state).toBe("clearing");

    expect(show(detector, board())).toEqual({ type: "cleared" });
  });

  it("does not stay clearing if the board is empty and still", () => {
    const detector = started();
    detector.accept();
    detector.endVolley();
    show(detector, board());

    expect(detector.state).toBe("watching");
  });
});
