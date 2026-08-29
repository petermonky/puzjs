export type ValidationMode = "report" | "strict" | "none";
export type PuzBinaryInput = ArrayBuffer | ArrayBufferView;
export type PuzKey = string | number;
export type Direction = "across" | "down";

export interface PuzDiagnostic {
  readonly code: string;
  readonly severity: "warning" | "error";
  readonly message: string;
  readonly offset?: number;
  readonly expected?: number | string;
  readonly actual?: number | string;
  readonly extensionIndex?: number;
}

export interface PuzChecksums {
  readonly global: number;
  readonly cib: number;
  readonly masked: Uint8Array;
}

export interface PuzHeader {
  readonly version: string;
  readonly puzzleType: number;
  readonly solutionState: number;
  readonly scrambledChecksum: number;
  readonly reserved1: Uint8Array;
  readonly reserved2: Uint8Array;
  readonly storedChecksums: PuzChecksums;
}

export interface PuzMetadata {
  readonly title: string;
  readonly author: string;
  readonly copyright: string;
  readonly notes: string;
}

export interface PuzExtensionRecord {
  readonly tag: string;
  readonly tagBytes: Uint8Array;
  readonly data: Uint8Array;
  readonly checksum: number;
  readonly terminator: number;
  readonly offset?: number;
}

export interface PuzRawString {
  readonly value: string;
  readonly bytes: Uint8Array;
}

export interface PuzRawStrings {
  readonly title: PuzRawString;
  readonly author: PuzRawString;
  readonly copyright: PuzRawString;
  readonly clues: readonly PuzRawString[];
  readonly notes: PuzRawString;
}

export interface PuzDocument {
  readonly width: number;
  readonly height: number;
  readonly solution: string;
  readonly fill: string;
  readonly metadata: PuzMetadata;
  readonly clues: readonly string[];
  readonly header: PuzHeader;
  readonly extensions: readonly PuzExtensionRecord[];
  readonly preamble: Uint8Array;
  readonly trailer: Uint8Array;
  readonly rawStrings?: PuzRawStrings;
}

export interface PuzInitializer {
  readonly width: number;
  readonly height: number;
  readonly solution: string;
  readonly fill?: string;
  readonly title?: string;
  readonly author?: string;
  readonly copyright?: string;
  readonly notes?: string;
  readonly clues: readonly string[];
  readonly version?: string;
  readonly puzzleType?: number;
  readonly solutionState?: number;
  readonly extensions?: readonly PuzExtensionRecord[];
  readonly preamble?: Uint8Array;
  readonly trailer?: Uint8Array;
}

export interface ParsePuzOptions {
  readonly validation?: ValidationMode;
}

export interface WritePuzOptions {
  readonly validation?: Exclude<ValidationMode, "none">;
  readonly version?: "auto" | "preserve" | string;
}

export interface PuzParseResult {
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

export interface PuzWriteResult {
  readonly bytes: Uint8Array;
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

export interface PuzCell {
  readonly index: number;
  readonly row: number;
  readonly column: number;
  readonly isBlock: boolean;
  readonly solution: string;
  readonly fill: string;
  readonly markup: number;
}

export interface PuzEntry {
  readonly number: number;
  readonly direction: Direction;
  readonly clueIndex: number;
  readonly clue?: string;
  readonly start: number;
  readonly row: number;
  readonly column: number;
  readonly length: number;
  readonly cells: readonly number[];
  readonly solution: string;
  readonly fill: string;
}

export interface PuzProgress {
  readonly playable: number;
  readonly filled: number;
  readonly complete: boolean;
  readonly fraction: number;
}

export interface PuzCheckResult {
  readonly status: "correct" | "incorrect" | "incomplete" | "unavailable";
  readonly incorrectCells?: readonly number[];
  readonly verification: "plaintext" | "checksum" | "none";
}

export interface PuzRebus {
  readonly table: Uint8Array;
  readonly solutions: ReadonlyMap<number, string>;
  readonly fill: readonly string[];
}

export interface PuzTimer {
  readonly elapsedSeconds: number;
  readonly running: boolean;
}

export interface PuzOperationResult {
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

export type PuzUnlockResult =
  | {
      readonly ok: true;
      readonly document: PuzDocument;
      readonly diagnostics: readonly PuzDiagnostic[];
      readonly verification: "checksum";
    }
  | {
      readonly ok: false;
      readonly document: PuzDocument;
      readonly diagnostics: readonly PuzDiagnostic[];
      readonly reason: "not-locked" | "checksum-mismatch" | "invalid-key";
    };
