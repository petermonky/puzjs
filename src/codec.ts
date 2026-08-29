import {
  ExtensionTag,
  HEADER_SIZE,
  MAGIC_BYTES,
} from "./constants.js";
import {
  bytesEqual,
  concatBytes,
  normalizeBinaryInput,
  readUint16LE,
  writeUint16LE,
} from "./binary.js";
import {
  canEncodeWindows1252,
  decodeUtf8,
  decodeUtf8WithReport,
  decodeWindows1252,
  encodeUtf8,
  encodeWindows1252,
} from "./encoding.js";
import {
  checksumRegion,
  computeGlobalChecksum,
  computeMaskedChecksums,
} from "./checksum.js";
import {
  PuzEncodingError,
  PuzParseError,
  PuzValidationError,
} from "./errors.js";
import { getEntries, isBlock } from "./grid.js";
import { validateExtensions } from "./extensions.js";
import type {
  ParsePuzOptions,
  PuzBinaryInput,
  PuzChecksums,
  PuzDiagnostic,
  PuzDocument,
  PuzExtensionRecord,
  PuzParseResult,
  PuzRawString,
  PuzRawStrings,
  PuzWriteResult,
  ValidationMode,
  WritePuzOptions,
} from "./types.js";

interface EncodedStrings {
  title: Uint8Array;
  author: Uint8Array;
  copyright: Uint8Array;
  clues: Uint8Array[];
  notes: Uint8Array;
}

interface ParsedString {
  value: string;
  bytes: Uint8Array;
  next: number;
}

function diagnostic(
  code: string,
  severity: "warning" | "error",
  message: string,
  detail: Partial<Omit<PuzDiagnostic, "code" | "severity" | "message">> = {},
): PuzDiagnostic {
  return { code, severity, message, ...detail };
}

function baseGridFromBytes(bytes: Uint8Array): string {
  let result = "";
  for (const value of bytes) result += String.fromCharCode(value);
  return result;
}

function baseGridToBytes(value: string, name: string): Uint8Array {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code > 0xff) {
      throw new PuzEncodingError(
        `${name} cell ${index} cannot be represented by the one-byte .puz grid`,
      );
    }
    bytes[index] = code;
  }
  return bytes;
}

function tagFromBytes(bytes: Uint8Array): string {
  return baseGridFromBytes(bytes);
}

function versionParts(version: string): readonly [number, number] {
  const match = /^(\d)\.(\d)/.exec(version);
  if (match === null) return [0, 0];
  return [Number(match[1]), Number(match[2])];
}

function usesUtf8(version: string): boolean {
  return versionParts(version)[0] >= 2;
}

function notesAreChecksummed(version: string): boolean {
  const [major, minor] = versionParts(version);
  return major > 1 || (major === 1 && minor >= 3);
}

function decodeText(
  bytes: Uint8Array,
  version: string,
  offset: number,
  diagnostics: PuzDiagnostic[],
): string {
  if (!usesUtf8(version)) return decodeWindows1252(bytes);
  const report = decodeUtf8WithReport(bytes);
  if (report.hadErrors) {
    diagnostics.push(
      diagnostic(
        "INVALID_UTF8",
        "error",
        "Version 2.x text contains invalid UTF-8; replacement characters were used",
        { offset: offset + (report.errorOffset ?? 0) },
      ),
    );
  }
  return report.value;
}

function readZString(
  bytes: Uint8Array,
  start: number,
  version: string,
  diagnostics: PuzDiagnostic[],
  label: string,
): ParsedString {
  let end = start;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  if (end >= bytes.length) {
    throw new PuzParseError(`Missing NUL terminator after ${label}`, start);
  }
  const raw = bytes.slice(start, end);
  return {
    value: decodeText(raw, version, start, diagnostics),
    bytes: raw,
    next: end + 1,
  };
}

function canContainHeader(bytes: Uint8Array, start: number): boolean {
  if (start < 0 || start + HEADER_SIZE > bytes.length) return false;
  const width = bytes[start + 0x2c] ?? 0;
  const height = bytes[start + 0x2d] ?? 0;
  if (width === 0 || height === 0) return false;
  const cells = width * height;
  const stringsStart = start + HEADER_SIZE + cells * 2;
  if (stringsStart > bytes.length) return false;
  const clueCount = readUint16LE(bytes, start + 0x2e);
  let nulCount = 0;
  for (let index = stringsStart; index < bytes.length; index += 1) {
    if (bytes[index] === 0) {
      nulCount += 1;
      if (nulCount >= clueCount + 4) return true;
    }
  }
  return false;
}

