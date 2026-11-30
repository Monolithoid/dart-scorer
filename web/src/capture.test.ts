import { describe, expect, it } from "vitest";

import { LANDMARKS } from "./calibration";
import { captureFileName, captureRecord, dartsInView } from "./capture";
import { applyHomography, type Point } from "./homography";
import type { SavedCalibration } from "./storage";
import { boardToView } from "./view";

const camera = [3.1, 0.4, 960, -0.2, 2.6, 540, 0.0009, -0.0006, 1];
const seen = (board: Point) => applyHomography(camera, board);

const calibration: SavedCalibration = {
  camera: "test",
  width: 1920,
  height: 1080,
  clicks: LANDMARKS.map((l) => seen(l.board)),
  darts: [{ tip: seen({ x: 10, y: -20 }), tail: seen({ x: 60, y: -50 }) }],
};

describe("dartsInView", () => {
  it("moves both ends of a dart to the view", () => {
    const [dart] = dartsInView(calibration);
    const expected = {
      tip: boardToView({ x: 10, y: -20 }),
      tail: boardToView({ x: 60, y: -50 }),
    };
    for (const end of ["tip", "tail"] as const) {
      expect(dart[end].x).toBeCloseTo(expected[end].x, 6);
      expect(dart[end].y).toBeCloseTo(expected[end].y, 6);
    }
  });
});

describe("captureRecord", () => {
  it("keeps what is needed to replay the calibration", () => {
    const images = { camera: "data:,a", view: "data:,b" };
    const record = captureRecord(new Date(0), calibration, "D4", images);

    expect(record).toMatchObject({
      version: 1,
      time: "1970-01-01T00:00:00.000Z",
      note: "D4",
      view: { size: 800, spanMm: 400 },
      calibration,
      images,
    });
    expect(record.dartsInView).toHaveLength(1);
  });

  it("names files without characters refused by file systems", () => {
    expect(captureFileName(new Date(0))).toBe("capture-1970-01-01T00-00-00-000Z.json");
  });
});
