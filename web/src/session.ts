/** Google sign-in: the app is shown only to an allowed account. */

import { api, ApiError } from "./api";

export interface User {
  email: string;
  admin: boolean;
}

/** The parts of Google Identity Services used here. */
interface GoogleId {
  initialize(options: {
    client_id: string;
    nonce: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

const SCRIPT = "https://accounts.google.com/gsi/client";

function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Google sign-in could not be loaded."));
    document.head.append(script);
  });
}

/** Shows the Google button and resolves once the server accepts an account. */
async function signIn(status: HTMLElement): Promise<User> {
  const { google_client_id: clientId, nonce } = await api<{
    google_client_id: string;
    nonce: string;
  }>("/auth/config");
  if (!clientId) throw new Error("Google sign-in is not configured on this server.");
  await loadScript();
  return new Promise((resolve) => {
    const google = window.google!.accounts.id;
    google.initialize({
      client_id: clientId,
      nonce,
      callback: ({ credential }) => {
        status.textContent = "Signing in…";
        api<User>("/auth/login", "POST", { credential }).then(resolve, (error: Error) => {
          status.textContent = error.message;
          // A new page gets a new nonce.
          document.querySelector<HTMLElement>("#retry")!.hidden = false;
        });
      },
    });
    google.renderButton(document.querySelector<HTMLElement>("#google-button")!, {
      theme: "filled_black",
      size: "large",
      shape: "pill",
      locale: "en",
    });
    status.textContent = "Sign in with an allowed Google account.";
  });
}

/** The signed-in user, after showing the sign-in screen if there is no session. */
export async function session(): Promise<User> {
  const screen = document.querySelector<HTMLElement>("#sign-in")!;
  const status = document.querySelector<HTMLElement>("#sign-in-status")!;
  try {
    try {
      return await api<User>("/auth/me");
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    screen.hidden = false;
    const user = await signIn(status);
    screen.hidden = true;
    return user;
  } catch (error) {
    screen.hidden = false;
    // fetch rejects with a TypeError when the server cannot be reached.
    status.textContent =
      error instanceof TypeError ? "Server unreachable." : (error as Error).message;
    document.querySelector<HTMLElement>("#retry")!.hidden = false;
    throw error;
  }
}

export async function signOut(): Promise<void> {
  await api("/auth/logout", "POST");
  location.reload();
}
