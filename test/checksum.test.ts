import { describe, expect, it } from "vitest";
import {
  checksumRegion,
  checksumRegions,
  computeComponentChecksums,
  computeGlobalChecksum,
  computeMaskedChecksums,
  maskChecksums,
  unmaskChecksums,
} from "../src/checksum.js";

describe("Across Lite checksums", () => {
  it("implements the 16-bit rotate-right-and-add recurrence", () => {
    expect(checksumRegion(new Uint8Array())).toBe(0);
    expect(checksumRegion(new TextEncoder().encode("ABC"))).toBe(0x4074);
    expect(checksumRegion(Uint8Array.of(0xff), 0xffff)).toBe(0x00fe);
  });

  it("chains regions without treating boundaries as data", () => {
    const regions = [
      new TextEncoder().encode("AB"),
      new Uint8Array(),
      new TextEncoder().encode("C"),
    ];
    expect(checksumRegions(regions)).toBe(0x4074);
  });

  it("computes independent components and the sequential global checksum", () => {
    const cib = new TextEncoder().encode("ABC");
    const solution = Uint8Array.of(0x44);
    const fill = Uint8Array.of(0x45);
    const text = Uint8Array.of(0x46);

    expect(computeComponentChecksums(cib, solution, fill, text)).toEqual({
      cib: 0x4074,
      solution: 0x44,
      fill: 0x45,
      text: 0x46,
    });
    expect(computeGlobalChecksum(cib, solution, fill, text)).toBe(0x0888);
  });

  it("lays out low then high checksum bytes XORed with ICHEATED", () => {
    const components = {
      cib: 0x4074,
      solution: 0x0044,
      fill: 0x0045,
      text: 0x0046,
    };
    const expected = Uint8Array.of(0x3d, 0x07, 0x0d, 0x03, 0x01, 0x54, 0x45, 0x44);

    expect(maskChecksums(components)).toEqual(expected);
    expect(
      computeMaskedChecksums(
        new TextEncoder().encode("ABC"),
        Uint8Array.of(0x44),
        Uint8Array.of(0x45),
        Uint8Array.of(0x46),
      ),
    ).toEqual(expected);
    expect(unmaskChecksums(expected)).toEqual(components);
    expect(() => unmaskChecksums(Uint8Array.of(1, 2))).toThrow(RangeError);
  });
});
