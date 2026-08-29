import {
  BLOCK,
  DIAGRAMLESS_BLOCK,
  ExtensionTag,
  GridMarkup,
} from "./constants.js";
import { checksumRegion } from "./checksum.js";
import {
  canEncodeWindows1252,
  decodePuzText,
  encodePuzText,
  encodingForVersion,
} from "./encoding.js";
import type {
  PuzDiagnostic,
  PuzDocument,
  PuzExtensionRecord,
  PuzRebus,
  PuzTimer,
} from "./types.js";

const KNOWN_MARKUP_MASK =
  GridMarkup.PreviouslyIncorrect |
  GridMarkup.Incorrect |
  GridMarkup.Revealed |
  GridMarkup.Circled;

/** Optional raw framing values for extension creation and replacement. */
export interface ExtensionWriteOptions {
  readonly checksum?: number;
  readonly terminator?: number;
  readonly tagBytes?: Uint8Array;
}

type PayloadParser<T> = (data: Uint8Array, document: PuzDocument) => T | undefined;

/** Return all extension records, optionally restricted to an exact four-byte tag. */
export function getExtensions(
  document: PuzDocument,
  tag?: string,
): readonly PuzExtensionRecord[] {
  return tag === undefined
    ? document.extensions.slice()
    : document.extensions.filter((extension) => extension.tag === tag);
}

/**
 * Append an exact raw record or a conventional record from a tag and payload.
 *
 * The tag/payload overload computes the checksum unless one is supplied.
 */
export function appendExtension(
  document: PuzDocument,
  record: PuzExtensionRecord,
): PuzDocument;
export function appendExtension(
  document: PuzDocument,
  tag: string,
  data: Uint8Array,
  options?: ExtensionWriteOptions,
): PuzDocument;
export function appendExtension(
  document: PuzDocument,
  recordOrTag: PuzExtensionRecord | string,
  data?: Uint8Array,
  options: ExtensionWriteOptions = {},
): PuzDocument {
  const record =
    typeof recordOrTag === "string"
      ? makeExtensionRecord(recordOrTag, requireData(data), options)
      : cloneExtensionRecord(recordOrTag);

  return withExtensions(document, [...document.extensions, record]);
}

/**
 * Replace the last raw record with the same tag, or append when none exists.
 *
 * Typed setters use stricter last-well-formed selection rules.
 */
export function updateExtension(
  document: PuzDocument,
  record: PuzExtensionRecord,
): PuzDocument;
export function updateExtension(
  document: PuzDocument,
  tag: string,
  data: Uint8Array,
  options?: ExtensionWriteOptions,
): PuzDocument;
export function updateExtension(
  document: PuzDocument,
  recordOrTag: PuzExtensionRecord | string,
  data?: Uint8Array,
  options: ExtensionWriteOptions = {},
): PuzDocument {
  const record =
    typeof recordOrTag === "string"
      ? makeExtensionRecord(recordOrTag, requireData(data), options)
      : cloneExtensionRecord(recordOrTag);
  const extensions = document.extensions.slice();
  const index = findLastIndex(extensions, (candidate) => candidate.tag === record.tag);

  if (index < 0) extensions.push(record);
  else extensions[index] = record;

  return withExtensions(document, extensions);
}

/** Remove every occurrence of a tag without reordering the remaining records. */
export function removeExtensions(document: PuzDocument, tag: string): PuzDocument {
  const extensions = document.extensions.filter((extension) => extension.tag !== tag);
  return extensions.length === document.extensions.length
    ? document
    : withExtensions(document, extensions);
}

/** Decode the last structurally valid GRBS/RTBL/RUSR records. */
export function getRebus(document: PuzDocument): PuzRebus | undefined {
  const cellCount = getCellCount(document);
  const table = selectParsedExtension(document, ExtensionTag.Rebus, (data) =>
    data.length === cellCount ? data.slice() : undefined,
  );
  const solutions = selectParsedExtension(document, ExtensionTag.RebusSolutions, parseRtbl);
  const fill = selectParsedExtension(document, ExtensionTag.RebusFill, parseRusr);

  if (table === undefined && solutions === undefined && fill === undefined) return undefined;

  return {
    table: table ?? new Uint8Array(cellCount),
    solutions: solutions ?? new Map<number, string>(),
    fill: fill ?? Array<string>(cellCount).fill(""),
  };
}

