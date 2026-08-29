import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  ExtensionTag,
  GridMarkup,
  PuzzleType,
  SolutionState,
  appendExtension,
  createPuz,
  getCellMarkup,
  getEntries,
  getExtensions,
  getRebus,
  getTimer,
  parsePuz,
  setCellMarkup,
  setClues,
  setMetadata,
  setRebusFill,
  setRebusSolution,
  setTimer,
  validatePuz,
  writePuz,
} from "../src/index.js";
import {
  PuzEncodingError,
  PuzParseError,
  PuzValidationError,
} from "../src/errors.js";
import type {
  PuzDiagnostic,
  PuzDocument,
  PuzInitializer,
} from "../src/types.js";

const HEADER_SIZE = 0x34;
const MASK = "ICHEATED";

function ascii(value: string): Uint8Array {
  return Uint8Array.from([...value], (character) => character.charCodeAt(0));
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function basicDocument(
  version = "1.3",
  overrides: Partial<PuzInitializer> = {},
): PuzDocument {
  return createPuz({
    width: 2,
    height: 2,
    solution: "ABCD",
    fill: "----",
    title: "Synthetic square",
    author: "puzjs tests",
    copyright: "CC0",
    notes: "Generated fixture",
    // A completely open 2x2 grid has four entries. The clue strings are in
    // row-major Across-before-Down order, although only the count matters here.
    clues: ["Top row", "Left column", "Right column", "Bottom row"],
    version,
    ...overrides,
  });
}

function diagnosticCodes(diagnostics: readonly PuzDiagnostic[]): string[] {
  return diagnostics.map((item) => item.code);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function referenceChecksum(bytes: Uint8Array, initial = 0): number {
  let checksum = initial & 0xffff;
  for (const byte of bytes) {
    checksum =
      (((checksum >>> 1) | ((checksum & 1) << 15)) + byte) & 0xffff;
  }
  return checksum;
}

interface ReferenceComponents {
  readonly cib: number;
  readonly solution: number;
  readonly fill: number;
  readonly text: number;
}

function referenceMasked(components: ReferenceComponents): Uint8Array {
  const values = [
    components.cib,
    components.solution,
    components.fill,
    components.text,
  ];
  const result = new Uint8Array(8);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index] ?? 0;
    result[index] = MASK.charCodeAt(index) ^ (value & 0xff);
    result[index + 4] = MASK.charCodeAt(index + 4) ^ (value >>> 8);
  }
  return result;
}

function referenceChecksums(
  cib: Uint8Array,
  solution: Uint8Array,
  fill: Uint8Array,
  text: Uint8Array,
): { readonly global: number; readonly cib: number; readonly masked: Uint8Array } {
  const components = {
    cib: referenceChecksum(cib),
    solution: referenceChecksum(solution),
    fill: referenceChecksum(fill),
    text: referenceChecksum(text),
  };
  let global = referenceChecksum(cib);
  global = referenceChecksum(solution, global);
  global = referenceChecksum(fill, global);
  global = referenceChecksum(text, global);
  return {
    global,
    cib: components.cib,
    masked: referenceMasked(components),
  };
}

function copyAndXor(
  bytes: Uint8Array,
  offset: number,
  value = 1,
): Uint8Array {
  const result = bytes.slice();
  result[offset] = (result[offset] ?? 0) ^ value;
  return result;
}

