import {
  BLANK,
  BLOCK,
  DIAGRAMLESS_BLOCK,
  SolutionState,
} from "./constants.js";
import { getCellMarkup, getMarkup, getRebus } from "./extensions.js";
import { checksumRegion } from "./checksum.js";
import type {
  Direction,
  PuzCell,
  PuzCheckResult,
  PuzDocument,
  PuzEntry,
  PuzProgress,
} from "./types.js";

/** Return whether a base-grid value is a normal or diagramless block marker. */
export function isBlock(value: string | undefined): boolean {
  return value === BLOCK || value === DIAGRAMLESS_BLOCK;
}

function assertCoordinates(
  document: PuzDocument,
  row: number,
  column: number,
): number {
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 0 ||
    row >= document.height ||
    column < 0 ||
    column >= document.width
  ) {
    throw new RangeError(`Cell (${row}, ${column}) is outside the grid`);
  }
  return row * document.width + column;
}

function resolvedValues(document: PuzDocument): {
  solution: string[];
  fill: string[];
} {
  const solution = [...document.solution];
  const fill = [...document.fill];
  const rebus = getRebus(document);
  if (rebus !== undefined) {
    for (let index = 0; index < rebus.table.length; index += 1) {
      const tableValue = rebus.table[index] ?? 0;
      if (tableValue === 0) continue;
      const value = rebus.solutions.get(tableValue - 1);
      if (value !== undefined) solution[index] = value;
      const userValue = rebus.fill[index];
      if (userValue) fill[index] = userValue;
    }
  }
  return { solution, fill };
}

/**
 * Return one resolved cell by zero-based row and column.
 *
 * Rebus solutions, user rebus fill, and markup are included when present.
 * @throws {RangeError} When the coordinates are outside the grid.
 */
export function getCell(
  document: PuzDocument,
  row: number,
  column: number,
): PuzCell {
  const index = assertCoordinates(document, row, column);
  const resolved = resolvedValues(document);
  const baseSolution = document.solution[index] ?? "";
  return {
    index,
    row,
    column,
    isBlock: isBlock(baseSolution),
    solution: resolved.solution[index] ?? "",
    fill: resolved.fill[index] ?? "",
    markup: getCellMarkup(document, index),
  };
}

/** Return every resolved cell in row-major order. */
export function getCells(document: PuzDocument): readonly PuzCell[] {
  const resolved = resolvedValues(document);
  const markup = getMarkup(document);
  const cells: PuzCell[] = [];
  for (let index = 0; index < document.width * document.height; index += 1) {
    cells.push({
      index,
      row: Math.floor(index / document.width),
      column: index % document.width,
      isBlock: isBlock(document.solution[index]),
      solution: resolved.solution[index] ?? "",
      fill: resolved.fill[index] ?? "",
      markup: markup[index] ?? 0,
    });
  }
  return cells;
}

/** Return resolved cells grouped into top-to-bottom rows. */
export function getRows(document: PuzDocument): readonly (readonly PuzCell[])[] {
  const cells = getCells(document);
  const rows: PuzCell[][] = [];
  for (let row = 0; row < document.height; row += 1) {
    rows.push(cells.slice(row * document.width, (row + 1) * document.width));
  }
  return rows;
}

/** Return resolved cells grouped into left-to-right columns. */
export function getColumns(
  document: PuzDocument,
): readonly (readonly PuzCell[])[] {
  const cells = getCells(document);
  const columns: PuzCell[][] = [];
  for (let column = 0; column < document.width; column += 1) {
    const values: PuzCell[] = [];
    for (let row = 0; row < document.height; row += 1) {
      const cell = cells[row * document.width + column];
      if (cell !== undefined) values.push(cell);
    }
    columns.push(values);
  }
  return columns;
}

function wordCells(
  document: PuzDocument,
  start: number,
  direction: Direction,
): number[] {
  const cells: number[] = [];
  const step = direction === "across" ? 1 : document.width;
  const startRow = Math.floor(start / document.width);
  for (let index = start; index < document.solution.length; index += step) {
    if (direction === "across" && Math.floor(index / document.width) !== startRow) {
      break;
    }
    if (isBlock(document.solution[index])) break;
    cells.push(index);
  }
  return cells;
}

/**
 * Derive numbered Across and Down entries from the block pattern.
 *
 * Starts are scanned row-major, with Across before Down at a shared start.
 */