/** Assign a rebus solution to a cell, sharing an existing RTBL key when possible. */
export function setRebusSolution(
  document: PuzDocument,
  cellIndex: number,
  solution: string,
): PuzDocument {
  assertCellIndex(document, cellIndex);
  assertRtblValue(solution);
  if (
    document.solution[cellIndex] === BLOCK ||
    document.solution[cellIndex] === DIAGRAMLESS_BLOCK
  ) {
    throw new RangeError(`Cell ${cellIndex} is a block and cannot hold a rebus`);
  }

  const rebus = mutableRebus(document);
  const previousKey = (rebus.table[cellIndex] ?? 0) - 1;
  const matchingKey = findMapKey(rebus.solutions, solution);
  let key: number;

  if (matchingKey !== undefined) {
    key = matchingKey;
  } else if (previousKey >= 0 && countTableKey(rebus.table, previousKey) <= 1) {
    key = previousKey;
    rebus.solutions.set(key, solution);
  } else {
    key = firstAvailableRebusKey(rebus.solutions, rebus.table);
    rebus.solutions.set(key, solution);
  }

  rebus.table[cellIndex] = key + 1;

  if (
    previousKey >= 0 &&
    previousKey !== key &&
    countTableKey(rebus.table, previousKey) === 0
  ) {
    rebus.solutions.delete(previousKey);
  }

  return writeRebus(document, rebus);
}

/** Clear a cell's rebus assignment, its user entry, and an RTBL key no longer in use. */
export function removeRebusSolution(
  document: PuzDocument,
  cellIndex: number,
): PuzDocument {
  assertCellIndex(document, cellIndex);
  const current = getRebus(document);
  if (current === undefined || current.table[cellIndex] === 0) return document;

  const rebus = mutableRebus(document);
  const previousKey = (rebus.table[cellIndex] ?? 0) - 1;
  rebus.table[cellIndex] = 0;
  rebus.fill[cellIndex] = "";

  if (previousKey >= 0 && countTableKey(rebus.table, previousKey) === 0) {
    rebus.solutions.delete(previousKey);
  }

  return writeRebus(document, rebus);
}

/** Return a non-empty user rebus entry for a rebus cell. */
export function getRebusFill(
  document: PuzDocument,
  cellIndex: number,
): string | undefined {
  assertCellIndex(document, cellIndex);
  const rebus = getRebus(document);
  if (rebus === undefined || rebus.table[cellIndex] === 0) return undefined;
  return rebus.fill[cellIndex] || undefined;
}

/** Set or clear a user entry for an existing rebus cell. */
export function setRebusFill(
  document: PuzDocument,
  cellIndex: number,
  value: string,
): PuzDocument {
  assertCellIndex(document, cellIndex);
  if (value.includes("\0")) throw new TypeError("Rebus fill cannot contain a NUL character");

  const rebus = mutableRebus(document);
  if (rebus.table[cellIndex] === 0) {
    throw new RangeError(`Cell ${cellIndex} is not a rebus cell`);
  }

  rebus.fill[cellIndex] = value;
  return writeRebus(document, rebus);
}

/** Get a copy of the effective grid-markup byte array. */
export function getMarkup(document: PuzDocument): Uint8Array {
  const cellCount = getCellCount(document);
  return (
    selectParsedExtension(document, ExtensionTag.Markup, (data) =>
      data.length === cellCount ? data.slice() : undefined,
    ) ?? new Uint8Array(cellCount)
  );
}

/** Return the effective raw GEXT markup byte for one cell. */
export function getCellMarkup(document: PuzDocument, cellIndex: number): number {
  assertCellIndex(document, cellIndex);
  return getMarkup(document)[cellIndex] ?? 0;
}