function findHeaderCandidates(bytes: Uint8Array): number[] {
  const candidates: number[] = [];
  for (let index = 2; index + MAGIC_BYTES.length <= bytes.length; index += 1) {
    let matches = true;
    for (let part = 0; part < MAGIC_BYTES.length; part += 1) {
      if (bytes[index + part] !== MAGIC_BYTES[part]) {
        matches = false;
        break;
      }
    }
    if (matches && canContainHeader(bytes, index - 2)) candidates.push(index - 2);
  }
  return candidates;
}

function plausibleTag(bytes: Uint8Array, offset: number): boolean {
  for (let index = 0; index < 4; index += 1) {
    const value = bytes[offset + index] ?? 0;
    if (value < 0x20 || value > 0x7e) return false;
  }
  return true;
}

function parseExtensions(
  bytes: Uint8Array,
  start: number,
  diagnostics: PuzDiagnostic[],
): { extensions: PuzExtensionRecord[]; trailer: Uint8Array } {
  const extensions: PuzExtensionRecord[] = [];
  let offset = start;

  while (offset + 9 <= bytes.length && plausibleTag(bytes, offset)) {
    const length = readUint16LE(bytes, offset + 4);
    const end = offset + 8 + length;
    if (end >= bytes.length) {
      diagnostics.push(
        diagnostic(
          "MALFORMED_EXTENSION",
          "error",
          "An extension declares more data than remains in the file",
          { offset, extensionIndex: extensions.length },
        ),
      );
      break;
    }
    const tagBytes = bytes.slice(offset, offset + 4);
    extensions.push({
      tag: tagFromBytes(tagBytes),
      tagBytes,
      data: bytes.slice(offset + 8, end),
      checksum: readUint16LE(bytes, offset + 6),
      terminator: bytes[end] ?? 0,
      offset,
    });
    offset = end + 1;
  }

  return { extensions, trailer: bytes.slice(offset) };
}

function parseAt(
  bytes: Uint8Array,
  headerStart: number,
  diagnostics: PuzDiagnostic[],
): PuzDocument {
  const global = readUint16LE(bytes, headerStart);
  const cib = readUint16LE(bytes, headerStart + 0x0e);
  const masked = bytes.slice(headerStart + 0x10, headerStart + 0x18);
  const versionBytes = bytes.slice(headerStart + 0x18, headerStart + 0x1c);
  const nul = versionBytes.indexOf(0);
  const version = baseGridFromBytes(
    nul < 0 ? versionBytes : versionBytes.slice(0, nul),
  );
  if (!/^\d\.\d(?:[A-Za-z])?$/.test(version)) {
    diagnostics.push(
      diagnostic(
        "UNKNOWN_VERSION",
        "error",
        `Unrecognized .puz version ${JSON.stringify(version)}`,
        { offset: headerStart + 0x18 },
      ),
    );
  }

  const width = bytes[headerStart + 0x2c] ?? 0;
  const height = bytes[headerStart + 0x2d] ?? 0;
  const clueCount = readUint16LE(bytes, headerStart + 0x2e);
  const cells = width * height;
  let offset = headerStart + HEADER_SIZE;
  const solutionBytes = bytes.slice(offset, offset + cells);
  offset += cells;
  const fillBytes = bytes.slice(offset, offset + cells);
  offset += cells;

  const title = readZString(bytes, offset, version, diagnostics, "title");
  offset = title.next;
  const author = readZString(bytes, offset, version, diagnostics, "author");
  offset = author.next;
  const copyright = readZString(
    bytes,
    offset,
    version,
    diagnostics,
    "copyright",
  );
  offset = copyright.next;

  const clues: string[] = [];
  const rawClues: PuzRawString[] = [];
  for (let index = 0; index < clueCount; index += 1) {
    const clue = readZString(
      bytes,
      offset,
      version,
      diagnostics,
      `clue ${index + 1}`,
    );
    offset = clue.next;
    clues.push(clue.value);
    rawClues.push({ value: clue.value, bytes: clue.bytes });
  }
  const notes = readZString(bytes, offset, version, diagnostics, "notes");
  offset = notes.next;
  const parsedExtensions = parseExtensions(bytes, offset, diagnostics);

  return {
    width,
    height,
    solution: baseGridFromBytes(solutionBytes),
    fill: baseGridFromBytes(fillBytes),
    metadata: {
      title: title.value,
      author: author.value,
      copyright: copyright.value,
      notes: notes.value,
    },
    clues,
    header: {
      version,
      puzzleType: readUint16LE(bytes, headerStart + 0x30),
      solutionState: readUint16LE(bytes, headerStart + 0x32),
      scrambledChecksum: readUint16LE(bytes, headerStart + 0x1e),
      reserved1: bytes.slice(headerStart + 0x1c, headerStart + 0x1e),
      reserved2: bytes.slice(headerStart + 0x20, headerStart + 0x2c),
      storedChecksums: { global, cib, masked },
    },
    extensions: parsedExtensions.extensions,
    preamble: bytes.slice(0, headerStart),
    trailer: parsedExtensions.trailer,
    rawStrings: {
      title: { value: title.value, bytes: title.bytes },
      author: { value: author.value, bytes: author.bytes },
      copyright: { value: copyright.value, bytes: copyright.bytes },
      clues: rawClues,
      notes: { value: notes.value, bytes: notes.bytes },
    },
  };
}

