import { PuzEncodingError } from "./errors.js";
import type { PuzBinaryInput } from "./types.js";
import { normalizeBinaryInput } from "./binary.js";

export type PuzTextEncoding = "windows-1252" | "utf-8";

export interface Utf8DecodeReport {
  readonly value: string;
  readonly hadErrors: boolean;
  readonly errorOffset?: number;
}

export interface Utf8EncodeReport {
  readonly bytes: Uint8Array;
  readonly hadErrors: boolean;
  readonly errorIndex?: number;
}

// WHATWG Windows-1252 mappings for bytes 0x80 through 0x9f. The five
// undefined positions round-trip as their corresponding C1 controls.
const WINDOWS_1252_HIGH = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
] as const;

const WINDOWS_1252_REVERSE = new Map<number, number>(
  WINDOWS_1252_HIGH.map((codePoint, index) => [codePoint, index + 0x80]),
);

export function decodeWindows1252(input: PuzBinaryInput): string {
  const bytes = normalizeBinaryInput(input);
  let value = "";

  // Chunk the result to avoid argument-count limits while keeping this codec
  // independent of platform-specific TextDecoder label support.
  const codePoints: number[] = [];
  const flush = (): void => {
    if (codePoints.length > 0) {
      value += String.fromCodePoint(...codePoints);
      codePoints.length = 0;
    }
  };

  for (const byte of bytes) {
    codePoints.push(
      byte >= 0x80 && byte <= 0x9f
        ? WINDOWS_1252_HIGH[byte - 0x80]!
        : byte,
    );
    if (codePoints.length === 4096) flush();
  }
  flush();
  return value;
}

function windows1252Byte(codePoint: number): number | undefined {
  if (codePoint <= 0x7f || (codePoint >= 0xa0 && codePoint <= 0xff)) {
    return codePoint;
  }
  return WINDOWS_1252_REVERSE.get(codePoint);
}

export function canEncodeWindows1252(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (windows1252Byte(codePoint) === undefined) return false;
  }
  return true;
}

export function encodeWindows1252(value: string): Uint8Array {
  const output: number[] = [];
  let index = 0;

  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    const byte = windows1252Byte(codePoint);
    if (byte === undefined) {
      throw new PuzEncodingError(
        `Character U+${codePoint.toString(16).toUpperCase().padStart(4, "0")} at string index ${index} cannot be encoded as Windows-1252`,
      );
    }
    output.push(byte);
    index += character.length;
  }

  return Uint8Array.from(output);
}

function continuation(byte: number | undefined): boolean {
  return byte !== undefined && byte >= 0x80 && byte <= 0xbf;
}

/** Return the offset of the first malformed UTF-8 byte, if any. */
export function findInvalidUtf8Offset(
  input: PuzBinaryInput,
): number | undefined {
  const bytes = normalizeBinaryInput(input);

  for (let index = 0; index < bytes.byteLength; ) {
    const first = bytes[index]!;
    if (first <= 0x7f) {
      index += 1;
      continue;
    }

    if (first >= 0xc2 && first <= 0xdf) {
      if (index + 1 >= bytes.byteLength) return index;
      if (!continuation(bytes[index + 1])) return index + 1;
      index += 2;
      continue;
    }

    if (first >= 0xe0 && first <= 0xef) {
      if (index + 2 >= bytes.byteLength) return index;
      const second = bytes[index + 1]!;
      if (
        (first === 0xe0 && (second < 0xa0 || second > 0xbf)) ||
        (first === 0xed && (second < 0x80 || second > 0x9f)) ||
        (first !== 0xe0 && first !== 0xed && !continuation(second))
      ) {
        return index + 1;
      }
      if (!continuation(bytes[index + 2])) return index + 2;
      index += 3;
      continue;
    }

    if (first >= 0xf0 && first <= 0xf4) {
      if (index + 3 >= bytes.byteLength) return index;
      const second = bytes[index + 1]!;
      if (
        (first === 0xf0 && (second < 0x90 || second > 0xbf)) ||
        (first === 0xf4 && (second < 0x80 || second > 0x8f)) ||
        (first !== 0xf0 && first !== 0xf4 && !continuation(second))
      ) {
        return index + 1;
      }
      if (!continuation(bytes[index + 2])) return index + 2;
      if (!continuation(bytes[index + 3])) return index + 3;
      index += 4;
      continue;
    }

    return index;
  }

  return undefined;
}

export function decodeUtf8WithReport(input: PuzBinaryInput): Utf8DecodeReport {
  const bytes = normalizeBinaryInput(input);
  const errorOffset = findInvalidUtf8Offset(bytes);
  const value = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  return errorOffset === undefined
    ? { value, hadErrors: false }
    : { value, hadErrors: true, errorOffset };
}

/** Decode UTF-8 strictly by default; pass `fatal: false` for replacement mode. */
export function decodeUtf8(
  input: PuzBinaryInput,
  options: { readonly fatal?: boolean } = {},
): string {
  const report = decodeUtf8WithReport(input);
  if ((options.fatal ?? true) && report.hadErrors) {
    throw new PuzEncodingError(
      `Malformed UTF-8 sequence at byte offset ${report.errorOffset}`,
    );
  }
  return report.value;
}

/** Return the UTF-16 index of the first unpaired surrogate, if any. */
export function findUnpairedSurrogateIndex(value: string): number | undefined {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return index;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return index;
    }
  }
  return undefined;
}

export function encodeUtf8WithReport(value: string): Utf8EncodeReport {
  const errorIndex = findUnpairedSurrogateIndex(value);
  const bytes = new TextEncoder().encode(value);
  return errorIndex === undefined
    ? { bytes, hadErrors: false }
    : { bytes, hadErrors: true, errorIndex };
}

/** Encode UTF-8 strictly by default; pass `fatal: false` for replacement mode. */
export function encodeUtf8(
  value: string,
  options: { readonly fatal?: boolean } = {},
): Uint8Array {
  const report = encodeUtf8WithReport(value);
  if ((options.fatal ?? true) && report.hadErrors) {
    throw new PuzEncodingError(
      `Unpaired UTF-16 surrogate at string index ${report.errorIndex}`,
    );
  }
  return report.bytes;
}

export function encodingForVersion(version: string): PuzTextEncoding {
  const match = /^(\d+)/u.exec(version.trim());
  return match !== null && Number(match[1]) >= 2 ? "utf-8" : "windows-1252";
}

export function decodePuzText(
  input: PuzBinaryInput,
  version: string,
  options?: { readonly fatal?: boolean },
): string {
  return encodingForVersion(version) === "utf-8"
    ? decodeUtf8(input, options)
    : decodeWindows1252(input);
}

export function encodePuzText(value: string, version: string): Uint8Array {
  return encodingForVersion(version) === "utf-8"
    ? encodeUtf8(value)
    : encodeWindows1252(value);
}
