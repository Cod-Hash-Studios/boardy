/**
 * An unanswered request throws rather than reach `localhost:3000`, which is `bun dev` on a developer's machine.
 * It throws a plain `Error`, not a network `TypeError`, so a client that swallows network failures lets it through.
 */
let answer: typeof fetch | null = null;

function requestLabel(input: RequestInfo | URL, init?: RequestInit): string {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  return `${method} ${url}`;
}

export function installFetchDelegate(): void {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!answer) {
      return Promise.reject(
        new Error(
          `Unanswered fetch in a test: ${requestLabel(input, init)}. Answer it with answerFetch().`,
        ),
      );
    }
    return answer(input, init);
  }) as typeof fetch;
}

/** Answers every `fetch` until the test ends. */
export function answerFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): void {
  answer = handler as typeof fetch;
}

export function resetFetch(): void {
  answer = null;
}