function rawOrEncode(
  value: string,
  raw: PuzRawString | undefined,
  version: string,
  sourceVersion: string,
): Uint8Array {
  if (version === sourceVersion && raw?.value === value) return raw.bytes.slice();
  return usesUtf8(version)
    ? encodeUtf8(value)
    : encodeWindows1252(value);
}

function encodeStrings(document: PuzDocument, version: string): EncodedStrings {
  const raw = document.rawStrings;
  const sourceVersion = document.header.version;
  return {
    title: rawOrEncode(
      document.metadata.title,
      raw?.title,
      version,
      sourceVersion,
    ),
    author: rawOrEncode(
      document.metadata.author,
      raw?.author,
      version,
      sourceVersion,
    ),
    copyright: rawOrEncode(
      document.metadata.copyright,
      raw?.copyright,
      version,
      sourceVersion,
    ),
    clues: document.clues.map((clue, index) =>
      rawOrEncode(clue, raw?.clues[index], version, sourceVersion),
    ),
    notes: rawOrEncode(
      document.metadata.notes,
      raw?.notes,
      version,
      sourceVersion,
    ),
  };
}

function withNul(bytes: Uint8Array): Uint8Array {
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes);
  return result;
}

function checksumTextBytes(
  strings: EncodedStrings,
  version: string,
): Uint8Array {
  const parts: Uint8Array[] = [];
  if (strings.title.length > 0) parts.push(withNul(strings.title));
  if (strings.author.length > 0) parts.push(withNul(strings.author));
  if (strings.copyright.length > 0) parts.push(withNul(strings.copyright));
  for (const clue of strings.clues) if (clue.length > 0) parts.push(clue);
  if (notesAreChecksummed(version) && strings.notes.length > 0) {
    parts.push(withNul(strings.notes));
  }
  return concatBytes(parts);
}

function cibBytes(document: PuzDocument): Uint8Array {
  const result = new Uint8Array(8);
  result[0] = document.width;
  result[1] = document.height;
  writeUint16LE(result, 2, document.clues.length);
  writeUint16LE(result, 4, document.header.puzzleType);
  writeUint16LE(result, 6, document.header.solutionState);
  return result;
}

function computeChecksumsFromEncodedStrings(
  document: PuzDocument,
  version: string,
  encoded: EncodedStrings,
): PuzChecksums {
  const cib = cibBytes(document);
  const solution = baseGridToBytes(document.solution, "solution");
  const fill = baseGridToBytes(document.fill, "fill");
  const text = checksumTextBytes(encoded, version);
  return {
    cib: checksumRegion(cib),
    global: computeGlobalChecksum(cib, solution, fill, text),
    masked: computeMaskedChecksums(cib, solution, fill, text),
  };
}

/**
 * Compute the CIB, global, and masked checksums for a document as it would be
 * encoded under the selected file version.
 *
 * This does not mutate the document or compare the result with stored header
 * values.
 */
export function computeDocumentChecksums(
  document: PuzDocument,
  version = document.header.version,
): PuzChecksums {
  return computeChecksumsFromEncodedStrings(
    document,
    version,
    encodeStrings(document, version),
  );
}

