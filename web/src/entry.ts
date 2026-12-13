/** Starts the app once an allowed account is signed in. */

import { adminPanel } from "./admin-panel";
import { session, signOut } from "./session";
import { trainingPanel } from "./training-panel";
import { visionSettings } from "./vision-settings";

function element(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}

element("#retry").addEventListener("click", () => location.reload());

async function start(): Promise<void> {
  const user = await session();
  element("#user").textContent = user.email;
  element("#sign-out").addEventListener("click", () => {
    signOut().catch((error: Error) => alert(`Sign out failed: ${error.message}`));
  });
  element('nav [data-tab="admin"]').hidden = element('nav [data-tab="training"]').hidden = !user.admin;
  element("#account").hidden = element("nav").hidden = element("main").hidden = false;
  if (user.admin) {
    adminPanel();
    trainingPanel();
    // Only the volleys of administrators are recorded.
    element("#recording").hidden = false;
    void visionSettings();
  }
  // The app starts when its module is loaded.
  await import("./main");
}

void start();
