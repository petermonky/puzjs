import { describe, expect, it } from "vitest";
import {
  ByteWriter,
  Cursor,
  bytesEqual,
  concatBytes,
  copyBytes,
  indexOfBytes,
  normalizeBinaryInput,
  readUint16LE,
  readUint32LE,
  writeUint16LE,
  writeUint32LE,
} from "../src/binary.js";
import { PuzParseError } from "../src/errors.js";

describe("binary input helpers", () => {
  it("normalizes the exact range of ArrayBuffers and views without copying", () => {
    const buffer = Uint8Array.from([9, 1, 2, 3, 8]).buffer;
    const whole = normalizeBinaryInput(buffer);
    const view = normalizeBinaryInput(new DataView(buffer, 1, 3));

    expect([...whole]).toEqual([9, 1, 2, 3, 8]);
    expect([...view]).toEqual([1, 2, 3]);
    view[0] = 7;
    expect(whole[1]).toBe(7);
  });

  it("copies, concatenates, compares, and locates byte sequences", () => {
    const source = Uint8Array.from([1, 2]);
    const copy = copyBytes(source);
    source[0] = 9;

    expect([...copy]).toEqual([1, 2]);
    expect([...concatBytes(copy, Uint8Array.of(3), new Uint8Array())]).toEqual([
      1, 2, 3,
    ]);
    expect(bytesEqual(copy, Uint8Array.of(1, 2))).toBe(true);
    expect(bytesEqual(copy, Uint8Array.of(1, 3))).toBe(false);
    expect(indexOfBytes(Uint8Array.of(1, 2, 1, 2), Uint8Array.of(1, 2), 1)).toBe(
      2,
    );
    expect(indexOfBytes(copy, Uint8Array.of(4))).toBe(-1);
  });

  it("reads and writes little-endian integers", () => {
    const bytes = new Uint8Array(8);
    writeUint16LE(bytes, 1, 0xabcd);
    writeUint32LE(bytes, 3, 0xfedc_ba98);

    expect([...bytes]).toEqual([0, 0xcd, 0xab, 0x98, 0xba, 0xdc, 0xfe, 0]);
    expect(readUint16LE(bytes, 1)).toBe(0xabcd);
    expect(readUint32LE(bytes, 3)).toBe(0xfedc_ba98);
    expect(() => readUint16LE(bytes, 7)).toThrow(PuzParseError);
    expect(() => writeUint16LE(bytes, 0, 0x1_0000)).toThrow(RangeError);
  });
});

describe("Cursor", () => {
  it("performs bounded sequential reads and required NUL reads", () => {
    const cursor = new Cursor(
      Uint8Array.of(0xee, 0x34, 0x12, 0x78, 0x56, 0x34, 0x12, 65, 66, 0, 9),
      1,
      10,
    );

    expect(cursor.start).toBe(1);
    expect(cursor.readUint16LE()).toBe(0x1234);
    expect(cursor.readUint32LE()).toBe(0x1234_5678);
    expect(new TextDecoder().decode(cursor.readNulTerminatedBytes())).toBe("AB");
    expect(cursor.readUint8()).toBe(9);
    expect(cursor.eof).toBe(true);
  });

  it("returns copies for reads and views when explicitly requested", () => {
    const input = Uint8Array.of(1, 2, 3, 4);
    const cursor = new Cursor(input);
    const copy = cursor.readBytes(2);
    const view = cursor.readView(2);
    input.fill(9);

    expect([...copy]).toEqual([1, 2]);
    expect([...view]).toEqual([9, 9]);
  });

  it("reports the relevant file offset on truncation and missing NUL", () => {
    const cursor = new Cursor(Uint8Array.of(65, 66));
    let error: unknown;
    try {
      cursor.readNulTerminatedBytes("title");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PuzParseError);
    expect((error as PuzParseError).offset).toBe(0);

    cursor.seek(1);
    try {
      cursor.readUint16LE("extension header");
    } catch (caught) {
      error = caught;
    }
    expect((error as PuzParseError).offset).toBe(1);
  });
});

describe("ByteWriter", () => {
  it("grows, reserves header space, and patches integers and byte regions", () => {
    const writer = new ByteWriter(0);
    const header = writer.reserve(8, 0xff);
    writer.writeUint8(0xaa).writeUint16LE(0x1234).writeUint32LE(0x89ab_cdef);
    writer.patchUint8(header, 1);
    writer.patchUint16LE(header + 1, 0x0302);
    writer.patchUint32LE(header + 3, 0x0706_0504);
    writer.patchBytes(header + 7, Uint8Array.of(8));

    expect([...writer.toUint8Array()]).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 0xaa, 0x34, 0x12, 0xef, 0xcd, 0xab, 0x89,
    ]);
  });

  it("writes NUL-terminated regions and rejects patches past written data", () => {
    const writer = new ByteWriter();
    writer.writeNulTerminated(Uint8Array.of(65, 66));
    expect([...writer.toUint8Array()]).toEqual([65, 66, 0]);
    expect(() => writer.patchUint16LE(2, 1)).toThrow(RangeError);
  });
});
