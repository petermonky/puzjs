import type { PuzDiagnostic } from "./types.js";

/** Base class for all errors raised by puzjs. */
export class PuzError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** A mandatory binary structure could not be decoded. */
export class PuzParseError extends PuzError {
  readonly offset?: number;

  constructor(message: string, offset?: number) {
    super(message);
    if (offset !== undefined) this.offset = offset;
  }
}

/** Strict validation or serialization rejected one or more diagnostics. */
export class PuzValidationError extends PuzError {
  readonly diagnostics: readonly PuzDiagnostic[];

  constructor(message: string, diagnostics: readonly PuzDiagnostic[]) {
    super(message);
    this.diagnostics = diagnostics;
  }
}

/** Text or a binary field cannot be represented in the requested encoding. */
export class PuzEncodingError extends PuzError {}
/** An immutable document operation received invalid input or state. */
export class PuzOperationError extends PuzError {}
