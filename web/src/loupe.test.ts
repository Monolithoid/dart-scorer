import { describe, expect, it } from "vitest";

import { loupePlace } from "./loupe";

const window = { width: 1280, height: 800 };

describe("loupePlace", () => {
  it("goes beside the area aimed at, wherever the pointer is", () => {
    const board = { left: 100, top: 100, right: 800, bottom: 790 };
    for (const pointer of [110, 790]) {
      expect(loupePlace(board, 246, window, pointer)).toEqual({ x: 1018, y: 538 });
    }
    expect(loupePlace({ ...board, left: 400, right: 1200 }, 246, window, 900).x).toBe(16);
  });

  it("goes below or above an area as wide as the window", () => {
    const wide = { left: 0, right: 1280 };
    expect(loupePlace({ ...wide, top: 0, bottom: 500 }, 246, window, 0).y).toBe(538);
    expect(loupePlace({ ...wide, top: 300, bottom: 800 }, 246, window, 0).y).toBe(16);
  });

  it("falls back to the corner away from the pointer", () => {
    const all = { left: 0, top: 0, right: 1280, bottom: 800 };
    expect(loupePlace(all, 246, window, 1000)).toEqual({ x: 16, y: 538 });
  });
});