function validateCoreStructure(document: PuzDocument): PuzDiagnostic[] {
  const diagnostics: PuzDiagnostic[] = [];
  const size = document.width * document.height;
  if (
    !Number.isInteger(document.width) ||
    !Number.isInteger(document.height) ||
    document.width < 1 ||
    document.width > 0xff ||
    document.height < 1 ||
    document.height > 0xff
  ) {
    diagnostics.push(
      diagnostic(
        "INVALID_DIMENSIONS",
        "error",
        "Width and height must be integers from 1 through 255",
        { actual: `${document.width}x${document.height}` },
      ),
    );
  }
  if (document.solution.length !== size) {
    diagnostics.push(
      diagnostic(
        "INVALID_SOLUTION_LENGTH",
        "error",
        "Solution length does not equal width times height",
        { expected: size, actual: document.solution.length },
      ),
    );
  }
  if (document.fill.length !== size) {
    diagnostics.push(
      diagnostic(
        "INVALID_FILL_LENGTH",
        "error",
        "Fill length does not equal width times height",
        { expected: size, actual: document.fill.length },
      ),
    );
  }
  if (document.solution.length === size && document.fill.length === size) {
    for (let index = 0; index < size; index += 1) {
      const solutionCell = document.solution[index];
      const fillCell = document.fill[index];
      const solutionBlock = isBlock(solutionCell);
      const fillBlock = isBlock(fillCell);
      if (
        solutionBlock !== fillBlock ||
        (solutionBlock && solutionCell !== fillCell)
      ) {
        diagnostics.push(
          diagnostic(
            "BLOCK_PATTERN_MISMATCH",
            "error",
            `Solution and fill have inconsistent block markers at cell ${index}`,
            { actual: index },
          ),
        );
        break;
      }
    }
  }
  if (document.clues.length > 0xffff) {
    diagnostics.push(
      diagnostic(
        "TOO_MANY_CLUES",
        "error",
        "The clue count exceeds the unsigned 16-bit header field",
        { expected: 0xffff, actual: document.clues.length },
      ),
    );
  }
  if (document.header.reserved1.length !== 2) {
    diagnostics.push(
      diagnostic(
        "INVALID_RESERVED_LENGTH",
        "error",
        "Header reserved1 must contain exactly two bytes",
        { expected: 2, actual: document.header.reserved1.length },
      ),
    );
  }
  if (document.header.reserved2.length !== 12) {
    diagnostics.push(
      diagnostic(
        "INVALID_RESERVED_LENGTH",
        "error",
        "Header reserved2 must contain exactly twelve bytes",
        { expected: 12, actual: document.header.reserved2.length },
      ),
    );
  }
  if (!/^\d\.\d(?:[A-Za-z])?$/.test(document.header.version)) {
    diagnostics.push(
      diagnostic(
        "UNKNOWN_VERSION",
        "error",
        "The version must have the form major.minor, optionally with a one-letter revision suffix",
        {
          offset: document.preamble.length + 0x18,
          actual: document.header.version,
        },
      ),
    );
  }

  const unsignedHeaderFields: readonly [string, number][] = [
    ["puzzleType", document.header.puzzleType],
    ["solutionState", document.header.solutionState],
    ["scrambledChecksum", document.header.scrambledChecksum],
    ["global checksum", document.header.storedChecksums.global],
    ["CIB checksum", document.header.storedChecksums.cib],
  ];
  for (const [name, value] of unsignedHeaderFields) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      diagnostics.push(
        diagnostic(
          "INVALID_HEADER_VALUE",
          "error",
          `${name} must be an unsigned 16-bit integer`,
          { actual: value },
        ),
      );
    }
  }
  if (document.header.storedChecksums.masked.length !== 8) {
    diagnostics.push(
      diagnostic(
        "INVALID_MASKED_CHECKSUM_LENGTH",
        "error",
        "The masked checksum field must contain exactly eight bytes",
        {
          expected: 8,
          actual: document.header.storedChecksums.masked.length,
        },
      ),
    );
  }

  const textFields: readonly (readonly [string, string])[] = [
    ["title", document.metadata.title],
    ["author", document.metadata.author],
    ["copyright", document.metadata.copyright],
    ...document.clues.map(
      (clue, index) => [`clue ${index + 1}`, clue] as const,
    ),
    ["notes", document.metadata.notes],
  ];
  for (const [name, value] of textFields) {
    if (value.includes("\0")) {
      diagnostics.push(
        diagnostic(
          "EMBEDDED_NUL",
          "error",
          `${name} cannot contain a NUL character`,
        ),
      );
    }
  }

  if (document.solution.length === size) {
    const entryCount = getEntries(document).length;
    if (entryCount !== document.clues.length) {
      diagnostics.push(
        diagnostic(
          "CLUE_COUNT_MISMATCH",
          "error",
          "The stored clue count does not match the entries derived from the grid",
          { expected: entryCount, actual: document.clues.length },
        ),
      );
    }
  }
  return diagnostics;
}

