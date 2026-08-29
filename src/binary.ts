import { PuzParseError } from "./errors.js";
import type { PuzBinaryInput } from "./types.js";

/** Return a byte view over the exact range represented by the input. */
export function normalizeBinaryInput(input: PuzBinaryInput): Uint8Array {
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }

  // Constructing from the remaining union member also works across realms,
  // unlike an `instanceof ArrayBuffer` check.
  return new Uint8Array(input);
}

/** Return an owned copy of a binary input. */
export function copyBytes(input: PuzBinaryInput): Uint8Array {
  return normalizeBinaryInput(input).slice();
}

export function concatBytes(parts: readonly PuzBinaryInput[]): Uint8Array;
export function concatBytes(...parts: readonly PuzBinaryInput[]): Uint8Array;
export function concatBytes(
  ...partsOrList: readonly (PuzBinaryInput | readonly PuzBinaryInput[])[]
): Uint8Array {
  const parts =
    partsOrList.length === 1 && Array.isArray(partsOrList[0])
      ? partsOrList[0]
      : (partsOrList as readonly PuzBinaryInput[]);
  const views = parts.map(normalizeBinaryInput);
  const length = views.reduce((total, part) => total + part.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;

  for (const part of views) {
    result.set(part, offset);
    offset += part.byteLength;
  }

  return result;
}

export function bytesEqual(a: PuzBinaryInput, b: PuzBinaryInput): boolean {
  const left = normalizeBinaryInput(a);
  const right = normalizeBinaryInput(b);
  if (left.byteLength !== right.byteLength) return false;

  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }

  return true;
}

/** Find a byte sequence, returning -1 when it does not occur. */
export function indexOfBytes(
  input: PuzBinaryInput,
  needleInput: PuzBinaryInput,
  fromIndex = 0,
): number {
  const bytes = normalizeBinaryInput(input);
  const needle = normalizeBinaryInput(needleInput);
  const start = Math.max(0, Math.trunc(fromIndex));

  if (needle.byteLength === 0) return Math.min(start, bytes.byteLength);
  const finalStart = bytes.byteLength - needle.byteLength;

  outer: for (let index = start; index <= finalStart; index += 1) {
    for (let part = 0; part < needle.byteLength; part += 1) {
      if (bytes[index + part] !== needle[part]) continue outer;
    }
    return index;
  }

  return -1;
}

