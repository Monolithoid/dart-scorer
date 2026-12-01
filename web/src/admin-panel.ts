/** The accounts allowed to sign in, managed by an administrator. */

import { api } from "./api";

interface Accounts {
  admins: string[];
  allowed: string[];
}

export function adminPanel(): void {
  const form = document.querySelector<HTMLFormElement>("#allow")!;
  const input = document.querySelector<HTMLInputElement>("#allow-email")!;
  const list = document.querySelector<HTMLUListElement>("#accounts")!;
  const status = document.querySelector<HTMLParagraphElement>("#admin-status")!;

  function row(email: string, admin: boolean): HTMLLIElement {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = email;
    item.append(name);
    if (admin) {
      const role = document.createElement("small");
      role.textContent = "Administrator";
      item.append(role);
    } else {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => {
        if (!confirm(`Remove ${email}?`)) return;
        void request(`/admin/accounts/${encodeURIComponent(email)}`, "DELETE");
      });
      item.append(remove);
    }
    return item;
  }

  /** Makes a request answered with the accounts, and shows them. */
  async function request(path: string, method?: string, body?: unknown): Promise<boolean> {
    try {
      const { admins, allowed } = await api<Accounts>(path, method, body);
      list.replaceChildren(
        ...admins.map((email) => row(email, true)),
        ...allowed.map((email) => row(email, false)),
      );
      status.hidden = true;
      return true;
    } catch (error) {
      status.textContent = (error as Error).message;
      status.hidden = false;
      return false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void request("/admin/accounts", "POST", { email: input.value }).then((added) => {
      if (added) form.reset();
    });
  });
  void request("/admin/accounts");
}
