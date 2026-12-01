/** The sections of the page, one on screen at a time, named by the URL hash. */

export const TABS = ["camera", "players", "game"] as const;
export type Tab = (typeof TABS)[number];

export function showTab(tab: Tab): void {
  location.hash = tab;
}

/**
 * @param initial section shown when the URL names none.
 * @param changed told which section is on screen, now and after every change.
 */
export function startTabs(initial: Tab, changed: (tab: Tab) => void): void {
  let shown = initial;
  const show = () => {
    const named = TABS.find((tab) => location.hash === `#${tab}`);
    shown = named ?? shown;
    for (const tab of TABS) {
      document.querySelector<HTMLElement>(`#tab-${tab}`)!.hidden = tab !== shown;
      const link = document.querySelector(`nav [data-tab="${tab}"]`)!;
      if (tab === shown) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    changed(shown);
  };
  window.addEventListener("hashchange", show);
  show();
}