function requireInteger(value: number, name: string): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} must be an integer`);
  }
}

function requireUnsigned(value: number, maximum: number, name: string): void {
  requireInteger(value, name);
  if (value < 0 || value > maximum) {
    throw new RangeError(`${name} must be between 0 and ${maximum}`);
  }
}

function requireReadable(
  bytes: Uint8Array,
  offset: number,
  length: number,
  label = "binary data",
): void {
  requireInteger(offset, "offset");
  requireInteger(length, "length");
  if (offset < 0 || length < 0 || offset > bytes.byteLength - length) {
    throw new PuzParseError(
      `Unexpected end of ${label}: need ${length} byte${length === 1 ? "" : "s"}`,
      Math.max(0, offset),
    );
  }
}

export function readUint16LE(input: PuzBinaryInput, offset = 0): number {
  const bytes = normalizeBinaryInput(input);
  requireReadable(bytes, offset, 2);
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

export function readUint32LE(input: PuzBinaryInput, offset = 0): number {
  const bytes = normalizeBinaryInput(input);
  requireReadable(bytes, offset, 4);
  return (
    bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! << 24)
  ) >>> 0;
}

export function writeUint16LE(
  output: Uint8Array,
  offset: number,
  value: number,
): void {
  requireUnsigned(value, 0xffff, "value");
  requireReadable(output, offset, 2, "output buffer");
  output[offset] = value & 0xff;
  output[offset + 1] = value >>> 8;
}

export function writeUint32LE(
  output: Uint8Array,
  offset: number,
  value: number,
): void {
  requireUnsigned(value, 0xffff_ffff, "value");
  requireReadable(output, offset, 4, "output buffer");
  output[offset] = value & 0xff;
  output[offset + 1] = (value >>> 8) & 0xff;
  output[offset + 2] = (value >>> 16) & 0xff;
  output[offset + 3] = value >>> 24;
}

/** A bounds-checked reader whose offsets are relative to the supplied input. */
export class Cursor {
  readonly bytes: Uint8Array;
  readonly start: number;
  readonly end: number;
  #offset: number;

  constructor(input: PuzBinaryInput, offset = 0, length?: number) {
    this.bytes = normalizeBinaryInput(input);
    requireInteger(offset, "offset");
    const resolvedLength = length ?? this.bytes.byteLength - offset;
    requireInteger(resolvedLength, "length");
    requireReadable(this.bytes, offset, resolvedLength);
    this.start = offset;
    this.end = offset + resolvedLength;
    this.#offset = offset;
  }

  get offset(): number {
    return this.#offset;
  }

  get length(): number {
    return this.end - this.start;
  }

  get remaining(): number {
    return this.end - this.#offset;
  }

  get eof(): boolean {
    return this.#offset === this.end;
  }

  canRead(length = 1): boolean {
    return (
      Number.isInteger(length) &&
      length >= 0 &&
      this.#offset <= this.end - length
    );
  }

  ensure(length: number, label = "file"): void {
    requireInteger(length, "length");
    if (length < 0 || !this.canRead(length)) {
      throw new PuzParseError(
        `Unexpected end of ${label}: need ${length} byte${length === 1 ? "" : "s"}`,
        this.#offset,
      );
    }
  }

  seek(offset: number): this {
    requireInteger(offset, "offset");
    if (offset < this.start || offset > this.end) {
      throw new PuzParseError("Seek offset is outside the cursor bounds", offset);
    }
    this.#offset = offset;
    return this;
  }

  skip(length: number): this {
    this.ensure(length);
    this.#offset += length;
    return this;
  }

  readUint8(label?: string): number {
    this.ensure(1, label);
    const value = this.bytes[this.#offset]!;
    this.#offset += 1;
    return value;
  }

  readUint16LE(label?: string): number {
    this.ensure(2, label);
    const value =
      this.bytes[this.#offset]! | (this.bytes[this.#offset + 1]! << 8);
    this.#offset += 2;
    return value;
  }

  readUint32LE(label?: string): number {
    this.ensure(4, label);
    const value =
      (this.bytes[this.#offset]! |
        (this.bytes[this.#offset + 1]! << 8) |
        (this.bytes[this.#offset + 2]! << 16) |
        (this.bytes[this.#offset + 3]! << 24)) >>>
      0;
    this.#offset += 4;
    return value;
  }

  /** Read an owned byte copy. */
  readBytes(length: number, label?: string): Uint8Array {
    const view = this.readView(length, label);
    return view.slice();
  }

  /** Read a zero-copy view over the input. */
  readView(length: number, label?: string): Uint8Array {
    this.ensure(length, label);
    const result = this.bytes.subarray(this.#offset, this.#offset + length);
    this.#offset += length;
    return result;
  }

  peekBytes(length: number, label?: string): Uint8Array {
    this.ensure(length, label);
    return this.bytes.subarray(this.#offset, this.#offset + length);
  }

  /** Read up to, but not including, a required NUL byte. */
  readNulTerminatedBytes(label = "NUL-terminated string"): Uint8Array {
    const stringOffset = this.#offset;
    let nulOffset = stringOffset;
    while (nulOffset < this.end && this.bytes[nulOffset] !== 0) {
      nulOffset += 1;
    }

    if (nulOffset === this.end) {
      throw new PuzParseError(`Missing terminator for ${label}`, stringOffset);
    }

    const result = this.bytes.slice(stringOffset, nulOffset);
    this.#offset = nulOffset + 1;
    return result;
  }

  readToEnd(): Uint8Array {
    return this.readBytes(this.remaining);
  }
}

/** A growable byte sink with patch support for fixed-format headers. */
export class ByteWriter {
  #bytes: Uint8Array;
  #length = 0;

  constructor(initialCapacity = 64) {
    requireInteger(initialCapacity, "initialCapacity");
    if (initialCapacity < 0) {
      throw new RangeError("initialCapacity must not be negative");
    }
    this.#bytes = new Uint8Array(initialCapacity);
  }

  get length(): number {
    return this.#length;
  }

  get offset(): number {
    return this.#length;
  }

  #ensureCapacity(additional: number): void {
    requireInteger(additional, "additional");
    if (additional < 0) throw new RangeError("additional must not be negative");
    const needed = this.#length + additional;
    if (needed <= this.#bytes.byteLength) return;

    let capacity = Math.max(16, this.#bytes.byteLength);
    while (capacity < needed) capacity *= 2;
    const grown = new Uint8Array(capacity);
    grown.set(this.#bytes.subarray(0, this.#length));
    this.#bytes = grown;
  }

  writeUint8(value: number): this {
    requireUnsigned(value, 0xff, "value");
    this.#ensureCapacity(1);
    this.#bytes[this.#length] = value;
    this.#length += 1;
    return this;
  }

  writeUint16LE(value: number): this {
    requireUnsigned(value, 0xffff, "value");
    this.#ensureCapacity(2);
    writeUint16LE(this.#bytes, this.#length, value);
    this.#length += 2;
    return this;
  }

  writeUint32LE(value: number): this {
    requireUnsigned(value, 0xffff_ffff, "value");
    this.#ensureCapacity(4);
    writeUint32LE(this.#bytes, this.#length, value);
    this.#length += 4;
    return this;
  }

  writeBytes(input: PuzBinaryInput): this {
    const bytes = normalizeBinaryInput(input);
    this.#ensureCapacity(bytes.byteLength);
    this.#bytes.set(bytes, this.#length);
    this.#length += bytes.byteLength;
    return this;
  }

  writeNul(): this {
    return this.writeUint8(0);
  }

  writeNulTerminated(input: PuzBinaryInput): this {
    return this.writeBytes(input).writeNul();
  }

  /** Append bytes initialized to `fill`, returning their starting offset. */
  reserve(length: number, fill = 0): number {
    requireInteger(length, "length");
    requireUnsigned(fill, 0xff, "fill");
    if (length < 0) throw new RangeError("length must not be negative");
    this.#ensureCapacity(length);
    const offset = this.#length;
    this.#bytes.fill(fill, offset, offset + length);
    this.#length += length;
    return offset;
  }

  #ensurePatch(offset: number, length: number): void {
    requireInteger(offset, "offset");
    requireInteger(length, "length");
    if (offset < 0 || length < 0 || offset > this.#length - length) {
      throw new RangeError("Patch range is outside the written bytes");
    }
  }

  patchUint8(offset: number, value: number): this {
    requireUnsigned(value, 0xff, "value");
    this.#ensurePatch(offset, 1);
    this.#bytes[offset] = value;
    return this;
  }

  patchUint16LE(offset: number, value: number): this {
    requireUnsigned(value, 0xffff, "value");
    this.#ensurePatch(offset, 2);
    writeUint16LE(this.#bytes, offset, value);
    return this;
  }

  patchUint32LE(offset: number, value: number): this {
    requireUnsigned(value, 0xffff_ffff, "value");
    this.#ensurePatch(offset, 4);
    writeUint32LE(this.#bytes, offset, value);
    return this;
  }

  patchBytes(offset: number, input: PuzBinaryInput): this {
    const bytes = normalizeBinaryInput(input);
    this.#ensurePatch(offset, bytes.byteLength);
    this.#bytes.set(bytes, offset);
    return this;
  }

  toUint8Array(): Uint8Array {
    return this.#bytes.slice(0, this.#length);
  }
}
