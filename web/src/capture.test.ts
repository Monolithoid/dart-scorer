import { describe, expect, it } from "vitest";

import { LANDMARKS } from "./calibration";
import { captureFileName, captureRecord } from "./capture";
import { applyHomography, type Point } from "./homography";
import type { SavedCalibration } from "./storage";

const camera = [3.1, 0.4, 960, -0.2, 2.6, 540, 0.0009, -0.0006, 1];
const seen = (board: Point) => applyHomography(camera, board);

const calibration: SavedCalibration = {
  camera: "test",
  width: 1920,
  height: 1080,
  clicks: LANDMARKS.map((l) => seen(l.board)),
};

describe("captureRecord", () => {
  it("keeps what is needed to replay the calibration", () => {
    const images = { camera: "data:,a", view: "data:,b" };
    const record = captureRecord(new Date(0), calibration, "D4", images);

    expect(record).toMatchObject({
      version: 2,
      time: "1970-01-01T00:00:00.000Z",
      note: "D4",
      view: { size: 800, spanMm: 400 },
      calibration,
      images,
    });
  });

  it("names files without characters refused by file systems", () => {
    expect(captureFileName(new Date(0))).toBe("capture-1970-01-01T00-00-00-000Z.json");
  });
});
