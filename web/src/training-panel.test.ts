import { expect, test } from "vitest";
import { describeRun, describeTest, FIELDS } from "./training-panel";

test("tells the progress of a run", () => {
  expect(describeRun({ id: "a", kind: "reinforce", trigger: "", status: "running", epoch: 3, epochs: 20 })).toBe(
    "reinforcement, epoch 3/20",
  );
  expect(describeRun({ id: "a", kind: "scratch", trigger: "", status: "failed", error: "No volley" })).toBe(
    "from zero, failed: No volley",
  );
});

test("tells how a model did on the test", () => {
  expect(describeTest(null)).toBe("no test");
  expect(describeTest({ f1: 0.9123, precision: 0.9, recall: 0.93, error_mm: 2.04, samples: 40 })).toBe(
    "F1 91.2 %, recall 93 %, error 2.0 mm",
  );
});

test("every parameter of the server has a field, once", () => {
  const keys = FIELDS.map((field) => field.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).toContain("learning_rate");
});
