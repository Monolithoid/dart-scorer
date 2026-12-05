import { describe, expect, it } from "vitest";
import { Recorder, type RecorderOptions, type Shot } from "./recorder";

const shot = { camera: "c", view: "v" } as Shot;
const first = { tip: { x: 1, y: 2 } };
const second = { tip: { x: 3, y: 4 } };

function setup(changes: Partial<RecorderOptions> = {}, current = 0) {
  const sent: { path: string; body: any }[] = [];
  const messages: string[] = [];
  let stored: string | null = null;
  let ids = 0;
  const options: RecorderOptions = {
    enabled: () => true,
    shoot: () => shot,
    send: async (path, body) => void sent.push({ path, body }),
    report: (message) => messages.push(message),
    newId: () => `id${++ids}`,
    load: () => stored,
    save: (text) => (stored = text),
    ...changes,
  };
  return { recorder: new Recorder(options, current), options, sent, messages };
}

describe("Recorder", () => {
  it("marks darts entered by hand as validated", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "hand" }]);
    await recorder.validate(0, [first], "501");

    expect(sent[0].path).toBe("/volleys");
    expect(sent[0].body.mark).toBe("validated");
    expect(sent[0].body.darts).toEqual([{ ...first, origin: "hand" }]);
    expect(sent[0].body.shots).toEqual({ entry: shot, validation: shot, reading: null });
  });

  it("keeps the origin of accepted proposals", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }]);
    recorder.added([{ ...second, origin: "detected" }]);
    await recorder.validate(0, [first, second], "501");

    expect(sent[0].body.mark).toBe("validated");
    expect(sent[0].body.darts.map((d: any) => d.origin)).toEqual(["detected", "detected"]);
  });

  it("marks a changed, completed or emptied proposal as corrected", async () => {
    for (const final of [[second], [first, second], []]) {
      const { recorder, sent } = setup();
      recorder.added([{ ...first, origin: "llm" }]);
      await recorder.validate(0, final, "501");

      expect(sent[0].body.mark).toBe("corrected");
      expect(sent[0].body.proposed).toEqual([{ ...first, origin: "llm" }]);
    }
  });

  it("starts each volley afresh", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }]);
    recorder.read({ model: "m" }, shot);
    await recorder.validate(0, [first], "501");
    recorder.added([{ ...second, origin: "hand" }]);
    await recorder.validate(1, [second], "501");

    expect(sent[1].body).toMatchObject({ mark: "validated", proposed: [], reading: null });
  });

  it("adds a revision when a reopened volley is changed", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }]);
    await recorder.validate(0, [first], "501");
    await recorder.validate(0, [first], "501");
    expect(sent).toHaveLength(1);

    await recorder.validate(0, [first, second], "501");
    expect(sent[1].path).toBe("/volleys/id1/revisions");
    expect(sent[1].body.mark).toBe("corrected");
  });

  it("keeps the origins of untouched darts in a revision", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "llm-zone" }]);
    await recorder.validate(0, [first], "501");
    await recorder.validate(0, [first, second], "501", true);

    expect(sent[1].body.darts.map((d: any) => d.origin)).toEqual(["llm-zone", "hand"]);
    expect(sent[1].body.closed).toBe(true);
  });

  it("records no volley with a dart entered without an image", async () => {
    let camera = false;
    const { recorder, sent } = setup({ shoot: () => (camera ? shot : null) });
    recorder.added([{ ...first, origin: "hand" }]);
    camera = true;
    await recorder.validate(0, [first], "501");

    expect(sent).toEqual([]);
  });

  it("still knows the records after a reload", async () => {
    const { recorder, options, sent } = setup();
    await recorder.validate(0, [], "501");
    recorder.added([{ ...first, origin: "hand" }]);
    await recorder.validate(1, [first], "501");
    await new Recorder(options, 1).validate(1, [second], "501");

    expect(sent.map((s) => s.path)).toEqual(["/volleys", "/volleys/id1/revisions"]);
  });

  it("records nothing without darts, camera, consent or known origin", async () => {
    const cases = [
      setup(),
      setup({ shoot: () => null }),
      setup({ enabled: () => false }),
      setup({}, 1),
    ];
    for (const [i, { recorder, sent }] of cases.entries()) {
      await recorder.validate(0, i ? [first] : [], "501");
      expect(sent).toEqual([]);
    }
  });

  it("forgets the records of the previous match", async () => {
    const { recorder, sent } = setup();
    await recorder.validate(0, [first], "501");
    recorder.reset();
    await recorder.validate(0, [second], "501");

    expect(sent[1].path).toBe("/volleys");
  });

  it("reports a failure and goes on", async () => {
    const { recorder, messages } = setup({
      send: async () => {
        throw new Error("offline");
      },
    });
    await recorder.validate(0, [first], "501");

    expect(messages).toEqual(["Volley not recorded: offline"]);
  });
});

