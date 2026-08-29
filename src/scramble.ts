import { BLOCK, DIAGRAMLESS_BLOCK } from "./constants.js";
import { PuzOperationError } from "./errors.js";
import type { PuzKey } from "./types.js";

/** The four decimal digits used by the Across Lite scrambler. */
export type NormalizedPuzKey = readonly [number, number, number, number];

const KEY_ERROR =
  "Scrambling key must be a four-digit integer from 1000 through 9999";

/**
 * Validate a public scrambling key and return its individual decimal digits.
 */
export function normalizeKey(key: PuzKey): NormalizedPuzKey {
  let text: string;

  if (typeof key === "number") {
    if (!Number.isInteger(key) || key < 1000 || key > 9999) {
      throw new PuzOperationError(KEY_ERROR);
    }
    text = String(key);
  } else if (typeof key === "string") {
    if (!/^[1-9][0-9]{3}$/.test(key)) {
      throw new PuzOperationError(KEY_ERROR);
    }
    text = key;
  } else {
    // Keep the JavaScript entry point defensive even though TypeScript callers
    // cannot supply another type without opting out of type checking.
    throw new PuzOperationError(KEY_ERROR);
  }

  return [
    text.charCodeAt(0) - 0x30,
    text.charCodeAt(1) - 0x30,
    text.charCodeAt(2) - 0x30,
    text.charCodeAt(3) - 0x30,
  ];
}

/**
 * Scramble an uppercase, block-free solution string in column-major order.
 *
 * This is the low-level Across Lite transformation. Most callers should use
 * {@link scrambleSolution}, which performs the grid transposition and keeps
 * block cells in place.
 */
export function scrambleString(value: string, key: PuzKey): string {
  assertPlayableString(value, "String to scramble");
  const digits = normalizeKey(key);
  let result = value;

  for (const digit of digits) {
    result = shift(result, digits, 1);
    result = rotateLeft(result, digit);
    result = shuffle(result);
  }

  return result;
}

/** Reverse {@link scrambleString}. */
export function unscrambleString(value: string, key: PuzKey): string {
  assertPlayableString(value, "String to unscramble");
  const digits = normalizeKey(key);
  let result = value;

  for (let index = digits.length - 1; index >= 0; index -= 1) {
    result = unshuffle(result);
    result = rotateRight(result, digits[index] ?? 0);
    result = shift(result, digits, -1);
  }

  return result;
}

/**
 * Return the playable solution cells in the column-major order used by both
 * solution scrambling and the locked-solution checksum.
 */
export function solutionChecksumInput(
  solution: string,
  width: number,
  height: number,
): string {
  assertGrid(solution, width, height);

  let result = "";
  for (let column = 0; column < width; column += 1) {
    for (let row = 0; row < height; row += 1) {
      const value = solution[row * width + column];
      if (value !== undefined && !isBlock(value)) result += value;
    }
  }
  return result;
}

/**
 * Scramble the playable cells of a row-major solution grid. Period and colon
 * block markers remain unchanged and in their original cells.
 */
export function scrambleSolution(
  solution: string,
  width: number,
  height: number,
  key: PuzKey,
): string {
  return transformSolution(solution, width, height, key, scrambleString);
}

/** Reverse {@link scrambleSolution}. */
export function unscrambleSolution(
  solution: string,
  width: number,
  height: number,
  key: PuzKey,
): string {
  return transformSolution(solution, width, height, key, unscrambleString);
}

function transformSolution(
  solution: string,
  width: number,
  height: number,
  key: PuzKey,
  transform: (value: string, key: PuzKey) => string,
): string {
  assertGrid(solution, width, height);
  const transformed = transform(solutionChecksumInput(solution, width, height), key);
  const result = solution.split("");
  let transformedIndex = 0;

  // The cipher operates on playable cells in column-major order, but the
  // serialized .puz grid itself remains row-major.
  for (let column = 0; column < width; column += 1) {
    for (let row = 0; row < height; row += 1) {
      const gridIndex = row * width + column;
      const value = solution[gridIndex];
      if (value === undefined || isBlock(value)) continue;

      const replacement = transformed[transformedIndex];
      if (replacement === undefined) {
        // This is unreachable when the permutation is correct, but retaining
        // the guard makes an internal invariant failure explicit.
        throw new PuzOperationError(
          "Scrambling produced fewer characters than the solution grid requires",
        );
      }
      result[gridIndex] = replacement;
      transformedIndex += 1;
    }
  }

  return result.join("");
}

function assertGrid(solution: string, width: number, height: number): void {
  if (!Number.isInteger(width) || width < 1 || width > 0xff) {
    throw new PuzOperationError(
      "Puzzle width must be an integer from 1 through 255",
    );
  }
  if (!Number.isInteger(height) || height < 1 || height > 0xff) {
    throw new PuzOperationError(
      "Puzzle height must be an integer from 1 through 255",
    );
  }
  if (typeof solution !== "string") {
    throw new PuzOperationError("Puzzle solution must be a string");
  }

  const expectedLength = width * height;
  if (solution.length !== expectedLength) {
    throw new PuzOperationError(
      `Puzzle solution length must be ${expectedLength} for a ${width}x${height} grid; received ${solution.length}`,
    );
  }

  for (let index = 0; index < solution.length; index += 1) {
    const value = solution[index];
    if (value !== undefined && !isBlock(value) && !isUppercaseAscii(value)) {
      throw new PuzOperationError(
        `Puzzle solution cell ${index} must be A-Z, ${BLOCK}, or ${DIAGRAMLESS_BLOCK}`,
      );
    }
  }
}

function assertPlayableString(value: string, label: string): void {
  if (typeof value !== "string") {
    throw new PuzOperationError(`${label} must be a string`);
  }
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character !== undefined && !isUppercaseAscii(character)) {
      throw new PuzOperationError(
        `${label} must contain only uppercase ASCII letters A-Z (invalid character at index ${index})`,
      );
    }
  }
}

function isUppercaseAscii(value: string): boolean {
  const code = value.charCodeAt(0);
  return code >= 0x41 && code <= 0x5a;
}

function isBlock(value: string): boolean {
  return value === BLOCK || value === DIAGRAMLESS_BLOCK;
}

function shift(
  value: string,
  digits: NormalizedPuzKey,
  direction: 1 | -1,
): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index) - 0x41;
    const digit = digits[index % digits.length] ?? 0;
    result += String.fromCharCode(0x41 + modulo(code + direction * digit, 26));
  }
  return result;
}

function rotateLeft(value: string, count: number): string {
  if (value.length === 0) return value;
  const split = count % value.length;
  return value.slice(split) + value.slice(0, split);
}

function rotateRight(value: string, count: number): string {
  if (value.length === 0) return value;
  return rotateLeft(value, value.length - (count % value.length));
}

function shuffle(value: string): string {
  const middle = Math.floor(value.length / 2);
  let result = "";

  for (let index = 0; index < middle; index += 1) {
    result += value[middle + index] ?? "";
    result += value[index] ?? "";
  }
  if (value.length % 2 !== 0) result += value[value.length - 1] ?? "";

  return result;
}

function unshuffle(value: string): string {
  let result = "";
  for (let index = 1; index < value.length; index += 2) {
    result += value[index] ?? "";
  }
  for (let index = 0; index < value.length; index += 2) {
    result += value[index] ?? "";
  }
  return result;
}

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}
