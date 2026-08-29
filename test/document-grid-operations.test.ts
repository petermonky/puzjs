import { describe, expect, it } from "vitest";

import {
  GridMarkup,
  PuzzleType,
  SolutionState,
  checkFill,
  checksumRegion,
  clearFill,
  createPuz,
  fillHasBlanks,
  getAcrossEntries,
  getCell,
  getCells,
  getColumns,
  getDownEntries,
  getEntries,
  getProgress,
  getRebus,
  getRows,
  isBlock,
  isSolutionLocked,
  lockSolution,
  setCellFill,
  setCellMarkup,
  setClues,
  setFill,
  setMetadata,
  setPuzzleType,
  setRebusFill,
  setRebusSolution,
  setSolution,
  setSolutionState,
  solutionChecksumInput,
  unlockSolution,
} from "../src/index.js";
import type { PuzDocument } from "../src/types.js";

const SHAPED_SOLUTION = "AB.CDE.FG";
const SHAPED_CLUES = [
  "One across",
  "One down",
  "Two down",
  "Three across",
  "Four down",
  "Five across",
] as const;

function shapedPuzzle(fill?: string): PuzDocument {
  return createPuz({
    width: 3,
    height: 3,
    solution: SHAPED_SOLUTION,
    ...(fill === undefined ? {} : { fill }),
    title: "Synthetic",
    author: "puzjs",
    clues: SHAPED_CLUES,
  });
}

function ascii(value: string): Uint8Array {
  return Uint8Array.from([...value], (character) => character.charCodeAt(0));
}

describe("immutable document construction and edits", () => {
  it("creates defaults and returns changed copies without mutating the source", () => {
    const original = shapedPuzzle();
    const metadata = setMetadata(original, { title: "Edited", notes: "A note" });
    const solution = setSolution(original, "XY.ZUV.WQ");
    const fill = setFill(original, "AB.C-E.FG");
    const cell = setCellFill(original, 0, "A");
    const type = setPuzzleType(original, PuzzleType.Diagramless);
    const state = setSolutionState(original, 0x8000 | SolutionState.NotProvided);

    expect(original.metadata).toEqual({
      title: "Synthetic",
      author: "puzjs",
      copyright: "",
      notes: "",
    });
    expect(metadata).not.toBe(original);
    expect(metadata.metadata).toEqual({
      title: "Edited",
      author: "puzjs",
      copyright: "",
      notes: "A note",
    });
    expect(solution.solution).toBe("XY.ZUV.WQ");
    expect(original.solution).toBe(SHAPED_SOLUTION);
    expect(fill.fill).toBe("AB.C-E.FG");
    expect(cell.fill).toBe("A-.---.--");
    expect(original.fill).toBe("--.---.--");
    expect(type.header.puzzleType).toBe(PuzzleType.Diagramless);
    expect(state.header.solutionState).toBe(0x8000 | SolutionState.NotProvided);
    expect(original.header).toEqual(
      expect.objectContaining({
        puzzleType: PuzzleType.Normal,
        solutionState: SolutionState.Unlocked,
      }),
    );
    expect(clearFill(fill).fill).toBe("--.---.--");
  });

  it("defensively copies clue arrays and rejects invalid cell edits", () => {
    const original = shapedPuzzle();
    const clues: string[] = [...SHAPED_CLUES];
    const edited = setClues(original, clues);
    clues[0] = "Mutated outside";

    expect(edited.clues[0]).toBe("One across");
    expect(original.clues).toEqual(SHAPED_CLUES);
    expect(() => setCellFill(original, -1, "A")).toThrow(/outside the grid/);
    expect(() => setCellFill(original, 9, "A")).toThrow(/outside the grid/);
    expect(() => setCellFill(original, 0, "AB")).toThrow(/exactly one/);
  });
});

