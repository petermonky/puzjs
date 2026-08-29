import { describe, expect, it } from "vitest";
import { PuzEncodingError } from "../src/errors.js";
import {
  canEncodeWindows1252,
  decodePuzText,
  decodeUtf8,
  decodeUtf8WithReport,
  decodeWindows1252,
  encodePuzText,
  encodeUtf8,
  encodeUtf8WithReport,
  encodeWindows1252,
  encodingForVersion,
  findInvalidUtf8Offset,
  findUnpairedSurrogateIndex,
} from "../src/encoding.js";

describe("Windows-1252", () => {
  it("decodes and encodes the Windows punctuation range exactly", () => {
    const bytes = Uint8Array.of(
      0x80,
      0x82,
      0x91,
      0x92,
      0x93,
      0x94,
      0x96,
      0x97,
      0x99,
    );
    const value = "€‚‘’“”–—™";
    expect(decodeWindows1252(bytes)).toBe(value);
    expect(encodeWindows1252(value)).toEqual(bytes);
  });

  it("round-trips every byte, including undefined C1 positions", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    expect(encodeWindows1252(decodeWindows1252(bytes))).toEqual(bytes);
  });

  it("reports characters outside the code page", () => {
    expect(canEncodeWindows1252("Café — fine")).toBe(true);
    expect(canEncodeWindows1252("not 🧩")).toBe(false);
    expect(() => encodeWindows1252("a🧩")).toThrow(PuzEncodingError);
  });
});

describe("UTF-8", () => {
  it("strictly round-trips Unicode and preserves an explicit BOM character", () => {
    const value = "\ufeffcafé 🧩";
    expect(decodeUtf8(encodeUtf8(value))).toBe(value);
  });

  it("finds malformed sequences and supports fatal or replacement decoding", () => {
    const malformed = Uint8Array.of(0xe2, 0x28, 0xa1);
    expect(findInvalidUtf8Offset(malformed)).toBe(1);
    expect(() => decodeUtf8(malformed)).toThrow(PuzEncodingError);

    const report = decodeUtf8WithReport(malformed);
    expect(report).toEqual({ value: "�(�", hadErrors: true, errorOffset: 1 });
    expect(decodeUtf8(malformed, { fatal: false })).toBe("�(�");
  });

  it("rejects overlong, surrogate, out-of-range, and truncated forms", () => {
    expect(findInvalidUtf8Offset(Uint8Array.of(0xc0, 0x80))).toBe(0);
    expect(findInvalidUtf8Offset(Uint8Array.of(0xed, 0xa0, 0x80))).toBe(1);
    expect(findInvalidUtf8Offset(Uint8Array.of(0xf4, 0x90, 0x80, 0x80))).toBe(1);
    expect(findInvalidUtf8Offset(Uint8Array.of(0xe2, 0x82))).toBe(0);
    expect(findInvalidUtf8Offset(encodeUtf8("valid"))).toBeUndefined();
  });

  it("reports unpaired UTF-16 surrogates before TextEncoder replaces them", () => {
    const malformed = `A${String.fromCharCode(0xd800)}B`;
    expect(findUnpairedSurrogateIndex(malformed)).toBe(1);
    expect(() => encodeUtf8(malformed)).toThrow(PuzEncodingError);
    expect(encodeUtf8WithReport(malformed)).toEqual({
      bytes: Uint8Array.of(65, 0xef, 0xbf, 0xbd, 66),
      hadErrors: true,
      errorIndex: 1,
    });
    expect(encodeUtf8(malformed, { fatal: false })).toEqual(
      Uint8Array.of(65, 0xef, 0xbf, 0xbd, 66),
    );
  });
});

describe("PUZ text encoding selection", () => {
  it("uses Windows-1252 for v1 and UTF-8 for v2+", () => {
    expect(encodingForVersion("1.4")).toBe("windows-1252");
    expect(encodingForVersion("2.0")).toBe("utf-8");
    expect(encodingForVersion("10.1")).toBe("utf-8");
    expect(decodePuzText(Uint8Array.of(0x93, 65, 0x94), "1.3")).toBe("“A”");
    expect(encodePuzText("水", "2.0")).toEqual(
      Uint8Array.of(0xe6, 0xb0, 0xb4),
    );
  });
});
