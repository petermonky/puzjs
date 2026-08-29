import type { PuzDiagnostic } from "./types.js";

export class PuzError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class PuzParseError extends PuzError {
  readonly offset?: number;

  constructor(message: string, offset?: number) {
    super(message);
    if (offset !== undefined) this.offset = offset;
  }
}

export class PuzValidationError extends PuzError {
  readonly diagnostics: readonly PuzDiagnostic[];

  constructor(message: string, diagnostics: readonly PuzDiagnostic[]) {
    super(message);
    this.diagnostics = diagnostics;
  }
}

export class PuzEncodingError extends PuzError {}
export class PuzOperationError extends PuzError {}