/** Replace known markup flags while retaining every unrecognized bit. */
export function setCellMarkup(
  document: PuzDocument,
  cellIndex: number,
  markup: number,
): PuzDocument {
  assertCellIndex(document, cellIndex);
  assertByte(markup, "markup");

  const data = getMarkup(document);
  const previous = data[cellIndex] ?? 0;
  data[cellIndex] = (previous & ~KNOWN_MARKUP_MASK) | (markup & KNOWN_MARKUP_MASK);
  return upsertTypedExtension(
    document,
    ExtensionTag.Markup,
    data,
    (candidate) => candidate.length === getCellCount(document),
  );
}

/** Decode the last structurally valid timer record. */
export function getTimer(document: PuzDocument): PuzTimer | undefined {
  return selectParsedExtension(document, ExtensionTag.Timer, parseTimer);
}

/**
 * Set elapsed time and running state in the effective LTIM record.
 *
 * The numeric overload accepts elapsed seconds and an optional running flag.
 */
export function setTimer(document: PuzDocument, timer: PuzTimer): PuzDocument;
export function setTimer(
  document: PuzDocument,
  elapsedSeconds: number,
  running?: boolean,
): PuzDocument;
export function setTimer(
  document: PuzDocument,
  timerOrSeconds: PuzTimer | number,
  running = false,
): PuzDocument {
  const timer =
    typeof timerOrSeconds === "number"
      ? { elapsedSeconds: timerOrSeconds, running }
      : timerOrSeconds;
  assertElapsedSeconds(timer.elapsedSeconds);

  const data = asciiEncode(`${timer.elapsedSeconds},${timer.running ? 0 : 1}`);
  return upsertTypedExtension(document, ExtensionTag.Timer, data, (candidate) =>
    parseTimer(candidate) === undefined ? false : true,
  );
}

/** Remove every LTIM record. */
export function removeTimer(document: PuzDocument): PuzDocument {
  return removeExtensions(document, ExtensionTag.Timer);
}

/** Validate raw framing, known payloads, duplicates, and rebus cross-references. */
export function validateExtensions(document: PuzDocument): readonly PuzDiagnostic[] {
  const diagnostics: PuzDiagnostic[] = [];
  const cellCount = getCellCount(document);
  const indexesByTag = new Map<string, number[]>();

  for (let index = 0; index < document.extensions.length; index += 1) {
    const extension = document.extensions[index];
    if (extension === undefined) continue;

    const indexes = indexesByTag.get(extension.tag) ?? [];
    indexes.push(index);
    indexesByTag.set(extension.tag, indexes);

    if (extension.tag.length !== 4 || extension.tagBytes.length !== 4) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_INVALID_TAG",
          "error",
          `Extension tag ${JSON.stringify(extension.tag)} is not four bytes`,
          4,
          extension.tagBytes.length,
        ),
      );
    } else if (!tagBytesMatch(extension.tag, extension.tagBytes)) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_TAG_MISMATCH",
          "error",
          `Extension tag ${JSON.stringify(extension.tag)} does not match its raw bytes`,
        ),
      );
    }

    if (extension.data.length > 0xffff) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_DATA_TOO_LONG",
          "error",
          `Extension ${extension.tag} exceeds the 16-bit payload limit`,
          0xffff,
          extension.data.length,
        ),
      );
    }

    if (extension.terminator !== 0) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_INVALID_TERMINATOR",
          "error",
          `Extension ${extension.tag} has a non-NUL terminator`,
          0,
          extension.terminator,
        ),
      );
    }

    const actualChecksum = dataChecksum(extension.data);
    if (extension.checksum !== actualChecksum) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_CHECKSUM_MISMATCH",
          "error",
          `Extension ${extension.tag} checksum does not match its payload`,
          actualChecksum,
          extension.checksum,
        ),
      );
    }

    validateKnownPayload(document, extension, index, cellCount, diagnostics);
  }

  for (const [tag, indexes] of indexesByTag) {
    if (indexes.length < 2) continue;
    const lastIndex = indexes[indexes.length - 1];
    if (lastIndex === undefined) continue;
    const extension = document.extensions[lastIndex];
    if (extension === undefined) continue;
    diagnostics.push(
      extensionDiagnostic(
        extension,
        lastIndex,
        "EXTENSION_DUPLICATE",
        "warning",
        `Extension ${tag} occurs ${indexes.length} times; typed access uses the last well-formed occurrence`,
        1,
        indexes.length,
      ),
    );
  }

  validateRebusRelationships(document, diagnostics);
  return diagnostics;
}

