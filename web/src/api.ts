/** Calls to the server. */

/** An answer of the server other than a success. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({ detail: null }));
    throw new ApiError(
      response.status,
      typeof detail === "string" ? detail : `Server error: ${response.status}`,
    );
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