describe("Recorder with auto detection", () => {
  const detected = { signal: "detected" as const, late: false };
  const hand = [{ ...second, origin: "hand" as const }];

  it("keeps an image for each dart, in order", async () => {
    let images = 0;
    const { recorder, sent } = setup({ shoot: () => ({ ...shot, camera: `c${++images}` }) });
    recorder.added([{ ...first, origin: "detected" }], detected);
    recorder.added(hand, { signal: "hand", late: false });
    await recorder.validate(0, [first, second], "501");

    expect(sent[0].body.throws.map((t: any) => [t.signal, t.shot.camera])).toEqual([
      ["detected", "c1"],
      ["hand", "c2"],
    ]);
    expect(sent[0].body.orderCertain).toBe(true);
  });

  it("drops the image of a removed dart", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }], detected);
    recorder.removed(0, 1);
    recorder.added(hand, { signal: "hand", late: false });
    await recorder.validate(0, [second], "501");

    expect(sent[0].body.throws.map((t: any) => t.signal)).toEqual(["hand"]);
    expect(sent[0].body.orderCertain).toBe(true);
  });

  it("doubts the order of a dart entered late or after a gap", async () => {
    const late = setup();
    late.recorder.added([{ ...first, origin: "detected" }], detected);
    late.recorder.added(hand, { signal: "hand", late: true });
    await late.recorder.validate(0, [first, second], "501");

    const gap = setup();
    gap.recorder.added([{ ...first, origin: "detected" }], detected);
    gap.recorder.added([{ ...second, origin: "detected" }], detected);
    gap.recorder.removed(0, 2);
    gap.recorder.added([{ ...first, origin: "hand" }], { signal: "hand", late: false });
    await gap.recorder.validate(0, [second, first], "501");

    expect(late.sent[0].body.orderCertain).toBe(false);
    expect(gap.sent[0].body.orderCertain).toBe(false);
  });

  it("says nothing of the throws of a volley only partly guided", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "hand" }]);
    recorder.added(hand, { signal: "hand", late: false });
    await recorder.validate(0, [first, second], "501");

    expect(sent[0].body).not.toHaveProperty("throws");
  });

  it("judges the volley against the proposal that replaced the first one", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }], detected);
    recorder.replaced([{ ...second, origin: "llm" }]);
    await recorder.validate(0, [second], "501");

    expect(sent[0].body.mark).toBe("validated");
    expect(sent[0].body.darts).toEqual([{ ...second, origin: "llm" }]);
    expect(sent[0].body.proposed.map((d: any) => d.origin)).toEqual(["detected", "llm"]);
    expect(sent[0].body.throws.map((t: any) => t.signal)).toEqual(["detected"]);
  });

  it("doubts the order of a revised volley", async () => {
    const { recorder, sent } = setup();
    recorder.added([{ ...first, origin: "detected" }], detected);
    await recorder.validate(0, [first], "501");
    await recorder.validate(0, [first, second], "501");

    expect(sent[1].body.orderCertain).toBe(false);
  });
});