describe("grid cells, rows, and clue numbering", () => {
  it("numbers starts row-major with Across before Down at the same cell", () => {
    const document = shapedPuzzle();
    const entries = getEntries(document).map((entry) => ({
      number: entry.number,
      direction: entry.direction,
      clueIndex: entry.clueIndex,
      clue: entry.clue,
      start: entry.start,
      length: entry.length,
      cells: entry.cells,
      solution: entry.solution,
      fill: entry.fill,
    }));

    expect(entries).toEqual([
      {
        number: 1,
        direction: "across",
        clueIndex: 0,
        clue: "One across",
        start: 0,
        length: 2,
        cells: [0, 1],
        solution: "AB",
        fill: "--",
      },
      {
        number: 1,
        direction: "down",
        clueIndex: 1,
        clue: "One down",
        start: 0,
        length: 2,
        cells: [0, 3],
        solution: "AC",
        fill: "--",
      },
      {
        number: 2,
        direction: "down",
        clueIndex: 2,
        clue: "Two down",
        start: 1,
        length: 3,
        cells: [1, 4, 7],
        solution: "BDF",
        fill: "---",
      },
      {
        number: 3,
        direction: "across",
        clueIndex: 3,
        clue: "Three across",
        start: 3,
        length: 3,
        cells: [3, 4, 5],
        solution: "CDE",
        fill: "---",
      },
      {
        number: 4,
        direction: "down",
        clueIndex: 4,
        clue: "Four down",
        start: 5,
        length: 2,
        cells: [5, 8],
        solution: "EG",
        fill: "--",
      },
      {
        number: 5,
        direction: "across",
        clueIndex: 5,
        clue: "Five across",
        start: 7,
        length: 2,
        cells: [7, 8],
        solution: "FG",
        fill: "--",
      },
    ]);
    expect(getAcrossEntries(document).map(({ number }) => number)).toEqual([1, 3, 5]);
    expect(getDownEntries(document).map(({ number }) => number)).toEqual([1, 2, 4]);
  });

  it("exposes row-major coordinates, block state, rows, and bounds checks", () => {
    const document = setCellMarkup(
      setCellFill(shapedPuzzle(), 4, "D"),
      4,
      GridMarkup.Circled | GridMarkup.Revealed,
    );
    const cells = getCells(document);
    const center = getCell(document, 1, 1);

    expect(cells).toHaveLength(9);
    expect(center).toEqual({
      index: 4,
      row: 1,
      column: 1,
      isBlock: false,
      solution: "D",
      fill: "D",
      markup: GridMarkup.Circled | GridMarkup.Revealed,
    });
    expect(cells[2]).toEqual(
      expect.objectContaining({ index: 2, row: 0, column: 2, isBlock: true }),
    );
    expect(getRows(document).map((row) => row.map(({ index }) => index))).toEqual([
      [0, 1, 2],
      [3, 4, 5],
      [6, 7, 8],
    ]);
    expect(
      getColumns(document).map((column) => column.map(({ index }) => index)),
    ).toEqual([
      [0, 3, 6],
      [1, 4, 7],
      [2, 5, 8],
    ]);
    expect(() => getCell(document, -1, 0)).toThrow(RangeError);
    expect(() => getCell(document, 0, 3)).toThrow(RangeError);
  });
});

describe("puzzle kinds, progress, and answer checking", () => {
  it("tracks partial and complete normal-puzzle fills", () => {
    const partial = shapedPuzzle("A-.---.--");
    expect(getProgress(partial)).toEqual({
      playable: 7,
      filled: 1,
      complete: false,
      fraction: 1 / 7,
    });
    expect(fillHasBlanks(partial)).toBe(true);
    expect(checkFill(partial)).toEqual({
      status: "incomplete",
      verification: "none",
    });

    const complete = shapedPuzzle(SHAPED_SOLUTION);
    expect(getProgress(complete)).toEqual({
      playable: 7,
      filled: 7,
      complete: true,
      fraction: 1,
    });
    expect(fillHasBlanks(complete)).toBe(false);
    expect(checkFill(complete)).toEqual({
      status: "correct",
      incorrectCells: [],
      verification: "plaintext",
    });

    const incorrect = setCellFill(complete, 7, "X");
    expect(checkFill(incorrect)).toEqual({
      status: "incorrect",
      incorrectCells: [7],
      verification: "plaintext",
    });
  });

  it("treats colon cells as diagramless blocks and preserves them when clearing", () => {
    const document = createPuz({
      width: 3,
      height: 3,
      solution: "AB:CDE:FG",
      clues: SHAPED_CLUES,
      puzzleType: PuzzleType.Diagramless,
    });

    expect(document.fill).toBe("--:---:--");
    expect(isBlock(":")).toBe(true);
    expect(getCells(document)[2]).toEqual(
      expect.objectContaining({ isBlock: true, solution: ":", fill: ":" }),
    );
    expect(getProgress(document)).toEqual({
      playable: 7,
      filled: 0,
      complete: false,
      fraction: 0,
    });
    expect(clearFill(setFill(document, "AB:C-E:FG")).fill).toBe("--:---:--");
  });

  it("reports checking as unavailable and refuses locking when no solution is supplied", () => {
    const document = createPuz({
      width: 2,
      height: 2,
      solution: "----",
      fill: "A---",
      clues: [],
      solutionState: SolutionState.NotProvided,
    });

    expect(checkFill(document)).toEqual({
      status: "unavailable",
      verification: "none",
    });
    const result = lockSolution(document, 1234);
    expect(result.document).toBe(document);
    expect(result.diagnostics.map(({ code }) => code)).toContain("SOLUTION_NOT_PROVIDED");
  });
});