function validateStructure(document: PuzDocument): PuzDiagnostic[] {
  return [...validateCoreStructure(document), ...validateExtensions(document)];
}

function validateStoredChecksums(document: PuzDocument): PuzDiagnostic[] {
  let computed: PuzChecksums;
  try {
    computed = computeDocumentChecksums(document);
  } catch (error) {
    return [
      diagnostic(
        "CHECKSUM_UNAVAILABLE",
        "error",
        error instanceof Error ? error.message : "Checksums could not be computed",
      ),
    ];
  }
  const diagnostics: PuzDiagnostic[] = [];
  if (computed.global !== document.header.storedChecksums.global) {
    diagnostics.push(
      diagnostic("GLOBAL_CHECKSUM_MISMATCH", "error", "Global checksum mismatch", {
        offset: document.preamble.length,
        expected: computed.global,
        actual: document.header.storedChecksums.global,
      }),
    );
  }
  if (computed.cib !== document.header.storedChecksums.cib) {
    diagnostics.push(
      diagnostic("CIB_CHECKSUM_MISMATCH", "error", "CIB checksum mismatch", {
        offset: document.preamble.length + 0x0e,
        expected: computed.cib,
        actual: document.header.storedChecksums.cib,
      }),
    );
  }
  if (!bytesEqual(computed.masked, document.header.storedChecksums.masked)) {
    diagnostics.push(
      diagnostic(
        "MASKED_CHECKSUM_MISMATCH",
        "error",
        "One or more ICHEATED masked checksums do not match",
        { offset: document.preamble.length + 0x10 },
      ),
    );
  }
  return diagnostics;
}

function maybeThrowStrict(
  mode: ValidationMode,
  diagnostics: readonly PuzDiagnostic[],
): void {
  if (
    mode === "strict" &&
    diagnostics.some((item) => item.severity === "error")
  ) {
    throw new PuzValidationError(
      "The .puz file failed strict validation",
      diagnostics,
    );
  }
}

function appendUniqueDiagnostics(
  target: PuzDiagnostic[],
  additions: readonly PuzDiagnostic[],
): void {
  for (const addition of additions) {
    const duplicate = target.some(
      (current) =>
        current.code === addition.code &&
        current.offset === addition.offset &&
        current.extensionIndex === addition.extensionIndex,
    );
    if (!duplicate) target.push(addition);
  }
}

function chooseBestHeaderCandidate(
  bytes: Uint8Array,
  candidates: readonly number[],
): number {
  let best = candidates[0] ?? 0;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    try {
      const document = parseAt(bytes, candidate, []);
      const computed = computeDocumentChecksums(document);
      let score = 0;
      if (computed.global === document.header.storedChecksums.global) score += 4;
      if (computed.cib === document.header.storedChecksums.cib) score += 2;
      if (bytesEqual(computed.masked, document.header.storedChecksums.masked)) {
        score += 8;
      }
      score -= validateCoreStructure(document).filter(
        (item) => item.severity === "error",
      ).length;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    } catch {
      // A structurally plausible magic occurrence can still fail while its
      // mandatory strings are decoded. It ranks below any parseable candidate.
    }
  }
  return best;
}

/**
 * Parse an Across Lite `.puz` byte sequence into an immutable-style document.
 *
 * Validation defaults to `"report"`. Structural impossibilities throw even
 * when validation is disabled; recoverable defects are returned as diagnostics.
 *
 * @throws {PuzParseError} When mandatory binary structure cannot be decoded.
 * @throws {PuzValidationError} When `validation: "strict"` finds an error.
 */
