import {
  BLANK,
  BLOCK,
  DIAGRAMLESS_BLOCK,
  PuzzleType,
  SolutionState,
} from "./constants.js";
import { PuzOperationError } from "./errors.js";
import type {
  PuzDocument,
  PuzExtensionRecord,
  PuzInitializer,
  PuzMetadata,
} from "./types.js";

function copy(value: Uint8Array | undefined, length?: number): Uint8Array {
  if (value === undefined) return new Uint8Array(length ?? 0);
  return value.slice();
}

function assertDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    throw new PuzOperationError("Puzzle dimensions must be integers");
  }
  if (width < 1 || width > 0xff || height < 1 || height > 0xff) {
    throw new PuzOperationError("Puzzle dimensions must be between 1 and 255");
  }
}

function assertGrid(name: string, grid: string, size: number): void {
  if (typeof grid !== "string") {
    throw new PuzOperationError(`${name} must be a string`);
  }
  if (grid.length !== size) {
    throw new PuzOperationError(
      `${name} must contain exactly ${size} single-byte cells`,
    );
  }
  for (let index = 0; index < grid.length; index += 1) {
    const code = grid.charCodeAt(index);
    if (code > 0xff) {
      throw new PuzOperationError(
        `${name} cell ${index} cannot be represented by one byte`,
      );
    }
  }
}

function assertText(name: string, value: string): void {
  if (typeof value !== "string") {
    throw new PuzOperationError(`${name} must be a string`);
  }
  if (value.includes("\0")) {
    throw new PuzOperationError(`${name} cannot contain a NUL character`);
  }
}

function defaultFill(solution: string): string {
  let fill = "";
  for (const cell of solution) {
    fill += cell === BLOCK || cell === DIAGRAMLESS_BLOCK ? cell : BLANK;
  }
  return fill;
}

function cloneExtension(extension: PuzExtensionRecord): PuzExtensionRecord {
  return {
    ...extension,
    tagBytes: extension.tagBytes.slice(),
    data: extension.data.slice(),
  };
}

/**
 * Create a new `.puz` document from base-grid data and clue strings.
 *
 * Empty fill cells default to `-`; block markers are copied from the solution.
 * The returned header checksums are normalized when {@link writePuz} is called.
 */
export function createPuz(initializer: PuzInitializer): PuzDocument {
  assertDimensions(initializer.width, initializer.height);
  const size = initializer.width * initializer.height;
  assertGrid("solution", initializer.solution, size);
  const fill = initializer.fill ?? defaultFill(initializer.solution);
  assertGrid("fill", fill, size);
  for (let index = 0; index < size; index += 1) {
    const solutionBlock =
      initializer.solution[index] === BLOCK ||
      initializer.solution[index] === DIAGRAMLESS_BLOCK;
    const fillBlock =
      fill[index] === BLOCK || fill[index] === DIAGRAMLESS_BLOCK;
    if (
      solutionBlock !== fillBlock ||
      (solutionBlock && initializer.solution[index] !== fill[index])
    ) {
      throw new PuzOperationError(
        `Solution and fill have inconsistent block markers at cell ${index}`,
      );
    }
  }
  if (initializer.clues.length > 0xffff) {
    throw new PuzOperationError("A .puz file cannot contain more than 65535 clues");
  }

  const version = initializer.version ?? "1.3";
  if (!/^\d\.\d(?:[A-Za-z])?$/.test(version)) {
    throw new PuzOperationError(
      "The .puz version must have the form major.minor with an optional revision suffix (for example, 1.3 or 1.2c)",
    );
  }

  const puzzleType = initializer.puzzleType ?? PuzzleType.Normal;
  const solutionState = initializer.solutionState ?? SolutionState.Unlocked;
  if (!Number.isInteger(puzzleType) || puzzleType < 0 || puzzleType > 0xffff) {
    throw new PuzOperationError("Puzzle type must be an unsigned 16-bit value");
  }
  if (
    !Number.isInteger(solutionState) ||
    solutionState < 0 ||
    solutionState > 0xffff
  ) {
    throw new PuzOperationError(
      "Solution state must be an unsigned 16-bit value",
    );
  }

  const metadata = {
    title: initializer.title ?? "",
    author: initializer.author ?? "",
    copyright: initializer.copyright ?? "",
    notes: initializer.notes ?? "",
  };
  assertText("title", metadata.title);
  assertText("author", metadata.author);
  assertText("copyright", metadata.copyright);
  assertText("notes", metadata.notes);
  initializer.clues.forEach((clue, index) =>
    assertText(`clue ${index + 1}`, clue),
  );

  return {
    width: initializer.width,
    height: initializer.height,
    solution: initializer.solution,
    fill,
    metadata,
    clues: [...initializer.clues],
    header: {
      version,
      puzzleType,
      solutionState,
      scrambledChecksum: 0,
      reserved1: new Uint8Array(2),
      reserved2: new Uint8Array(12),
      storedChecksums: {
        global: 0,
        cib: 0,
        masked: new Uint8Array(8),
      },
    },
    extensions: (initializer.extensions ?? []).map(cloneExtension),
    preamble: copy(initializer.preamble),
    trailer: copy(initializer.trailer),
  };
}