describe("rebus-aware grid operations", () => {
  it("uses full rebus solutions and user fills in cells, entries, progress, and checking", () => {
    const original = shapedPuzzle("AB.C-E.FG");
    const withSolution = setRebusSolution(original, 4, "DOG");
    const withFill = setRebusFill(withSolution, 4, "DOG");
    const document = setCellMarkup(withFill, 4, GridMarkup.Circled);

    expect(getCell(original, 1, 1)).toEqual(
      expect.objectContaining({ solution: "D", fill: "-", markup: 0 }),
    );
    expect(getCell(document, 1, 1)).toEqual(
      expect.objectContaining({ solution: "DOG", fill: "DOG", markup: GridMarkup.Circled }),
    );
    expect(getAcrossEntries(document).find(({ number }) => number === 3)).toEqual(
      expect.objectContaining({ solution: "CDOGE", fill: "CDOGE" }),
    );
    expect(getProgress(document)).toEqual({
      playable: 7,
      filled: 7,
      complete: true,
      fraction: 1,
    });
    expect(checkFill(document)).toEqual({
      status: "correct",
      incorrectCells: [],
      verification: "plaintext",
    });

    const wrong = setRebusFill(document, 4, "CAT");
    expect(checkFill(wrong)).toEqual({
      status: "incorrect",
      incorrectCells: [4],
      verification: "plaintext",
    });
  });
});

