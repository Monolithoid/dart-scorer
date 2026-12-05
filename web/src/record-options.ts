/** How the recorder is wired to the page, the browser and the server. */

import { api } from "./api";
import type { RecorderOptions, Shot } from "./recorder";

const KEY = "dart-scorer.records.v1";
const OFF = "dart-scorer.record-off";

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage disabled: forgotten when the page is closed.
  }
}

export function recorderOptions(shoot: () => Shot | null): RecorderOptions {
  // Shown to administrators only.
  const panel = element("#recording");
  const toggle = element<HTMLInputElement>("#record-on");
  const status = element("#record-status");
  toggle.checked = stored(OFF) !== "1";
  toggle.addEventListener("change", () => {
    store(OFF, toggle.checked ? "" : "1");
    status.textContent = "";
  });
  return {
    enabled: () => !panel.hidden && toggle.checked,
    shoot,
    send: (path, body) => api(path, "POST", body),
    report: (message) => (status.textContent = message),
    newId: () => crypto.randomUUID(),
    load: () => stored(KEY),
    save: (text) => store(KEY, text),
  };
}
