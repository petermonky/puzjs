import { describe, expect, it } from "vitest";

import { ExtensionTag, GridMarkup, PuzzleType, SolutionState } from "../src/constants.js";
import {
  appendExtension,
  getCellMarkup,
  getExtensions,
  getMarkup,
  getRebus,
  getRebusFill,
  getTimer,
  removeExtensions,
  removeRebusSolution,
  removeTimer,
  setCellMarkup,
  setRebusFill,
  setRebusSolution,
  setTimer,
  updateExtension,
  validateExtensions,
} from "../src/extensions.js";
import type { PuzDocument, PuzExtensionRecord } from "../src/types.js";

function documentWith(
  extensions: readonly PuzExtensionRecord[] = [],
  version = "1.3",
): PuzDocument {
  return {
    width: 3,
    height: 2,
    solution: "ABCDEF",
    fill: "------",
    metadata: { title: "Test", author: "Author", copyright: "", notes: "" },
    clues: [],
    header: {
      version,
      puzzleType: PuzzleType.Normal,
      solutionState: SolutionState.Unlocked,
      scrambledChecksum: 0,
      reserved1: new Uint8Array(2),
      reserved2: new Uint8Array(12),
      storedChecksums: { global: 0, cib: 0, masked: new Uint8Array(8) },
    },
    extensions,
    preamble: new Uint8Array(),
    trailer: new Uint8Array(),
  };
}

function ascii(value: string): Uint8Array {
  return Uint8Array.from([...value], (character) => character.charCodeAt(0));
}

describe("raw extension operations", () => {
  it("preserves order and duplicates while updating only the last occurrence", () => {
    const base = documentWith();
    const first = appendExtension(base, "ZZZZ", Uint8Array.of(1));
    const duplicated = appendExtension(first, "ZZZZ", Uint8Array.of(2));
    const updated = updateExtension(duplicated, "ZZZZ", Uint8Array.of(3));

    expect(base.extensions).toHaveLength(0);
    expect(getExtensions(updated, "ZZZZ").map((record) => [...record.data])).toEqual([
      [1],
      [3],
    ]);
    expect([...duplicated.extensions[1]!.data]).toEqual([2]);

    const removed = removeExtensions(updated, "ZZZZ");
    expect(removed.extensions).toHaveLength(0);
    expect(removeExtensions(removed, "ZZZZ")).toBe(removed);
  });

  it("supports exact raw records and clones their byte arrays", () => {
    const record: PuzExtensionRecord = {
      tag: "VEND",
      tagBytes: ascii("VEND"),
      data: Uint8Array.of(4, 5),
      checksum: 123,
      terminator: 7,
      offset: 99,
    };
    const result = appendExtension(documentWith(), record);
    record.data[0] = 9;

    expect(result.extensions[0]).toMatchObject({ checksum: 123, terminator: 7, offset: 99 });
    expect([...result.extensions[0]!.data]).toEqual([4, 5]);
  });
});

describe("rebus extensions", () => {
  it("uses the last well-formed duplicate of each typed record", () => {
    let document = documentWith();
    document = appendExtension(document, ExtensionTag.Rebus, Uint8Array.of(1, 0, 0, 0, 0, 0));
    document = appendExtension(document, ExtensionTag.RebusSolutions, ascii(" 0:HEART;"));
    document = appendExtension(
      document,
      ExtensionTag.RebusFill,
      Uint8Array.of(72, 69, 0, 0, 0, 0, 0, 0),
    );
    document = appendExtension(document, ExtensionTag.Rebus, Uint8Array.of(2));

    const rebus = getRebus(document);
    expect(rebus).toBeDefined();
    expect([...rebus!.table]).toEqual([1, 0, 0, 0, 0, 0]);
    expect([...rebus!.solutions]).toEqual([[0, "HEART"]]);
    expect(rebus!.fill).toEqual(["HE", "", "", "", "", ""]);
    expect(getRebusFill(document, 0)).toBe("HE");

    const codes = validateExtensions(document).map((diagnostic) => diagnostic.code);
    expect(codes).toContain("EXTENSION_DUPLICATE");
    expect(codes).toContain("EXTENSION_GRID_SIZE_MISMATCH");
  });

  it("creates, shares, splits, fills, and removes rebus assignments immutably", () => {
    const base = documentWith();
    const one = setRebusSolution(base, 0, "HEART");
    const shared = setRebusSolution(one, 1, "HEART");
    const split = setRebusSolution(shared, 0, "STAR");

    expect(getRebus(base)).toBeUndefined();
    expect([...getRebus(shared)!.table]).toEqual([1, 1, 0, 0, 0, 0]);
    expect([...getRebus(shared)!.solutions]).toEqual([[0, "HEART"]]);
    expect([...getRebus(split)!.table]).toEqual([2, 1, 0, 0, 0, 0]);
    expect([...getRebus(split)!.solutions]).toEqual([
      [0, "HEART"],
      [1, "STAR"],
    ]);

    const filled = setRebusFill(split, 0, "STAR");
    expect(getRebusFill(filled, 0)).toBe("STAR");
    expect(getRebusFill(split, 0)).toBeUndefined();

    const removed = removeRebusSolution(filled, 0);
    expect([...getRebus(removed)!.table]).toEqual([0, 1, 0, 0, 0, 0]);
    expect([...getRebus(removed)!.solutions]).toEqual([[0, "HEART"]]);
    expect(getRebusFill(removed, 0)).toBeUndefined();
    expect(() => setRebusFill(removed, 2, "NOPE")).toThrow(/not a rebus cell/);
  });

  it("rejects rebus assignments on block cells", () => {
    const document = { ...documentWith(), solution: ".BCDEF", fill: ".-----" };
    expect(() => setRebusSolution(document, 0, "BLOCKED")).toThrow(
      /block and cannot hold a rebus/,
    );
  });

  it("writes padded RTBL keys, fully terminated RUSR data, and upgrades Unicode to v2", () => {
    let document = setRebusSolution(documentWith(), 0, "🧩");
    document = setRebusFill(document, 0, "🧩");

    expect(document.header.version).toBe("2.0");
    expect(new TextDecoder().decode(getExtensions(document, ExtensionTag.RebusSolutions)[0]!.data)).toBe(
      " 0:🧩;",
    );
    const rusr = getExtensions(document, ExtensionTag.RebusFill)[0]!.data;
    expect(rusr[rusr.length - 1]).toBe(0);
    expect(getRebus(document)!.fill).toEqual(["🧩", "", "", "", "", ""]);
  });

  it("keeps Windows-1252 text in v1 files", () => {
    const document = setRebusSolution(documentWith(), 0, "“WORD”");
    const rtbl = getExtensions(document, ExtensionTag.RebusSolutions)[0]!.data;

    expect(document.header.version).toBe("1.3");
    expect([...rtbl]).toContain(0x93);
    expect([...rtbl]).toContain(0x94);
    expect(getRebus(document)!.solutions.get(0)).toBe("“WORD”");
  });
});