export function parsePuz(
  input: PuzBinaryInput,
  options: ParsePuzOptions = {},
): PuzParseResult {
  const bytes = normalizeBinaryInput(input);
  const mode = options.validation ?? "report";
  const diagnostics: PuzDiagnostic[] = [];
  const candidates = findHeaderCandidates(bytes);
  if (candidates.length === 0) {
    throw new PuzParseError(
      "Input does not contain a structurally plausible ACROSS&DOWN header",
    );
  }
  const selected =
    candidates.length > 1 && mode !== "none"
      ? chooseBestHeaderCandidate(bytes, candidates)
      : candidates[0];
  if (candidates.length > 1) {
    diagnostics.push(
      diagnostic(
        "MULTIPLE_HEADERS",
        "warning",
        mode === "none"
          ? "Multiple plausible .puz headers were found; the first was used because checksum validation is disabled"
          : "Multiple plausible .puz headers were found; the strongest checksum and structure match was used",
        {
          expected: `header at byte ${selected ?? 0}`,
          actual: candidates.length,
        },
      ),
    );
  }
  const first = selected;
  if (first === undefined) throw new PuzParseError("No .puz header found");
  const document = parseAt(bytes, first, diagnostics);
  if (mode !== "none") {
    appendUniqueDiagnostics(diagnostics, validateStructure(document));
    appendUniqueDiagnostics(diagnostics, validateStoredChecksums(document));
  }
  maybeThrowStrict(mode, diagnostics);
  return { document, diagnostics };
}

function selectWriteVersion(
  document: PuzDocument,
  requested: WritePuzOptions["version"],
  diagnostics: PuzDiagnostic[],
): string {
  const text = [
    document.metadata.title,
    document.metadata.author,
    document.metadata.copyright,
    ...document.clues,
    document.metadata.notes,
  ];
  const needsUtf8 = text.some((value) => !canEncodeWindows1252(value));
  let version =
    requested === undefined || requested === "preserve"
      ? document.header.version
      : requested === "auto"
        ? needsUtf8
          ? "2.0"
          : document.header.version
        : requested;

  if (needsUtf8 && !usesUtf8(version)) {
    if (requested !== undefined && requested !== "auto" && requested !== "preserve") {
      throw new PuzEncodingError(
        `Text cannot be encoded in version ${version}; choose version 2.0`,
      );
    }
    diagnostics.push(
      diagnostic(
        "VERSION_UPGRADED",
        "warning",
        "The file was upgraded to .puz version 2.0 to preserve Unicode text",
        { expected: "2.0", actual: version },
      ),
    );
    version = "2.0";
  }
  if (!/^\d\.\d(?:[A-Za-z])?$/.test(version)) {
    throw new PuzEncodingError(
      "The output version must have the form major.minor, optionally with a one-letter revision suffix",
    );
  }
  return version;
}

function tagBytes(extension: PuzExtensionRecord): Uint8Array {
  if (extension.tagBytes.length === 4) {
    return extension.tagBytes.slice();
  }
  if (extension.tag.length !== 4) {
    throw new PuzEncodingError("Extension tags must contain exactly four bytes");
  }
  return baseGridToBytes(extension.tag, "extension tag");
}

function extensionEnvelopeIsValid(extension: PuzExtensionRecord): boolean {
  return (
    extension.tagBytes.length === 4 &&
    tagFromBytes(extension.tagBytes) === extension.tag &&
    extension.terminator === 0 &&
    checksumRegion(extension.data) === extension.checksum
  );
}

function isWellFormedRtblText(value: string): boolean {
  if (value.includes("\0")) return false;
  const parts = value.split(";");
  if (parts[parts.length - 1] === "") parts.pop();
  const keys = new Set<number>();
  return parts.every((part) => {
    const colon = part.indexOf(":");
    if (colon < 0) return false;
    const keyText = part.slice(0, colon).trim();
    const answer = part.slice(colon + 1);
    if (!/^\d+$/.test(keyText) || answer.length === 0) return false;
    const key = Number(keyText);
    if (!Number.isInteger(key) || key < 0 || key > 254 || keys.has(key)) {
      return false;
    }
    keys.add(key);
    return true;
  });
}

function isWellFormedRusrData(data: Uint8Array, cellCount: number): boolean {
  if (cellCount === 0) return data.length === 0;
  if (data.length === 0 || data[data.length - 1] !== 0) return false;
  let terminators = 0;
  for (const byte of data) if (byte === 0) terminators += 1;
  return terminators === cellCount;
}