export function getEntries(document: PuzDocument): readonly PuzEntry[] {
  const entries: PuzEntry[] = [];
  const resolved = resolvedValues(document);
  let number = 1;
  let clueIndex = 0;

  for (let index = 0; index < document.solution.length; index += 1) {
    if (isBlock(document.solution[index])) continue;
    const row = Math.floor(index / document.width);
    const column = index % document.width;
    const acrossStart =
      (column === 0 || isBlock(document.solution[index - 1])) &&
      column + 1 < document.width &&
      !isBlock(document.solution[index + 1]);
    const downStart =
      (row === 0 || isBlock(document.solution[index - document.width])) &&
      row + 1 < document.height &&
      !isBlock(document.solution[index + document.width]);

    if (!acrossStart && !downStart) continue;

    const add = (direction: Direction): void => {
      const cells = wordCells(document, index, direction);
      const clue = document.clues[clueIndex];
      entries.push({
        number,
        direction,
        clueIndex,
        ...(clue === undefined ? {} : { clue }),
        start: index,
        row,
        column,
        length: cells.length,
        cells,
        solution: cells.map((cell) => resolved.solution[cell] ?? "").join(""),
        fill: cells.map((cell) => resolved.fill[cell] ?? "").join(""),
      });
      clueIndex += 1;
    };

    if (acrossStart) add("across");
    if (downStart) add("down");
    number += 1;
  }
  return entries;
}

/** Return only the derived Across entries. */
export function getAcrossEntries(document: PuzDocument): readonly PuzEntry[] {
  return getEntries(document).filter((entry) => entry.direction === "across");
}

/** Return only the derived Down entries. */
export function getDownEntries(document: PuzDocument): readonly PuzEntry[] {
  return getEntries(document).filter((entry) => entry.direction === "down");
}

/** Summarize filled playable cells, including complete user rebus entries. */
export function getProgress(document: PuzDocument): PuzProgress {
  const resolved = resolvedValues(document);
  const rebus = getRebus(document);
  let playable = 0;
  let filled = 0;
  for (let index = 0; index < document.solution.length; index += 1) {
    if (isBlock(document.solution[index])) continue;
    playable += 1;
    const storedKey = rebus?.table[index] ?? 0;
    const hasKnownRebus =
      storedKey > 0 && rebus?.solutions.has(storedKey - 1) === true;
    const value = hasKnownRebus
      ? (rebus?.fill[index] ?? "")
      : resolved.fill[index];
    if (
      value !== undefined &&
      value.length > 0 &&
      value !== BLANK &&
      value !== "\0"
    ) {
      filled += 1;
    }
  }
  return {
    playable,
    filled,
    complete: playable > 0 && filled === playable,
    fraction: playable === 0 ? 0 : filled / playable,
  };
}

function asciiBytes(value: string): Uint8Array {
  return Uint8Array.from([...value].map((character) => character.charCodeAt(0)));
}

function lockedChecksumInput(
  value: string,
  width: number,
  height: number,
): string {
  let result = "";
  for (let column = 0; column < width; column += 1) {
    for (let row = 0; row < height; row += 1) {
      const character = value[row * width + column];
      if (character !== undefined && !isBlock(character)) result += character;
    }
  }
  return result;
}

/**
 * Check the current fill against plaintext answers or a locked checksum.
 *
 * Locked checks are collision-prone 16-bit verification, not proof of a unique
 * answer. Rebus values remain eligible for exact plaintext comparison.
 */
export function checkFill(document: PuzDocument): PuzCheckResult {
  if ((document.header.solutionState & SolutionState.NotProvided) !== 0) {
    return { status: "unavailable", verification: "none" };
  }

  const progress = getProgress(document);
  if (!progress.complete) {
    return { status: "incomplete", verification: "none" };
  }

  if ((document.header.solutionState & SolutionState.Locked) !== 0) {
    const rebus = getRebus(document);
    const incorrectRebusCells: number[] = [];
    if (rebus !== undefined) {
      for (let index = 0; index < rebus.table.length; index += 1) {
        const storedKey = rebus.table[index] ?? 0;
        const userValue = rebus.fill[index] ?? "";
        const expected =
          storedKey === 0 ? undefined : rebus.solutions.get(storedKey - 1);
        if (userValue && expected !== undefined && userValue !== expected) {
          incorrectRebusCells.push(index);
        }
      }
    }
    if (incorrectRebusCells.length > 0) {
      return {
        status: "incorrect",
        incorrectCells: incorrectRebusCells,
        verification: "plaintext",
      };
    }
    let candidate = "";
    for (let index = 0; index < document.solution.length; index += 1) {
      if (isBlock(document.solution[index])) {
        candidate += document.solution[index] ?? BLOCK;
        continue;
      }
      const baseFill = document.fill[index] ?? BLANK;
      const rebusFill = rebus?.fill[index] ?? "";
      candidate +=
        rebusFill.length > 0
          ? (rebusFill[0] ?? BLANK)
          : baseFill;
    }
    const checksum = checksumRegion(
      asciiBytes(lockedChecksumInput(candidate, document.width, document.height)),
    );
    return {
      status:
        checksum === document.header.scrambledChecksum ? "correct" : "incorrect",
      verification: "checksum",
    };
  }

  const resolved = resolvedValues(document);
  const incorrectCells: number[] = [];
  for (let index = 0; index < document.solution.length; index += 1) {
    if (isBlock(document.solution[index])) continue;
    if (resolved.fill[index] !== resolved.solution[index]) incorrectCells.push(index);
  }
  return incorrectCells.length === 0
    ? { status: "correct", incorrectCells, verification: "plaintext" }
    : { status: "incorrect", incorrectCells, verification: "plaintext" };
}