describe("document-level solution locking", () => {
  it("locks and unlocks immutably while preserving unrelated solution-state bits", () => {
    const customState = 0x8000;
    const original = createPuz({
      width: 4,
      height: 4,
      solution: "ABCDEFGHIJKLMNOP",
      fill: "ABCDEFGHIJKLMNOP",
      clues: [],
      solutionState: customState,
    });
    const lockedResult = lockSolution(original, 1234);
    const locked = lockedResult.document;

    expect(lockedResult.diagnostics).toEqual([]);
    expect(locked).not.toBe(original);
    expect(original.solution).toBe("ABCDEFGHIJKLMNOP");
    expect(original.header.solutionState).toBe(customState);
    expect(locked.solution).not.toBe(original.solution);
    expect(locked.fill).toBe(original.fill);
    expect(isSolutionLocked(locked)).toBe(true);
    expect(locked.header.solutionState).toBe(customState | SolutionState.Locked);
    expect(locked.header.scrambledChecksum).not.toBe(0);
    expect(checkFill(locked)).toEqual({ status: "correct", verification: "checksum" });

    const relocked = lockSolution(locked, 1234);
    expect(relocked.document).toBe(locked);
    expect(relocked.diagnostics.map(({ code }) => code)).toContain(
      "SOLUTION_ALREADY_LOCKED",
    );

    const wrong = unlockSolution(locked, 4321);
    expect(wrong).toEqual(
      expect.objectContaining({
        ok: false,
        document: locked,
        reason: "checksum-mismatch",
      }),
    );
    expect(wrong.document).toBe(locked);

    const invalid = unlockSolution(locked, 999);
    expect(invalid).toEqual(
      expect.objectContaining({ ok: false, document: locked, reason: "invalid-key" }),
    );

    const unlocked = unlockSolution(locked, 1234);
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) throw new Error("Expected the correct key to unlock");
    expect(unlocked.verification).toBe("checksum");
    expect(unlocked.document.solution).toBe(original.solution);
    expect(unlocked.document.header.solutionState).toBe(customState);
    expect(unlocked.document.header.scrambledChecksum).toBe(0);
    expect(isSolutionLocked(unlocked.document)).toBe(false);
  });

  it("preserves every rebus extension while the base grid is scrambled", () => {
    let original = createPuz({
      width: 4,
      height: 4,
      solution: "ABCDEFGHIJKLMNOP",
      clues: [],
    });
    original = setRebusSolution(original, 0, "ALPHA");
    original = setRebusFill(original, 0, "ALPHA");
    const extensions = original.extensions;
    const before = getRebus(original);

    const locked = lockSolution(original, 5274).document;
    expect(locked.extensions).toBe(extensions);
    expect(getRebus(locked)).toEqual(before);
    expect(getRebus(locked)?.solutions.get(0)).toBe("ALPHA");
    expect(getRebus(locked)?.fill[0]).toBe("ALPHA");

    const unlocked = unlockSolution(locked, 5274);
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) throw new Error("Expected the correct key to unlock");
    expect(unlocked.document.extensions).toBe(extensions);
    expect(getRebus(unlocked.document)).toEqual(before);
  });

  it("uses complete RUSR answers for locked progress and checking", () => {
    const solvedBase = "ABCDEFGHIJKLMNOP";
    let correct = createPuz({
      width: 4,
      height: 4,
      solution: solvedBase,
      fill: `X${solvedBase.slice(1)}`,
      clues: [],
    });
    correct = setRebusSolution(correct, 0, "ALPHA");
    const missingUserRebus = correct;
    correct = setRebusFill(correct, 0, "ALPHA");

    expect(getProgress(missingUserRebus).complete).toBe(false);
    expect(checkFill(missingUserRebus)).toEqual({
      status: "incomplete",
      verification: "none",
    });

    expect(checkFill(correct)).toEqual({
      status: "correct",
      incorrectCells: [],
      verification: "plaintext",
    });
    const lockedCorrect = lockSolution(correct, 5274).document;
    expect(checkFill(lockedCorrect)).toEqual({
      status: "correct",
      verification: "checksum",
    });

    const lockedWrong = lockSolution(
      setRebusFill(missingUserRebus, 0, "AWFUL"),
      5274,
    ).document;
    expect(checkFill(lockedWrong)).toEqual({
      status: "incorrect",
      incorrectCells: [0],
      verification: "plaintext",
    });
  });

  it("reports arbitrary completed locked fills as incorrect instead of throwing", () => {
    const document = createPuz({
      width: 4,
      height: 4,
      solution: "ABCDEFGHIJKLMNOP",
      fill: "aBCDEFGHIJKLMNOP",
      clues: [],
    });
    const locked = lockSolution(document, 1234).document;

    expect(checkFill(locked)).toEqual({
      status: "incorrect",
      verification: "checksum",
    });
  });

  it("accepts zero as a legitimate locked-solution checksum", () => {
    const document = createPuz({
      width: 1,
      height: 1,
      solution: ".",
      clues: [],
    });
    const locked = lockSolution(document, 1234).document;

    expect(locked.header.scrambledChecksum).toBe(0);
    expect(isSolutionLocked(locked)).toBe(true);
    const unlocked = unlockSolution(locked, 1234);
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) throw new Error("Expected zero-checksum unlock to succeed");
    expect(unlocked.document.solution).toBe(".");
  });

  it("returns Across Lite compatibility warnings without blocking supported operations", () => {
    const small = createPuz({
      width: 3,
      height: 3,
      solution: "ABCDEFGHI",
      clues: [],
    });
    const smallResult = lockSolution(small, 1010);
    expect(isSolutionLocked(smallResult.document)).toBe(true);
    expect(smallResult.diagnostics.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "NONSTANDARD_SCRAMBLE_KEY",
        "NONSTANDARD_SCRAMBLE_SIZE",
      ]),
    );
    expect(smallResult.diagnostics.every(({ severity }) => severity === "warning")).toBe(
      true,
    );

    const oversize = createPuz({
      width: 40,
      height: 1,
      solution: "A".repeat(40),
      clues: [],
    });
    const oversizeResult = lockSolution(oversize, 1234);
    expect(oversizeResult.diagnostics.map(({ code }) => code)).toContain(
      "NONSTANDARD_GRID_SIZE",
    );
    expect(isSolutionLocked(oversizeResult.document)).toBe(true);
  });

  it("documents the 16-bit checksum-collision semantics of locked checking", () => {
    const solution = "CAAA";
    const collidingFill = "ABAA";
    const solutionBytes = ascii(solutionChecksumInput(solution, 4, 1));
    const fillBytes = ascii(solutionChecksumInput(collidingFill, 4, 1));

    expect(solution).not.toBe(collidingFill);
    expect(checksumRegion(solutionBytes)).toBe(8314);
    expect(checksumRegion(fillBytes)).toBe(checksumRegion(solutionBytes));

    const document = createPuz({
      width: 4,
      height: 1,
      solution,
      fill: collidingFill,
      clues: ["Synthetic collision"],
    });
    expect(checkFill(document)).toEqual({
      status: "incorrect",
      incorrectCells: [0, 1],
      verification: "plaintext",
    });

    const locked = lockSolution(document, 1234).document;
    expect(checkFill(locked)).toEqual({ status: "correct", verification: "checksum" });
  });
});