function transcodeTextExtensions(
  document: PuzDocument,
  version: string,
  diagnostics: PuzDiagnostic[],
): readonly PuzExtensionRecord[] {
  if (usesUtf8(document.header.version) === usesUtf8(version)) {
    return document.extensions;
  }

  let changed = 0;
  const extensions = document.extensions.map((extension) => {
    if (
      !extensionEnvelopeIsValid(extension) ||
      (extension.tag !== ExtensionTag.RebusSolutions &&
        extension.tag !== ExtensionTag.RebusFill)
    ) {
      return extension;
    }

    let value: string;
    try {
      value = usesUtf8(document.header.version)
        ? decodeUtf8(extension.data)
        : decodeWindows1252(extension.data);
    } catch {
      return extension;
    }
    if (
      extension.tag === ExtensionTag.RebusSolutions
        ? !isWellFormedRtblText(value)
        : !isWellFormedRusrData(
            extension.data,
            document.width * document.height,
          )
    ) {
      return extension;
    }

    let data: Uint8Array;
    try {
      data = usesUtf8(version)
        ? encodeUtf8(value)
        : encodeWindows1252(value);
    } catch (error) {
      throw new PuzEncodingError(
        `Extension ${extension.tag} cannot be encoded for version ${version}: ${
          error instanceof Error ? error.message : "unsupported text"
        }`,
      );
    }
    changed += 1;
    return {
      tag: extension.tag,
      tagBytes: extension.tagBytes,
      data,
      checksum: checksumRegion(data),
      terminator: extension.terminator,
    };
  });

  if (changed > 0) {
    diagnostics.push(
      diagnostic(
        "EXTENSIONS_TRANSCODED",
        "warning",
        `${changed} textual rebus extension${changed === 1 ? " was" : "s were"} transcoded for .puz version ${version}`,
        { actual: changed },
      ),
    );
  }
  return extensions;
}

function buildExtensionBytes(
  extensions: readonly PuzExtensionRecord[],
  startOffset: number,
): { bytes: Uint8Array; extensions: PuzExtensionRecord[] } {
  const parts: Uint8Array[] = [];
  const updated: PuzExtensionRecord[] = [];
  let offset = startOffset;
  for (const extension of extensions) {
    if (extension.data.length > 0xffff) {
      throw new PuzEncodingError(
        `Extension ${extension.tag} exceeds the 65535-byte length field`,
      );
    }
    const tag = tagBytes(extension);
    // Raw records own their stored checksum. Typed and raw edit helpers create
    // a fresh record with a recomputed checksum, while untouched malformed or
    // vendor records must remain byte-for-byte preservable.
    const checksum = extension.checksum;
    const header = new Uint8Array(8);
    header.set(tag);
    writeUint16LE(header, 4, extension.data.length);
    writeUint16LE(header, 6, checksum);
    parts.push(header, extension.data, Uint8Array.of(extension.terminator));
    updated.push({
      ...extension,
      tagBytes: tag,
      data: extension.data.slice(),
      checksum,
      offset,
    });
    offset += header.length + extension.data.length + 1;
  }
  return { bytes: concatBytes(parts), extensions: updated };
}

/**
 * Serialize a document, normalize its core checksums, and return both the bytes
 * and the normalized document that was written.
 *
 * Windows-1252 text that requires Unicode automatically upgrades to version
 * 2.0 unless an incompatible explicit output version was requested.
 *
 * @throws {PuzValidationError} When core invariants or strict validation fail.
 * @throws {PuzEncodingError} When requested output encoding cannot represent the data.
 */