describe("markup extensions", () => {
  it("falls back past malformed duplicates and preserves unknown bits on edit", () => {
    let document = documentWith();
    document = appendExtension(document, ExtensionTag.Markup, Uint8Array.of(0x85, 0, 0, 0, 0, 0));
    document = appendExtension(document, ExtensionTag.Markup, Uint8Array.of(0x80));

    expect(getCellMarkup(document, 0)).toBe(0x85);
    const edited = setCellMarkup(document, 0, GridMarkup.Incorrect | 0x0f);

    expect(getCellMarkup(edited, 0)).toBe(0x25);
    expect([...getMarkup(document)]).toEqual([0x85, 0, 0, 0, 0, 0]);
    expect([...edited.extensions[1]!.data]).toEqual([0x80]);
  });

  it("returns independent zero-filled markup when GEXT is absent", () => {
    const document = documentWith();
    const markup = getMarkup(document);
    markup[0] = 0xff;
    expect(getCellMarkup(document, 0)).toBe(0);
  });
});

describe("timer extensions", () => {
  it("uses a well-formed timer, updates it in place, and removes all duplicates", () => {
    let document = documentWith();
    document = appendExtension(document, ExtensionTag.Timer, ascii("12,0"));
    document = appendExtension(document, ExtensionTag.Timer, ascii("invalid"));

    expect(getTimer(document)).toEqual({ elapsedSeconds: 12, running: true });
    const updated = setTimer(document, { elapsedSeconds: 34, running: false });
    expect(getTimer(updated)).toEqual({ elapsedSeconds: 34, running: false });
    expect(new TextDecoder().decode(updated.extensions[0]!.data)).toBe("34,1");
    expect(new TextDecoder().decode(updated.extensions[1]!.data)).toBe("invalid");

    const removed = removeTimer(updated);
    expect(getTimer(removed)).toBeUndefined();
    expect(getExtensions(removed, ExtensionTag.Timer)).toHaveLength(0);
  });

  it("rejects invalid timer values", () => {
    expect(() => setTimer(documentWith(), -1, true)).toThrow(RangeError);
    expect(() => setTimer(documentWith(), Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });

  it("skips a later parseable duplicate with a bad payload checksum", () => {
    let document = appendExtension(documentWith(), ExtensionTag.Timer, ascii("12,0"));
    document = appendExtension(document, ExtensionTag.Timer, ascii("99,1"), {
      checksum: 0,
    });

    expect(getTimer(document)).toEqual({ elapsedSeconds: 12, running: true });
    const updated = setTimer(document, 20, false);
    expect(getTimer(updated)).toEqual({ elapsedSeconds: 20, running: false });
    expect(new TextDecoder().decode(updated.extensions[0]!.data)).toBe("20,1");
    expect(new TextDecoder().decode(updated.extensions[1]!.data)).toBe("99,1");
    expect(validateExtensions(updated).map(({ code }) => code)).toContain(
      "EXTENSION_CHECKSUM_MISMATCH",
    );
  });
});

describe("extension validation", () => {
  it("reports framing, checksum, payload, and rebus relationship diagnostics", () => {
    let document = appendExtension(
      documentWith(),
      ExtensionTag.Rebus,
      Uint8Array.of(2, 0, 0, 0, 0, 0),
      { checksum: 0, terminator: 1 },
    );
    document = appendExtension(
      document,
      ExtensionTag.RebusFill,
      Uint8Array.of(0, 88, 0, 0, 0, 0, 0),
    );
    document = appendExtension(document, ExtensionTag.Timer, ascii("01,0"));

    const diagnostics = validateExtensions(document);
    const codes = diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes).toContain("EXTENSION_INVALID_TERMINATOR");
    expect(codes).toContain("EXTENSION_CHECKSUM_MISMATCH");
    expect(codes).toContain("EXTENSION_INVALID_LTIM");
    expect(codes).toContain("EXTENSION_REBUS_FILL_WITHOUT_CELL");
  });
});