function validateKnownPayload(
  document: PuzDocument,
  extension: PuzExtensionRecord,
  index: number,
  cellCount: number,
  diagnostics: PuzDiagnostic[],
): void {
  if (extension.tag === ExtensionTag.Rebus || extension.tag === ExtensionTag.Markup) {
    if (extension.data.length !== cellCount) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_GRID_SIZE_MISMATCH",
          "error",
          `Extension ${extension.tag} must contain exactly one byte per grid cell`,
          cellCount,
          extension.data.length,
        ),
      );
    }
    return;
  }

  if (extension.tag === ExtensionTag.RebusSolutions) {
    if (parseRtbl(extension.data, document) === undefined) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_INVALID_RTBL",
          "error",
          "RTBL must be an encoded sequence of unique numeric-key/value pairs",
        ),
      );
    }
    return;
  }

  if (extension.tag === ExtensionTag.RebusFill) {
    if (parseRusr(extension.data, document) === undefined) {
      diagnostics.push(
        extensionDiagnostic(
          extension,
          index,
          "EXTENSION_INVALID_RUSR",
          "error",
          "RUSR must contain exactly one NUL-terminated encoded string per grid cell",
        ),
      );
    }
    return;
  }

  if (extension.tag === ExtensionTag.Timer && parseTimer(extension.data) === undefined) {
    diagnostics.push(
      extensionDiagnostic(
        extension,
        index,
        "EXTENSION_INVALID_LTIM",
        "error",
        "LTIM must contain a non-negative integer and a 0 (running) or 1 (stopped) status",
      ),
    );
  }
}

function validateRebusRelationships(
  document: PuzDocument,
  diagnostics: PuzDiagnostic[],
): void {
  const rebus = getRebus(document);
  if (rebus === undefined) return;

  const missingKeys = new Set<number>();
  let blockRebusCount = 0;
  for (let index = 0; index < rebus.table.length; index += 1) {
    const storedKey = rebus.table[index] ?? 0;
    if (storedKey > 0 && !rebus.solutions.has(storedKey - 1)) {
      missingKeys.add(storedKey - 1);
    }
    if (
      storedKey > 0 &&
      (document.solution[index] === BLOCK ||
        document.solution[index] === DIAGRAMLESS_BLOCK)
    ) {
      blockRebusCount += 1;
    }
  }

  if (missingKeys.size > 0) {
    diagnostics.push({
      code: "EXTENSION_REBUS_KEY_MISSING",
      severity: "warning",
      message: `GRBS references missing RTBL key(s): ${[...missingKeys].sort((a, b) => a - b).join(", ")}`,
    });
  }
  if (blockRebusCount > 0) {
    diagnostics.push({
      code: "EXTENSION_REBUS_ON_BLOCK",
      severity: "warning",
      message: `GRBS marks ${blockRebusCount} block cell${blockRebusCount === 1 ? "" : "s"} as rebus entries`,
      actual: blockRebusCount,
    });
  }

  let orphanFillCount = 0;
  for (let index = 0; index < rebus.fill.length; index += 1) {
    if (rebus.fill[index] && rebus.table[index] === 0) orphanFillCount += 1;
  }
  if (orphanFillCount > 0) {
    diagnostics.push({
      code: "EXTENSION_REBUS_FILL_WITHOUT_CELL",
      severity: "warning",
      message: `RUSR contains ${orphanFillCount} non-empty entr${orphanFillCount === 1 ? "y" : "ies"} for non-rebus cells`,
      actual: orphanFillCount,
    });
  }
}