export function writePuz(
  inputDocument: PuzDocument,
  options: WritePuzOptions = {},
): PuzWriteResult {
  const coreDiagnostics = validateCoreStructure(inputDocument);
  const diagnostics = [
    ...coreDiagnostics,
    ...validateExtensions(inputDocument),
  ];
  const mode = options.validation ?? "report";
  if (
    coreDiagnostics.some((item) => item.severity === "error") ||
    (mode === "strict" &&
      diagnostics.some((item) => item.severity === "error"))
  ) {
    throw new PuzValidationError("The document cannot be serialized", diagnostics);
  }

  const version = selectWriteVersion(inputDocument, options.version, diagnostics);
  const strings = encodeStrings(inputDocument, version);
  const extensions = transcodeTextExtensions(
    inputDocument,
    version,
    diagnostics,
  );
  const documentForChecksum: PuzDocument = {
    ...inputDocument,
    header: { ...inputDocument.header, version },
  };
  const checksums = computeChecksumsFromEncodedStrings(
    documentForChecksum,
    version,
    strings,
  );
  const solution = baseGridToBytes(inputDocument.solution, "solution");
  const fill = baseGridToBytes(inputDocument.fill, "fill");

  const header = new Uint8Array(HEADER_SIZE);
  writeUint16LE(header, 0x00, checksums.global);
  header.set(MAGIC_BYTES, 0x02);
  writeUint16LE(header, 0x0e, checksums.cib);
  header.set(checksums.masked, 0x10);
  const versionBytes = baseGridToBytes(
    version.length === 3 ? `${version}\0` : version,
    "version",
  );
  if (versionBytes.length !== 4) {
    throw new PuzEncodingError("The version field must occupy exactly four bytes");
  }
  header.set(versionBytes, 0x18);
  header.set(inputDocument.header.reserved1, 0x1c);
  writeUint16LE(header, 0x1e, inputDocument.header.scrambledChecksum);
  header.set(inputDocument.header.reserved2, 0x20);
  header[0x2c] = inputDocument.width;
  header[0x2d] = inputDocument.height;
  writeUint16LE(header, 0x2e, inputDocument.clues.length);
  writeUint16LE(header, 0x30, inputDocument.header.puzzleType);
  writeUint16LE(header, 0x32, inputDocument.header.solutionState);

  const stringParts: Uint8Array[] = [
    withNul(strings.title),
    withNul(strings.author),
    withNul(strings.copyright),
    ...strings.clues.map(withNul),
    withNul(strings.notes),
  ];
  const extensionStart =
    inputDocument.preamble.length +
    header.length +
    solution.length +
    fill.length +
    stringParts.reduce((total, part) => total + part.length, 0);
  const extensionResult = buildExtensionBytes(
    extensions,
    extensionStart,
  );
  const bytes = concatBytes([
    inputDocument.preamble,
    header,
    solution,
    fill,
    ...stringParts,
    extensionResult.bytes,
    inputDocument.trailer,
  ]);

  const rawStrings: PuzRawStrings = {
    title: { value: inputDocument.metadata.title, bytes: strings.title.slice() },
    author: { value: inputDocument.metadata.author, bytes: strings.author.slice() },
    copyright: {
      value: inputDocument.metadata.copyright,
      bytes: strings.copyright.slice(),
    },
    clues: inputDocument.clues.map((value, index) => ({
      value,
      bytes: strings.clues[index]?.slice() ?? new Uint8Array(),
    })),
    notes: { value: inputDocument.metadata.notes, bytes: strings.notes.slice() },
  };
  const document: PuzDocument = {
    ...inputDocument,
    header: {
      ...inputDocument.header,
      version,
      storedChecksums: checksums,
      reserved1: inputDocument.header.reserved1.slice(),
      reserved2: inputDocument.header.reserved2.slice(),
    },
    extensions: extensionResult.extensions,
    preamble: inputDocument.preamble.slice(),
    trailer: inputDocument.trailer.slice(),
    rawStrings,
  };

  return { bytes, document, diagnostics };
}

/**
 * Validate encoded bytes or a document without throwing.
 *
 * Byte input includes stored core-checksum verification. Document input checks
 * logical invariants and raw extension records because immutable edits retain
 * historical header checksum values until {@link writePuz} runs.
 */
export function validatePuz(
  input: PuzBinaryInput | PuzDocument,
): readonly PuzDiagnostic[] {
  if (
    typeof input === "object" &&
    input !== null &&
    "solution" in input &&
    "header" in input
  ) {
    const document = input as PuzDocument;
    // A parsed document retains the checksum bytes from its source, while
    // immutable edits intentionally leave those historical values untouched
    // until writePuz normalizes them. Document validation therefore checks the
    // logical model and raw extension records; byte-level core checksums are
    // validated when the input is binary.
    return validateStructure(document);
  }
  try {
    return parsePuz(input as PuzBinaryInput, { validation: "report" }).diagnostics;
  } catch (error) {
    return [
      diagnostic(
        "STRUCTURE_INVALID",
        "error",
        error instanceof Error ? error.message : "Input is not a valid .puz file",
        error instanceof PuzParseError && error.offset !== undefined
          ? { offset: error.offset }
          : {},
      ),
    ];
  }
}
