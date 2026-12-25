/** A refusal the person reads as is: its message is a sentence in French, never a stack. */
export class CliError extends Error {
  override name = "CliError";
}

/** The API refused a request: its status, its code and its sentence, as its Problem Details say. */
export class ApiRefusal extends Error {
  override name = "ApiRefusal";
  readonly status: number;
  readonly code: string;
  /** Seconds, from `Retry-After`, on a 429. */
  readonly retryAfter: number | null;

  constructor(status: number, code: string, detail: string, retryAfter: number | null) {
    super(detail);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}
