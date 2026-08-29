/** Controls diagnostic and checksum work performed while parsing. */
export type ValidationMode = "report" | "strict" | "none";
/** Browser-native binary input, including Node.js `Buffer` through Uint8Array compatibility. */
export type PuzBinaryInput = ArrayBuffer | ArrayBufferView;
/** A four-digit Across Lite key represented numerically or as decimal text. */
export type PuzKey = string | number;
/** Crossword entry orientation. */
export type Direction = "across" | "down";

/** An offset-aware validation, compatibility, or encoding finding. */
export interface PuzDiagnostic {
  readonly code: string;
  readonly severity: "warning" | "error";
  readonly message: string;
  readonly offset?: number;
  readonly expected?: number | string;
  readonly actual?: number | string;
  readonly extensionIndex?: number;
}

/** Core checksum fields stored in the `.puz` header. */
export interface PuzChecksums {
  readonly global: number;
  readonly cib: number;
  readonly masked: Uint8Array;
}

/** Parsed header values, including unknown reserved bytes. */
export interface PuzHeader {
  readonly version: string;
  readonly puzzleType: number;
  readonly solutionState: number;
  readonly scrambledChecksum: number;
  readonly reserved1: Uint8Array;
  readonly reserved2: Uint8Array;
  readonly storedChecksums: PuzChecksums;
}

/** Human-readable puzzle metadata. */
export interface PuzMetadata {
  readonly title: string;
  readonly author: string;
  readonly copyright: string;
  readonly notes: string;
}

/** One ordered raw extension record, including its original framing values. */
export interface PuzExtensionRecord {
  /** Decoded four-byte tag. */
  readonly tag: string;
  /** Exact four serialized tag bytes. */
  readonly tagBytes: Uint8Array;
  readonly data: Uint8Array;
  readonly checksum: number;
  readonly terminator: number;
  /** Absolute source-file offset when known. */
  readonly offset?: number;
}

/** A decoded mandatory string paired with its original encoded bytes. */
export interface PuzRawString {
  readonly value: string;
  readonly bytes: Uint8Array;
}

/** Original encoded forms of every mandatory string field. */
export interface PuzRawStrings {
  readonly title: PuzRawString;
  readonly author: PuzRawString;
  readonly copyright: PuzRawString;
  readonly clues: readonly PuzRawString[];
  readonly notes: PuzRawString;
}

/**
 * Plain immutable-style representation of one `.puz` file.
 *
 * Editing helpers return a new document. Unknown extension, preamble, trailer,
 * reserved, and raw string bytes remain available for lossless serialization.
 */
export interface PuzDocument {
  readonly width: number;
  readonly height: number;
  /** One byte-sized character per cell in row-major order. */
  readonly solution: string;
  /** One byte-sized character per cell in row-major order. */
  readonly fill: string;
  readonly metadata: PuzMetadata;
  readonly clues: readonly string[];
  readonly header: PuzHeader;
  readonly extensions: readonly PuzExtensionRecord[];
  readonly preamble: Uint8Array;
  readonly trailer: Uint8Array;
  readonly rawStrings?: PuzRawStrings;
}

/** Input accepted by {@link createPuz}. */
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

/** Options for {@link parsePuz}. */
export interface ParsePuzOptions {
  /** Defaults to `"report"`; `"none"` skips checksum validation. */
  readonly validation?: ValidationMode;
}

/** Options for {@link writePuz}. */
export interface WritePuzOptions {
  /** `"strict"` rejects malformed optional records instead of preserving them. */
  readonly validation?: Exclude<ValidationMode, "none">;
  /** Defaults to preserving the source version, with automatic Unicode upgrade. */
  readonly version?: "auto" | "preserve" | string;
}

/** Successful result from {@link parsePuz}. */
export interface PuzParseResult {
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

/** Serialized bytes, normalized document state, and nonfatal diagnostics. */
export interface PuzWriteResult {
  readonly bytes: Uint8Array;
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

/** One resolved grid cell with rebus and markup data applied. */
export interface PuzCell {
  readonly index: number;
  readonly row: number;
  readonly column: number;
  readonly isBlock: boolean;
  readonly solution: string;
  readonly fill: string;
  readonly markup: number;
}

/** One derived Across or Down entry. */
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

/** Current fill completion statistics. */
export interface PuzProgress {
  readonly playable: number;
  readonly filled: number;
  readonly complete: boolean;
  readonly fraction: number;
}

/** Result of checking the current fill. */
export interface PuzCheckResult {
  readonly status: "correct" | "incorrect" | "incomplete" | "unavailable";
  readonly incorrectCells?: readonly number[];
  /** How correctness was established; checksum verification permits collisions. */
  readonly verification: "plaintext" | "checksum" | "none";
}

/** Typed GRBS, RTBL, and RUSR state. */
export interface PuzRebus {
  /** One byte per cell; zero is ordinary and `n > 0` references solution key `n - 1`. */
  readonly table: Uint8Array;
  /** Zero-based RTBL key to full rebus solution. */
  readonly solutions: ReadonlyMap<number, string>;
  /** One user-entered rebus string per cell. */
  readonly fill: readonly string[];
}

/** Typed LTIM state. */
export interface PuzTimer {
  readonly elapsedSeconds: number;
  readonly running: boolean;
}

/** Result of a document operation that may emit compatibility diagnostics. */
export interface PuzOperationResult {
  readonly document: PuzDocument;
  readonly diagnostics: readonly PuzDiagnostic[];
}

/** Discriminated result from {@link unlockSolution}. */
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
