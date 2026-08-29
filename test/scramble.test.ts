import { describe, expect, it } from "vitest";

import { PuzOperationError } from "../src/errors.js";
import {
  normalizeKey,
  scrambleSolution,
  scrambleString,
  solutionChecksumInput,
  unscrambleSolution,
  unscrambleString,
} from "../src/scramble.js";

describe("normalizeKey", () => {
  it("accepts four-digit numeric and string keys", () => {
    expect(normalizeKey(1234)).toEqual([1, 2, 3, 4]);
    expect(normalizeKey("9010")).toEqual([9, 0, 1, 0]);
    expect(normalizeKey(9999)).toEqual([9, 9, 9, 9]);
  });

  it.each([
    999,
    10_000,
    1234.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "0999",
    "123",
    "12345",
    "12a4",
    " 1234",
  ])("rejects invalid key %p", (key) => {
    expect(() => normalizeKey(key)).toThrow(PuzOperationError);
  });
});

describe("string scrambling", () => {
  it("matches the published seven-character vector", () => {
    expect(scrambleString("AEBFCDG", 1234)).toBe("MLOOPKJ");
    expect(unscrambleString("MLOOPKJ", "1234")).toBe("AEBFCDG");
  });

  it("handles empty and shorter-than-key-digit strings invertibly", () => {
    expect(scrambleString("", 9876)).toBe("");
    for (const value of ["A", "AB", "ABC", "ABCDEF"]) {
      expect(unscrambleString(scrambleString(value, 9876), 9876)).toBe(value);
    }
  });

  it("rejects blocks, lowercase letters, and non-ASCII characters", () => {
    for (const value of ["ABC.DEF", "AbC", "CAFÉ", "A-B"]) {
      expect(() => scrambleString(value, 1234)).toThrow(PuzOperationError);
      expect(() => unscrambleString(value, 1234)).toThrow(PuzOperationError);
    }
  });

  it("round-trips deterministic randomized strings", () => {
    const random = makeRandom(0xc0ffee);
    for (let trial = 0; trial < 250; trial += 1) {
      const length = Math.floor(random() * 200);
      let value = "";
      for (let index = 0; index < length; index += 1) {
        value += String.fromCharCode(0x41 + Math.floor(random() * 26));
      }
      const key = 1000 + Math.floor(random() * 9000);
      expect(unscrambleString(scrambleString(value, key), key)).toBe(value);
    }
  });
});

describe("solution-grid scrambling", () => {
  it("uses column-major playable cells and matches the 3x3 vector", () => {
    expect(solutionChecksumInput("ABC..DEFG", 3, 3)).toBe("AEBFCDG");
    expect(scrambleSolution("ABC..DEFG", 3, 3, 1234)).toBe("MOP..KLOJ");
    expect(unscrambleSolution("MOP..KLOJ", 3, 3, 1234)).toBe("ABC..DEFG");
  });

  it("preserves both ordinary and diagramless block markers", () => {
    const solution = "ABC:.DEFG";
    const scrambled = scrambleSolution(solution, 3, 3, 5274);

    expect(scrambled[3]).toBe(":");
    expect(scrambled[4]).toBe(".");
    expect(solutionChecksumInput(solution, 3, 3)).toBe("AEBFCDG");
    expect(unscrambleSolution(scrambled, 3, 3, 5274)).toBe(solution);
  });

  it("matches Raiter's published 15x15 key-5274 grid", () => {
    const plaintext = [
      "FATE.AWASH.AWOL",
      "LIES.CURIO.SHOE",
      "ELECTORATE.SIZE",
      "ASS.ERST.DIETED",
      "...CENT.HOSTESS",
      "REFITS.JEWISH..",
      "ARITH.KERNS.OAF",
      "NILE.ANNES.DUPE",
      "DEI.OVENS.LOSER",
      "..BODILY.RACERS",
      "GLUTEAL.PEPS...",
      "RESIST.SLUE.SKI",
      "OTTO.REPUBLICAN",
      "OMES.IRATE.RAMS",
      "MERE.XENON.ABET",
    ].join("");
    const scrambled = [
      "HFJI.FBAGF.PZDL",
      "ICBZ.SMEII.HZOE",
      "QLVNNPNKMV.TAMR",
      "XSX.OUWO.XHYQLV",
      "...FQDL.YRFYOMA",
      "WMIVLG.IEXAGC..",
      "YMUXJ.EXZQG.HHZ",
      "MHIA.DGFKV.OJII",
      "SCY.RCSEA.JXEWQ",
      "..XIAMKZ.XMUHYP",
      "WGUCFAL.KQOI...",
      "XLRILV.MUIL.OBU",
      "FCAZ.BWFCJCSDHZ",
      "VWWU.DCAZR.XGLT",
      "TICT.BZDNM.BHMT",
    ].join("");

    expect(scrambleSolution(plaintext, 15, 15, 5274)).toBe(scrambled);
    expect(unscrambleSolution(scrambled, 15, 15, 5274)).toBe(plaintext);
  });

  it("round-trips deterministic randomized grids without moving blocks", () => {
    const random = makeRandom(0x51a7e);
    for (let trial = 0; trial < 100; trial += 1) {
      const width = 1 + Math.floor(random() * 20);
      const height = 1 + Math.floor(random() * 20);
      let solution = "";
      for (let index = 0; index < width * height; index += 1) {
        const roll = random();
        solution +=
          roll < 0.1
            ? "."
            : roll < 0.2
              ? ":"
              : String.fromCharCode(0x41 + Math.floor(random() * 26));
      }
      const key = 1000 + Math.floor(random() * 9000);
      const scrambled = scrambleSolution(solution, width, height, key);

      for (let index = 0; index < solution.length; index += 1) {
        if (solution[index] === "." || solution[index] === ":") {
          expect(scrambled[index]).toBe(solution[index]);
        }
      }
      expect(unscrambleSolution(scrambled, width, height, key)).toBe(solution);
    }
  });

  it("validates dimensions, grid length, and cell characters", () => {
    const invalidCalls = [
      () => scrambleSolution("ABC", 0, 1, 1234),
      () => scrambleSolution("ABC", 3.5, 1, 1234),
      () => scrambleSolution("ABC", 256, 1, 1234),
      () => scrambleSolution("ABC", 3, 0, 1234),
      () => scrambleSolution("ABC", 2, 2, 1234),
      () => scrambleSolution("AbC", 3, 1, 1234),
      () => scrambleSolution("A-C", 3, 1, 1234),
    ];

    for (const call of invalidCalls) expect(call).toThrow(PuzOperationError);
  });
});

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}