function fixtureBytes(name: string): Uint8Array {
  const hex = readFileSync(new URL(`./fixtures/${name}.hex`, import.meta.url), "utf8")
    .replace(/\s/gu, "");
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

describe(".puz binary codec", () => {
  describe("versioned text encoding and exact round trips", () => {
    it("matches the committed minimal v1.3 golden bytes", () => {
      const document = createPuz({
        width: 2,
        height: 2,
        solution: "ABCD",
        fill: "----",
        title: "T",
        author: "A",
        copyright: "C",
        notes: "N",
        clues: ["1", "2", "3", "4"],
        version: "1.3",
      });
      const golden = fixtureBytes("minimal-v1.3.puz");

      expect(writePuz(document, { validation: "strict" }).bytes).toEqual(golden);
      expect(parsePuz(golden, { validation: "strict" }).document).toEqual(
        expect.objectContaining({
          solution: "ABCD",
          fill: "----",
          clues: ["1", "2", "3", "4"],
        }),
      );
    });

    for (const version of ["1.2", "1.2c", "1.3", "1.4"] as const) {
      it(`round-trips version ${version} byte-for-byte`, () => {
        const first = writePuz(basicDocument(version), { validation: "strict" });
        const parsed = parsePuz(first.bytes, { validation: "strict" });
        const second = writePuz(parsed.document, { validation: "strict" });

        expect(parsed.document.header.version).toBe(version);
        expect(parsed.diagnostics).toEqual([]);
        expect(second.bytes).toEqual(first.bytes);
      });
    }

    it("decodes v1 metadata as Windows-1252, including smart punctuation", () => {
      const title = "“Résumé”—€";
      const written = writePuz(
        basicDocument("1.4", { title, notes: "naïve…" }),
        { validation: "strict" },
      );
      const parsed = parsePuz(written.bytes, { validation: "strict" });

      expect(parsed.document.metadata.title).toBe(title);
      expect(parsed.document.rawStrings?.title.bytes).toEqual(
        Uint8Array.of(
          0x93,
          0x52,
          0xe9,
          0x73,
          0x75,
          0x6d,
          0xe9,
          0x94,
          0x97,
          0x80,
        ),
      );
      expect(writePuz(parsed.document).bytes).toEqual(written.bytes);
    });

    it("encodes and decodes v2 metadata as UTF-8", () => {
      const title = "東京のクロスワード 🧩";
      const written = writePuz(
        basicDocument("2.0", {
          title,
          author: "Zoë",
          notes: "Καλημέρα",
        }),
        { validation: "strict" },
      );
      const parsed = parsePuz(written.bytes, { validation: "strict" });

      expect(parsed.document.header.version).toBe("2.0");
      expect(parsed.document.metadata).toMatchObject({
        title,
        author: "Zoë",
        notes: "Καλημέρα",
      });
      expect(parsed.document.rawStrings?.title.bytes).toEqual(
        new TextEncoder().encode(title),
      );
      expect(writePuz(parsed.document, { validation: "strict" }).bytes).toEqual(
        written.bytes,
      );
    });

    it("ranks multiple plausible magic headers and preserves a false preamble candidate", () => {
      const valid = writePuz(basicDocument(), { validation: "strict" }).bytes;
      const falseHeader = new Uint8Array(HEADER_SIZE);
      falseHeader.set(ascii("ACROSS&DOWN\0"), 2);
      falseHeader.set(ascii("1.3\0"), 0x18);
      falseHeader[0x2c] = 1;
      falseHeader[0x2d] = 1;
      const combined = concat(falseHeader, valid);

      const parsed = parsePuz(combined);

      expect(parsed.document.metadata.title).toBe("Synthetic square");
      expect(parsed.document.preamble).toEqual(falseHeader);
      expect(diagnosticCodes(parsed.diagnostics)).toEqual(["MULTIPLE_HEADERS"]);
      expect(writePuz(parsed.document).bytes).toEqual(combined);
    });

    it("serializes diagramless no-solution state with timer and markup", () => {
      let document = createPuz({
        width: 3,
        height: 3,
        solution: ":ABC:DEFG",
        clues: [],
        puzzleType: PuzzleType.Diagramless,
        solutionState: SolutionState.NotProvided,
      });
      document = setClues(
        document,
        getEntries(document).map((entry) => `${entry.number} ${entry.direction}`),
      );
      document = setTimer(document, { elapsedSeconds: 45, running: true });
      document = setCellMarkup(
        document,
        1,
        GridMarkup.Circled | GridMarkup.Revealed,
      );

      const written = writePuz(document, { validation: "strict" });
      const parsed = parsePuz(written.bytes, { validation: "strict" }).document;

      expect(parsed.header.puzzleType).toBe(PuzzleType.Diagramless);
      expect(parsed.header.solutionState).toBe(SolutionState.NotProvided);
      expect(parsed.solution).toBe(":ABC:DEFG");
      expect(getTimer(parsed)).toEqual({ elapsedSeconds: 45, running: true });
      expect(getCellMarkup(parsed, 1)).toBe(
        GridMarkup.Circled | GridMarkup.Revealed,
      );
    });

    it("reports malformed v2 UTF-8 with an offset and keeps reporting it when checksum validation is disabled", () => {
      const valid = writePuz(basicDocument("2.0"), {
        validation: "strict",
      }).bytes;
      const titleOffset = HEADER_SIZE + 2 * 4;
      const malformed = valid.slice();
      malformed[titleOffset] = 0xc3;
      malformed[titleOffset + 1] = 0x28;

      const reported = parsePuz(malformed);
      const utf8Diagnostic = reported.diagnostics.find(
        (item) => item.code === "INVALID_UTF8",
      );
      expect(utf8Diagnostic).toMatchObject({
        severity: "error",
        offset: titleOffset + 1,
      });
      expect(reported.document.metadata.title.startsWith("�(")).toBe(true);
      expect(() => parsePuz(malformed, { validation: "strict" })).toThrow(
        PuzValidationError,
      );
      expect(
        diagnosticCodes(parsePuz(malformed, { validation: "none" }).diagnostics),
      ).toEqual(["INVALID_UTF8"]);
    });

    it("preserves preamble, trailer, reserved bytes, and their exact placement", () => {
      const preamble = Uint8Array.of(0x50, 0x55, 0x5a, 0x00, 0xfe);
      const trailer = Uint8Array.of(0x01, 0x00, 0xff, 0x02, 0x03);
      const base = basicDocument("1.3", { preamble, trailer });
      const document: PuzDocument = {
        ...base,
        header: {
          ...base.header,
          reserved1: Uint8Array.of(0xaa, 0xbb),
          reserved2: Uint8Array.from({ length: 12 }, (_, index) => index + 1),
        },
      };

      const written = writePuz(document, { validation: "strict" });
      const parsed = parsePuz(written.bytes, { validation: "strict" });

      expect(written.bytes.slice(0, preamble.length)).toEqual(preamble);
      expect(parsed.document.preamble).toEqual(preamble);
      expect(parsed.document.trailer).toEqual(trailer);
      expect(parsed.document.header.reserved1).toEqual(Uint8Array.of(0xaa, 0xbb));
      expect(parsed.document.header.reserved2).toEqual(
        Uint8Array.from({ length: 12 }, (_, index) => index + 1),
      );
      expect(writePuz(parsed.document, { validation: "strict" }).bytes).toEqual(
        written.bytes,
      );
    });
  });

  describe("core checksums", () => {
    for (const version of ["1.2", "1.2c", "1.3", "1.4", "2.0"] as const) {
      it(`matches an independent checksum implementation for version ${version}`, () => {
        const notesIncluded = version !== "1.2" && version !== "1.2c";
        const document = basicDocument(version, {
          title: "T",
          author: "",
          copyright: "",
          notes: "N",
          clues: ["C", "", "", ""],
        });
        const written = writePuz(document, { validation: "strict" });
        const cib = Uint8Array.of(2, 2, 4, 0, 1, 0, 0, 0);
        const text = notesIncluded
          ? Uint8Array.of(0x54, 0, 0x43, 0x4e, 0)
          : Uint8Array.of(0x54, 0, 0x43);
        const expected = referenceChecksums(
          cib,
          ascii("ABCD"),
          ascii("----"),
          text,
        );

        expect(readUint16LE(written.bytes, 0x00)).toBe(expected.global);
        expect(readUint16LE(written.bytes, 0x0e)).toBe(expected.cib);
        expect(written.bytes.slice(0x10, 0x18)).toEqual(expected.masked);
        expect(written.document.header.storedChecksums).toEqual(expected);
      });
    }

    it("excludes notes before 1.3 and includes them from 1.3 onward", () => {
      const v12WithNotes = writePuz(basicDocument("1.2", { notes: "ignored" }));
      const v12EmptyNotes = writePuz(basicDocument("1.2", { notes: "" }));
      const v13WithNotes = writePuz(basicDocument("1.3", { notes: "included" }));
      const v13EmptyNotes = writePuz(basicDocument("1.3", { notes: "" }));

      expect(v12WithNotes.document.header.storedChecksums).toEqual(
        v12EmptyNotes.document.header.storedChecksums,
      );
      expect(v13WithNotes.document.header.storedChecksums.global).not.toBe(
        v13EmptyNotes.document.header.storedChecksums.global,
      );
      expect(v13WithNotes.document.header.storedChecksums.masked).not.toEqual(
        v13EmptyNotes.document.header.storedChecksums.masked,
      );
    });

    it("does not checksum synthetic NUL bytes for empty text fields", () => {
      const written = writePuz(
        basicDocument("1.4", {
          title: "",
          author: "",
          copyright: "",
          notes: "",
          clues: ["", "", "", ""],
        }),
        { validation: "strict" },
      );
      const expected = referenceChecksums(
        Uint8Array.of(2, 2, 4, 0, 1, 0, 0, 0),
        ascii("ABCD"),
        ascii("----"),
        new Uint8Array(),
      );

      expect(written.document.header.storedChecksums).toEqual(expected);
    });

    it.each([
      ["global", 0x00, "GLOBAL_CHECKSUM_MISMATCH"],
      ["CIB", 0x0e, "CIB_CHECKSUM_MISMATCH"],
      ["masked", 0x10, "MASKED_CHECKSUM_MISMATCH"],
    ] as const)("reports a corrupt %s checksum field", (_name, offset, code) => {
      const valid = writePuz(basicDocument()).bytes;
      const corrupted = copyAndXor(valid, offset);
      const result = parsePuz(corrupted);

      expect(diagnosticCodes(result.diagnostics)).toContain(code);
      expect(diagnosticCodes(validatePuz(corrupted))).toContain(code);
    });

    it.each([
      ["solution", HEADER_SIZE],
      ["fill", HEADER_SIZE + 4],
      ["text", HEADER_SIZE + 8],
    ] as const)("detects a byte change in the %s component", (_name, offset) => {
      const valid = writePuz(basicDocument()).bytes;
      const corrupted = copyAndXor(valid, offset, 0x01);
      const codes = diagnosticCodes(parsePuz(corrupted).diagnostics);

      expect(codes).toContain("GLOBAL_CHECKSUM_MISMATCH");
      expect(codes).toContain("MASKED_CHECKSUM_MISMATCH");
    });

    it("regenerates affected checksums after an immutable metadata edit", () => {
      const first = writePuz(basicDocument(), { validation: "strict" });
      const parsed = parsePuz(first.bytes, { validation: "strict" }).document;
      const edited = setMetadata(parsed, { title: "A changed synthetic title" });
      const second = writePuz(edited, { validation: "strict" });

      expect(second.bytes).not.toEqual(first.bytes);
      expect(second.document.header.storedChecksums.cib).toBe(
        first.document.header.storedChecksums.cib,
      );
      expect(second.document.header.storedChecksums.global).not.toBe(
        first.document.header.storedChecksums.global,
      );
      expect(second.document.header.storedChecksums.masked).not.toEqual(
        first.document.header.storedChecksums.masked,
      );
      expect(parsePuz(second.bytes, { validation: "strict" }).diagnostics).toEqual(
        [],
      );
    });
  });

  describe("extension framing and lossless preservation", () => {
    it("preserves ordered unknown, duplicate, and empty extensions", () => {
      let document = appendExtension(
        basicDocument(),
        "META",
        Uint8Array.of(1, 2, 3),
      );
      document = appendExtension(document, "VEND", new Uint8Array());
      document = appendExtension(document, "META", Uint8Array.of(9));

      const written = writePuz(document);
      const parsed = parsePuz(written.bytes, { validation: "strict" });

      expect(parsed.document.extensions.map((record) => record.tag)).toEqual([
        "META",
        "VEND",
        "META",
      ]);
      expect(parsed.document.extensions.map((record) => [...record.data])).toEqual([
        [1, 2, 3],
        [],
        [9],
      ]);
      expect(diagnosticCodes(parsed.diagnostics)).toEqual(["EXTENSION_DUPLICATE"]);
      expect(writePuz(parsed.document, { validation: "strict" }).bytes).toEqual(
        written.bytes,
      );
    });

    it("reports but losslessly round-trips bad extension checksums and terminators", () => {
      let document = appendExtension(
        basicDocument(),
        "BAD1",
        Uint8Array.of(1, 2, 3),
        { checksum: 0x1234 },
      );
      document = appendExtension(document, "BAD2", Uint8Array.of(4), {
        terminator: 0x7f,
      });

      const written = writePuz(document);
      expect(diagnosticCodes(written.diagnostics)).toEqual(
        expect.arrayContaining([
          "EXTENSION_CHECKSUM_MISMATCH",
          "EXTENSION_INVALID_TERMINATOR",
        ]),
      );

      const parsed = parsePuz(written.bytes);
      expect(diagnosticCodes(parsed.diagnostics)).toEqual(
        expect.arrayContaining([
          "EXTENSION_CHECKSUM_MISMATCH",
          "EXTENSION_INVALID_TERMINATOR",
        ]),
      );
      expect(writePuz(parsed.document).bytes).toEqual(written.bytes);
      expect(() =>
        parsePuz(written.bytes, { validation: "strict" }),
      ).toThrow(PuzValidationError);
      expect(parsePuz(written.bytes, { validation: "none" }).diagnostics).toEqual(
        [],
      );
    });

    it("reports malformed known payloads while retaining their raw records", () => {
      const document = appendExtension(
        basicDocument(),
        ExtensionTag.RebusSolutions,
        ascii("not-a-table"),
      );
      const written = writePuz(document);
      const parsed = parsePuz(written.bytes);

      expect(diagnosticCodes(parsed.diagnostics)).toContain(
        "EXTENSION_INVALID_RTBL",
      );
      expect(getRebus(parsed.document)).toBeUndefined();
      expect(writePuz(parsed.document).bytes).toEqual(written.bytes);
    });

    it("separates a truncated extension envelope into the arbitrary trailer", () => {
      const base = writePuz(basicDocument(), { validation: "strict" }).bytes;
      const malformed = concat(
        ascii("BORK"),
        Uint8Array.of(0xff, 0xff, 0x00, 0x00, 0x42),
      );
      const bytes = concat(base, malformed);
      const parsed = parsePuz(bytes);

      expect(diagnosticCodes(parsed.diagnostics)).toContain("MALFORMED_EXTENSION");
      expect(parsed.document.extensions).toEqual([]);
      expect(parsed.document.trailer).toEqual(malformed);
      expect(writePuz(parsed.document).bytes).toEqual(bytes);
      expect(() => parsePuz(bytes, { validation: "strict" })).toThrow(
        PuzValidationError,
      );
    });

    it("writes the conventional envelope for an empty extension", () => {
      const document = appendExtension(basicDocument(), "ZERO", new Uint8Array());
      const written = writePuz(document, { validation: "strict" });
      const record = written.document.extensions[0];

      expect(record).toBeDefined();
      const offset = record?.offset ?? -1;
      expect(written.bytes.slice(offset, offset + 9)).toEqual(
        concat(ascii("ZERO"), Uint8Array.of(0, 0, 0, 0, 0)),
      );
      expect(parsePuz(written.bytes, { validation: "strict" }).document.extensions[0])
        .toMatchObject({ tag: "ZERO", checksum: 0, terminator: 0 });
    });
  });

  describe("validation modes and structural failures", () => {
    it("validates fresh and edited document models without treating source checksums as current", () => {
      const fresh = basicDocument();
      expect(validatePuz(fresh)).toEqual([]);

      const normalized = writePuz(fresh, { validation: "strict" });
      const edited = setMetadata(normalized.document, { title: "Edited" });
      expect(validatePuz(edited)).toEqual([]);
      expect(
        diagnosticCodes(validatePuz(normalized.bytes)),
      ).not.toContain("GLOBAL_CHECKSUM_MISMATCH");
    });

    it("reports checksum failures by default, rejects them in strict mode, and skips them in none mode", () => {
      const valid = writePuz(basicDocument(), { validation: "strict" }).bytes;
      const corrupted = copyAndXor(valid, 0x00);

      expect(diagnosticCodes(parsePuz(corrupted).diagnostics)).toContain(
        "GLOBAL_CHECKSUM_MISMATCH",
      );
      expect(() => parsePuz(corrupted, { validation: "strict" })).toThrow(
        PuzValidationError,
      );
      expect(parsePuz(corrupted, { validation: "none" }).diagnostics).toEqual([]);
    });

    it("always throws for inputs without a structurally plausible header", () => {
      const input = ascii("not a puz file");

      expect(() => parsePuz(input)).toThrow(PuzParseError);
      expect(() => parsePuz(input, { validation: "strict" })).toThrow(
        PuzParseError,
      );
      expect(() => parsePuz(input, { validation: "none" })).toThrow(
        PuzParseError,
      );
      expect(diagnosticCodes(validatePuz(input))).toEqual(["STRUCTURE_INVALID"]);
    });

    it.each([
      ["wrong solution length", { solution: "ABC" }, "INVALID_SOLUTION_LENGTH"],
      ["wrong fill length", { fill: "---" }, "INVALID_FILL_LENGTH"],
      ["different block patterns", { fill: "---." }, "BLOCK_PATTERN_MISMATCH"],
      ["wrong clue count", { clues: [] }, "CLUE_COUNT_MISMATCH"],
    ] as const)("refuses structural writes with %s", (_name, change, code) => {
      const invalid = { ...basicDocument(), ...change } as PuzDocument;
      let failure: unknown;
      try {
        writePuz(invalid);
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(PuzValidationError);
      expect(
        failure instanceof PuzValidationError
          ? diagnosticCodes(failure.diagnostics)
          : [],
      ).toContain(code);
    });
  });

  describe("automatic Unicode upgrades", () => {
    it("upgrades non-Windows-1252 metadata to v2 and reports the change", () => {
      const document = setMetadata(basicDocument("1.4"), {
        title: "Crossword 🧩",
      });
      const written = writePuz(document);

      expect(written.document.header.version).toBe("2.0");
      expect(diagnosticCodes(written.diagnostics)).toContain("VERSION_UPGRADED");
      expect(parsePuz(written.bytes, { validation: "strict" }).document.metadata.title)
        .toBe("Crossword 🧩");
      expect(() => writePuz(document, { version: "1.4" })).toThrow(
        PuzEncodingError,
      );
    });

    it("transcodes well-formed RTBL and RUSR payloads during a v1-to-v2 upgrade", () => {
      let document = setRebusSolution(basicDocument("1.4"), 0, "“RÉ”");
      document = setRebusFill(document, 0, "déjà");
      document = setMetadata(document, { notes: "Unicode forces v2: 東京" });

      const beforeRtbl = getExtensions(
        document,
        ExtensionTag.RebusSolutions,
      )[0]?.data;
      expect(beforeRtbl).toContain(0x93);
      expect(beforeRtbl).toContain(0xc9);

      const written = writePuz(document);
      const codes = diagnosticCodes(written.diagnostics);
      expect(written.document.header.version).toBe("2.0");
      expect(codes).toContain("VERSION_UPGRADED");
      expect(codes).toContain("EXTENSIONS_TRANSCODED");

      const parsed = parsePuz(written.bytes, { validation: "strict" }).document;
      const rebus = getRebus(parsed);
      expect(rebus?.solutions.get(0)).toBe("“RÉ”");
      expect(rebus?.fill[0]).toBe("déjà");
      expect(getExtensions(parsed, ExtensionTag.RebusSolutions)[0]?.data).toEqual(
        new TextEncoder().encode(" 0:“RÉ”;"),
      );
      expect(writePuz(parsed, { validation: "strict" }).bytes).toEqual(
        written.bytes,
      );
    });

    it("does not transcode a checksummed but malformed RTBL record", () => {
      const malformedRtbl = concat(
        ascii(" 0:"),
        Uint8Array.of(0xe9),
        ascii("; 0:X;"),
      );
      let document = appendExtension(
        basicDocument("1.4"),
        ExtensionTag.RebusSolutions,
        malformedRtbl,
      );
      document = setMetadata(document, { title: "Upgrade 🧩" });

      const written = writePuz(document);
      const codes = diagnosticCodes(written.diagnostics);

      expect(codes).toContain("VERSION_UPGRADED");
      expect(codes).toContain("EXTENSION_INVALID_RTBL");
      expect(codes).not.toContain("EXTENSIONS_TRANSCODED");
      expect(
        getExtensions(written.document, ExtensionTag.RebusSolutions)[0]?.data,
      ).toEqual(malformedRtbl);
    });
  });
});