function selectParsedExtension<T>(
  document: PuzDocument,
  tag: string,
  parse: PayloadParser<T>,
): T | undefined {
  for (let index = document.extensions.length - 1; index >= 0; index -= 1) {
    const extension = document.extensions[index];
    if (
      extension === undefined ||
      !hasValidEnvelope(extension, tag)
    ) {
      continue;
    }
    const parsed = parse(extension.data, document);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function upsertTypedExtension(
  document: PuzDocument,
  tag: string,
  data: Uint8Array,
  isWellFormed: (data: Uint8Array) => boolean,
): PuzDocument {
  const extensions = document.extensions.slice();
  const index = findLastIndex(
    extensions,
    (extension) =>
      hasValidEnvelope(extension, tag) &&
      isWellFormed(extension.data),
  );
  const record = makeExtensionRecord(tag, data);

  if (index < 0) extensions.push(record);
  else extensions[index] = record;

  return withExtensions(document, extensions);
}

function mutableRebus(document: PuzDocument): {
  table: Uint8Array;
  solutions: Map<number, string>;
  fill: string[];
} {
  const cellCount = getCellCount(document);
  const rebus = getRebus(document);
  return {
    table: rebus?.table.slice() ?? new Uint8Array(cellCount),
    solutions: new Map(rebus?.solutions ?? []),
    fill: rebus === undefined ? Array<string>(cellCount).fill("") : [...rebus.fill],
  };
}

function writeRebus(
  originalDocument: PuzDocument,
  rebus: { table: Uint8Array; solutions: Map<number, string>; fill: string[] },
): PuzDocument {
  const strings = [...rebus.solutions.values(), ...rebus.fill];
  const requiresUtf8 =
    !isUtf8Document(originalDocument) &&
    strings.some((value) => !canEncodeWindows1252(value));
  let document = requiresUtf8 ? upgradeToUtf8(originalDocument) : originalDocument;
  const rtblData = encodeText(document, serializeRtbl(rebus.solutions));
  const rusrData = serializeRusr(document, rebus.fill);
  const cellCount = getCellCount(document);

  document = upsertTypedExtension(
    document,
    ExtensionTag.Rebus,
    rebus.table,
    (data) => data.length === cellCount,
  );

  if (rebus.solutions.size > 0 || hasExtension(originalDocument, ExtensionTag.RebusSolutions)) {
    document = upsertTypedExtension(
      document,
      ExtensionTag.RebusSolutions,
      rtblData,
      (data) => parseRtbl(data, originalDocument) !== undefined,
    );
  }

  if (rebus.fill.some(Boolean) || hasExtension(originalDocument, ExtensionTag.RebusFill)) {
    document = upsertTypedExtension(
      document,
      ExtensionTag.RebusFill,
      rusrData,
      (data) => parseRusr(data, originalDocument) !== undefined,
    );
  }

  return document;
}

function parseRtbl(data: Uint8Array, document: PuzDocument): Map<number, string> | undefined {
  const text = decodeText(document, data);
  if (text === undefined || text.includes("\0")) return undefined;
  if (text === "") return new Map<number, string>();

  const parts = text.split(";");
  if (parts[parts.length - 1] === "") parts.pop();
  const solutions = new Map<number, string>();

  for (const part of parts) {
    if (part === "") return undefined;
    const colon = part.indexOf(":");
    if (colon < 0) return undefined;
    const keyText = part.slice(0, colon).trim();
    const value = part.slice(colon + 1);
    if (!/^\d+$/.test(keyText) || value === "" || value.includes(";")) return undefined;
    const key = Number(keyText);
    if (!Number.isInteger(key) || key < 0 || key > 254 || solutions.has(key)) return undefined;
    solutions.set(key, value);
  }

  return solutions;
}

function serializeRtbl(solutions: ReadonlyMap<number, string>): string {
  let result = "";
  for (const [key, value] of solutions) {
    result += `${String(key).padStart(2, " ")}:${value};`;
  }
  return result;
}

function parseRusr(data: Uint8Array, document: PuzDocument): string[] | undefined {
  const cellCount = getCellCount(document);
  const fill: string[] = [];
  let start = 0;

  for (let index = 0; index < data.length; index += 1) {
    if (data[index] !== 0) continue;
    const value = decodeText(document, data.subarray(start, index));
    if (value === undefined) return undefined;
    fill.push(value);
    start = index + 1;
  }

  if (start !== data.length || fill.length !== cellCount) return undefined;
  return fill;
}

function serializeRusr(document: PuzDocument, fill: readonly string[]): Uint8Array {
  const encoded = fill.map((value) => encodeText(document, value));
  const length = encoded.reduce((sum, value) => sum + value.length + 1, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const value of encoded) {
    result.set(value, offset);
    offset += value.length + 1;
  }
  return result;
}

function parseTimer(data: Uint8Array): PuzTimer | undefined {
  let text = "";
  for (const byte of data) {
    if (byte > 0x7f) return undefined;
    text += String.fromCharCode(byte);
  }
  const match = /^(0|[1-9]\d*),([01])$/.exec(text);
  if (match === null) return undefined;
  const elapsedSeconds = Number(match[1]);
  if (!Number.isSafeInteger(elapsedSeconds)) return undefined;
  return { elapsedSeconds, running: match[2] === "0" };
}

function upgradeToUtf8(document: PuzDocument): PuzDocument {
  const extensions = document.extensions.map((extension) => {
    if (!hasValidEnvelope(extension, extension.tag)) return extension;
    const isRtbl = extension.tag === ExtensionTag.RebusSolutions;
    const isRusr = extension.tag === ExtensionTag.RebusFill;
    if (!isRtbl && !isRusr) return extension;
    if (
      (isRtbl && parseRtbl(extension.data, document) === undefined) ||
      (isRusr && parseRusr(extension.data, document) === undefined)
    ) {
      return extension;
    }
    const value = decodeText(document, extension.data);
    if (value === undefined) return extension;
    const data = new TextEncoder().encode(value);
    return {
      tag: extension.tag,
      tagBytes: extension.tagBytes.slice(),
      data,
      checksum: dataChecksum(data),
      terminator: extension.terminator,
    };
  });
  return {
    width: document.width,
    height: document.height,
    solution: document.solution,
    fill: document.fill,
    metadata: document.metadata,
    clues: document.clues,
    header: { ...document.header, version: "2.0" },
    extensions,
    preamble: document.preamble,
    trailer: document.trailer,
  };
}

function encodeText(document: PuzDocument, value: string): Uint8Array {
  return encodePuzText(value, document.header.version);
}

function decodeText(document: PuzDocument, data: Uint8Array): string | undefined {
  try {
    return decodePuzText(data, document.header.version);
  } catch {
    return undefined;
  }
}

function isUtf8Document(document: PuzDocument): boolean {
  return encodingForVersion(document.header.version) === "utf-8";
}

function firstAvailableRebusKey(
  solutions: ReadonlyMap<number, string>,
  table: Uint8Array,
): number {
  for (let key = 0; key <= 254; key += 1) {
    if (!solutions.has(key) && !table.includes(key + 1)) return key;
  }
  throw new RangeError("A .puz file can encode at most 255 distinct rebus keys");
}

function findMapKey(
  solutions: ReadonlyMap<number, string>,
  value: string,
): number | undefined {
  for (const [key, candidate] of solutions) {
    if (candidate === value) return key;
  }
  return undefined;
}

function countTableKey(table: Uint8Array, key: number): number {
  const storedKey = key + 1;
  let count = 0;
  for (const value of table) if (value === storedKey) count += 1;
  return count;
}

function assertRtblValue(solution: string): void {
  if (solution.length === 0) throw new TypeError("Rebus solution cannot be empty");
  if (solution.includes(";") || solution.includes("\0")) {
    throw new TypeError("Rebus solution cannot contain semicolons or NUL characters");
  }
}

function assertElapsedSeconds(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("Timer elapsedSeconds must be a non-negative safe integer");
  }
}

function assertCellIndex(document: PuzDocument, cellIndex: number): void {
  const cellCount = getCellCount(document);
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= cellCount) {
    throw new RangeError(`Cell index must be an integer from 0 through ${Math.max(0, cellCount - 1)}`);
  }
}

