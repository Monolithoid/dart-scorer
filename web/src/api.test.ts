import { afterEach, expect, test, vi } from "vitest";
import { api, ApiError } from "./api";

afterEach(() => vi.unstubAllGlobals());

function answer(response: Response) {
  const fetch = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("sends JSON and reads the answer", async () => {
  const fetch = answer(Response.json({ ok: true }));

  await expect(api("/things", "POST", { name: "a" })).resolves.toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledWith("/api/things", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"name":"a"}',
  });
});

test("accepts an empty answer", async () => {
  answer(new Response(null, { status: 204 }));

  await expect(api("/things", "POST")).resolves.toBeUndefined();
});

test("reports the reason given by the server", async () => {
  answer(Response.json({ detail: "Sign in first." }, { status: 401 }));

  await expect(api("/things")).rejects.toEqual(new ApiError(401, "Sign in first."));
});

test("reports the status of an unexplained failure", async () => {
  answer(new Response("Bad gateway", { status: 502 }));

  await expect(api("/things")).rejects.toThrow("Server error: 502");
});
