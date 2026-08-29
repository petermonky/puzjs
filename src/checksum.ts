import { MASK_STRING } from "./constants.js";
import type { PuzBinaryInput } from "./types.js";
import { normalizeBinaryInput } from "./binary.js";

/** Individual checksum components stored through the `ICHEATED` mask. */
export interface PuzComponentChecksums {
  readonly cib: number;
  readonly solution: number;
  readonly fill: number;
  readonly text: number;
}

/** Across Lite's 16-bit rotate-right-and-add checksum recurrence. */
export function checksumRegion(input: PuzBinaryInput, initial = 0): number {
  const bytes = normalizeBinaryInput(input);
  let checksum = initial & 0xffff;

  for (const byte of bytes) {
    checksum = ((checksum >>> 1) | ((checksum & 1) << 15)) + byte;
    checksum &= 0xffff;
  }

  return checksum;
}

/** Checksum several byte regions as one continuous sequence. */
export function checksumRegions(
  regions: Iterable<PuzBinaryInput>,
  initial = 0,
): number {
  let checksum = initial & 0xffff;
  for (const region of regions) checksum = checksumRegion(region, checksum);
  return checksum;
}

/** Compute the CIB, solution, fill, and text checksum components. */
export function computeComponentChecksums(
  cib: PuzBinaryInput,
  solution: PuzBinaryInput,
  fill: PuzBinaryInput,
  text: PuzBinaryInput,
): PuzComponentChecksums {
  return {
    cib: checksumRegion(cib),
    solution: checksumRegion(solution),
    fill: checksumRegion(fill),
    text: checksumRegion(text),
  };
}

/** Compute the global checksum across CIB, solution, fill, and text bytes. */
export function computeGlobalChecksum(
  cib: PuzBinaryInput,
  solution: PuzBinaryInput,
  fill: PuzBinaryInput,
  text: PuzBinaryInput,
): number {
  return checksumRegions([cib, solution, fill, text]);
}

/** XOR component checksum bytes with the conventional `ICHEATED` mask. */
export function maskChecksums(
  checksums: PuzComponentChecksums,
): Uint8Array {
  const values = [
    checksums.cib,
    checksums.solution,
    checksums.fill,
    checksums.text,
  ];
  const masked = new Uint8Array(8);

  for (let index = 0; index < 4; index += 1) {
    const checksum = values[index]! & 0xffff;
    masked[index] = MASK_STRING.charCodeAt(index) ^ (checksum & 0xff);
    masked[index + 4] =
      MASK_STRING.charCodeAt(index + 4) ^ (checksum >>> 8);
  }

  return masked;
}

/** Compute the eight masked component-checksum bytes written to the header. */
export function computeMaskedChecksums(
  cib: PuzBinaryInput,
  solution: PuzBinaryInput,
  fill: PuzBinaryInput,
  text: PuzBinaryInput,
): Uint8Array {
  return maskChecksums(computeComponentChecksums(cib, solution, fill, text));
}

/** Recover the four component checksums from the masked header bytes. */
export function unmaskChecksums(maskedInput: PuzBinaryInput): PuzComponentChecksums {
  const masked = normalizeBinaryInput(maskedInput);
  if (masked.byteLength !== 8) {
    throw new RangeError("Masked checksum data must contain exactly 8 bytes");
  }

  const values = new Uint16Array(4);
  for (let index = 0; index < 4; index += 1) {
    const low = masked[index]! ^ MASK_STRING.charCodeAt(index);
    const high = masked[index + 4]! ^ MASK_STRING.charCodeAt(index + 4);
    values[index] = low | (high << 8);
  }

  return {
    cib: values[0]!,
    solution: values[1]!,
    fill: values[2]!,
    text: values[3]!,
  };
}
