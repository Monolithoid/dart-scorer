import { describe, expect, it } from "vitest";

import { rectify, samplingMap, type Pixels } from "./rectify";
import { boardToView, VIEW_SIZE, viewToBoard } from "./view";

function image(width: number, height: number): Pixels {
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}

describe("view", () => {
  it("puts the bull at the centre, y downwards", () => {
    expect(boardToView({ x: 0, y: 0 })).toEqual({ x: 400, y: 400 });
    expect(boardToView({ x: 0, y: -170 })).toEqual({ x: 400, y: 60 });
    expect(viewToBoard({ x: 740, y: 400 })).toEqual({ x: 170, y: 0 });
  });
});

describe("rectify", () => {
  // A frame equal to the view: board millimetres go straight to view pixels.
  const identity = samplingMap([2, 0, 400, 0, 2, 400, 0, 0, 1]);

  it("copies a frame already seen from the front", () => {
    const frame = image(VIEW_SIZE, VIEW_SIZE);
    for (let i = 0; i < frame.data.length; i++) frame.data[i] = (i * 7) % 256;
    const view = image(VIEW_SIZE, VIEW_SIZE);

    rectify(frame, identity, view);

    for (const pixel of [0, 1234, 320400, VIEW_SIZE * VIEW_SIZE - 1]) {
      const rgb = (data: Uint8ClampedArray) => [...data.slice(pixel * 4, pixel * 4 + 3)];
      expect(rgb(view.data)).toEqual(rgb(frame.data));
      expect(view.data[pixel * 4 + 3]).toBe(255);
    }
  });

  it("leaves transparent what the frame does not show", () => {
    const frame = image(400, 400);
    frame.data.fill(200);
    const view = image(VIEW_SIZE, VIEW_SIZE);

    rectify(frame, identity, view);

    expect(view.data[0]).toBe(200);
    expect(view.data[3]).toBe(255);
    expect(view.data[view.data.length - 1]).toBe(0);
  });

  it("ignores what lies behind the camera", () => {
    // w = 1 + x / 100 is negative left of x = -100 mm.
    const map = samplingMap([1, 0, 0, 0, 1, 0, 0.01, 0, 1]);

    expect(map[0]).toBeNaN();
    expect(map[(VIEW_SIZE - 1) * 2]).not.toBeNaN();
  });
});