/** Return a document with the selected metadata fields replaced. */
export function setMetadata(
  document: PuzDocument,
  metadata: Partial<PuzMetadata>,
): PuzDocument {
  for (const [name, value] of Object.entries(metadata)) {
    if (value !== undefined) assertText(name, value);
  }
  return {
    ...document,
    metadata: { ...document.metadata, ...metadata },
  };
}

/** Replace the ordered `.puz` clue strings without mutating the source document. */
export function setClues(
  document: PuzDocument,
  clues: readonly string[],
): PuzDocument {
  if (clues.length > 0xffff) {
    throw new PuzOperationError("A .puz file cannot contain more than 65535 clues");
  }
  clues.forEach((clue, index) => assertText(`clue ${index + 1}`, clue));
  return { ...document, clues: [...clues] };
}

/** Replace the one-byte-per-cell base solution grid. */
export function setSolution(
  document: PuzDocument,
  solution: string,
): PuzDocument {
  assertGrid("solution", solution, document.width * document.height);
  return { ...document, solution };
}

/** Replace the one-byte-per-cell base fill grid. */
export function setFill(document: PuzDocument, fill: string): PuzDocument {
  assertGrid("fill", fill, document.width * document.height);
  return { ...document, fill };
}

/**
 * Replace one base-grid fill cell.
 *
 * Use {@link setRebusFill} for a multi-character user entry.
 */
export function setCellFill(
  document: PuzDocument,
  index: number,
  value: string,
): PuzDocument {
  const size = document.width * document.height;
  if (!Number.isInteger(index) || index < 0 || index >= size) {
    throw new PuzOperationError(`Cell index ${index} is outside the grid`);
  }
  if (value.length !== 1 || value.charCodeAt(0) > 0xff) {
    throw new PuzOperationError(
      "Base-grid fill values must be exactly one single-byte character; use setRebusFill for rebus text",
    );
  }
  const solutionCell = document.solution[index];
  const solutionBlock =
    solutionCell === BLOCK || solutionCell === DIAGRAMLESS_BLOCK;
  const fillBlock = value === BLOCK || value === DIAGRAMLESS_BLOCK;
  if (
    solutionBlock !== fillBlock ||
    (solutionBlock && value !== solutionCell)
  ) {
    throw new PuzOperationError(
      `Fill value ${JSON.stringify(value)} is inconsistent with the block marker at cell ${index}`,
    );
  }
  return {
    ...document,
    fill: `${document.fill.slice(0, index)}${value}${document.fill.slice(index + 1)}`,
  };
}

/** Clear playable cells to `-` while retaining solution block markers. */
export function clearFill(document: PuzDocument): PuzDocument {
  return { ...document, fill: defaultFill(document.solution) };
}

/** Replace the raw 16-bit puzzle-type field. */
export function setPuzzleType(
  document: PuzDocument,
  puzzleType: number,
): PuzDocument {
  if (!Number.isInteger(puzzleType) || puzzleType < 0 || puzzleType > 0xffff) {
    throw new PuzOperationError("Puzzle type must be an unsigned 16-bit value");
  }
  return {
    ...document,
    header: { ...document.header, puzzleType },
  };
}

/** Replace the raw 16-bit solution-state bitfield. */
export function setSolutionState(
  document: PuzDocument,
  solutionState: number,
): PuzDocument {
  if (
    !Number.isInteger(solutionState) ||
    solutionState < 0 ||
    solutionState > 0xffff
  ) {
    throw new PuzOperationError(
      "Solution state must be an unsigned 16-bit value",
    );
  }
  return {
    ...document,
    header: { ...document.header, solutionState },
  };
}