function assertByte(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${name} must be an integer from 0 through 255`);
  }
}

function getCellCount(document: PuzDocument): number {
  return document.width * document.height;
}

function hasExtension(document: PuzDocument, tag: string): boolean {
  return document.extensions.some((extension) => extension.tag === tag);
}

function makeExtensionRecord(
  tag: string,
  data: Uint8Array,
  options: ExtensionWriteOptions = {},
): PuzExtensionRecord {
  if (data.length > 0xffff) {
    throw new RangeError("Extension payload cannot exceed 65,535 bytes");
  }
  const clonedData = data.slice();
  const tagBytes = options.tagBytes?.slice() ?? encodeTag(tag);
  if (tagBytes.length !== 4) throw new RangeError("Extension tagBytes must contain four bytes");
  const checksum = options.checksum ?? dataChecksum(clonedData);
  const terminator = options.terminator ?? 0;
  assertByte(checksum & 0xff, "checksum byte");
  if (!Number.isInteger(checksum) || checksum < 0 || checksum > 0xffff) {
    throw new RangeError("Extension checksum must be an integer from 0 through 65535");
  }
  assertByte(terminator, "extension terminator");
  return { tag, tagBytes, data: clonedData, checksum, terminator };
}

function cloneExtensionRecord(record: PuzExtensionRecord): PuzExtensionRecord {
  const clone = {
    tag: record.tag,
    tagBytes: record.tagBytes.slice(),
    data: record.data.slice(),
    checksum: record.checksum,
    terminator: record.terminator,
  };
  return record.offset === undefined ? clone : { ...clone, offset: record.offset };
}

function encodeTag(tag: string): Uint8Array {
  if (tag.length !== 4) throw new RangeError("Extension tag must contain four ASCII characters");
  const bytes = new Uint8Array(4);
  for (let index = 0; index < tag.length; index += 1) {
    const code = tag.charCodeAt(index);
    if (code > 0x7f) throw new RangeError("Extension tag must contain four ASCII characters");
    bytes[index] = code;
  }
  return bytes;
}

function tagBytesMatch(tag: string, tagBytes: Uint8Array): boolean {
  if (tag.length !== 4 || tagBytes.length !== 4) return false;
  for (let index = 0; index < 4; index += 1) {
    if (tag.charCodeAt(index) !== tagBytes[index]) return false;
  }
  return true;
}

function hasValidEnvelope(extension: PuzExtensionRecord, tag: string): boolean {
  return (
    extension.tag === tag &&
    extension.tag.length === 4 &&
    tagBytesMatch(extension.tag, extension.tagBytes) &&
    extension.terminator === 0 &&
    extension.checksum === dataChecksum(extension.data)
  );
}

function requireData(data: Uint8Array | undefined): Uint8Array {
  if (data === undefined) throw new TypeError("Extension payload is required");
  return data;
}

function asciiEncode(value: string): Uint8Array {
  return Uint8Array.from(value, (character) => character.charCodeAt(0));
}

function withExtensions(
  document: PuzDocument,
  extensions: readonly PuzExtensionRecord[],
): PuzDocument {
  return { ...document, extensions };
}

function findLastIndex<T>(
  values: readonly T[],
  predicate: (value: T) => boolean,
): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value !== undefined && predicate(value)) return index;
  }
  return -1;
}

function extensionDiagnostic(
  extension: PuzExtensionRecord,
  extensionIndex: number,
  code: string,
  severity: "warning" | "error",
  message: string,
  expected?: number | string,
  actual?: number | string,
): PuzDiagnostic {
  return {
    code,
    severity,
    message,
    extensionIndex,
    ...(extension.offset === undefined ? {} : { offset: extension.offset }),
    ...(expected === undefined ? {} : { expected }),
    ...(actual === undefined ? {} : { actual }),
  };
}

function dataChecksum(data: Uint8Array): number {
  return checksumRegion(data);
}
