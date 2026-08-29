# puzjs

`puzjs` is a small, zero-runtime-dependency TypeScript toolkit for Across Lite
`.puz` files. It parses, validates, edits, writes, and scrambles puzzles without
requiring Node-specific APIs. The same package works from TypeScript or plain
JavaScript in modern browsers and Node.js 18+.

> This repository is currently private and publication is intentionally
> deferred. The unscoped `puzjs` name is already registered on npm.

## What it supports

- Versions 1.x (Windows-1252 text) and 2.x (UTF-8 text)
- Standard and diagramless grids, partial fills, and puzzles with no solution
- Clue numbering and Across/Down entry, cell, progress, and answer helpers
- Rebus solutions and user entries (`GRBS`, `RTBL`, and `RUSR`)
- Cell markup (`GEXT`) and timers (`LTIM`)
- Across Lite solution locking and unlocking
- Offset-aware diagnostics for checksums and malformed optional data
- Ordered, lossless preservation of duplicate, unknown, and vendor extensions
- Preservation of reserved header bytes, file preambles, and trailing bytes

The format has no official normative specification. Typed support covers the
established extensions above; unknown and nonstandard records, including
`META` and `CHKD`, remain available through the raw extension API.

## Install and build

```sh
npm install
npm run build
```

The build emits ESM, CommonJS, source maps, and TypeScript declarations. There
are no runtime dependencies.

## Parse, inspect, edit, and write

```ts
import {
  getEntries,
  parsePuz,
  setCellFill,
  writePuz,
} from "puzjs";

const input = new Uint8Array(await file.arrayBuffer());
const { document, diagnostics } = parsePuz(input);

for (const diagnostic of diagnostics) {
  console.warn(diagnostic.code, diagnostic.message, diagnostic.offset);
}

console.log(document.metadata.title);
console.log(getEntries(document));

const edited = setCellFill(document, 0, "A");
const { bytes, document: serialized, diagnostics: writeDiagnostics } =
  writePuz(edited);
```

`parsePuz` accepts an `ArrayBuffer` or any `ArrayBufferView`, including a Node
`Buffer`. It returns a plain immutable-style document: editing helpers return a
new document and do not mutate their input. `writePuz` returns both the encoded
bytes and the normalized document containing the checksums and version that
were actually written.

Parsing defaults to `validation: "report"`. Use `"strict"` to reject validation
failures or `"none"` when checksum validation is deliberately unnecessary:

```ts
const parsed = parsePuz(input, { validation: "strict" });
const diagnostics = validatePuz(parsed.document);
```

When passed bytes, `validatePuz` verifies stored core and extension checksums.
When passed a document, it validates the logical model and raw extension
records; immutable edits keep the source header checksums stale until
`writePuz` replaces them.

Structural impossibilities throw `PuzParseError`. Validation errors expose
their complete diagnostic list through `PuzValidationError.diagnostics`.

## Create a puzzle

```ts
import { createPuz, writePuz } from "puzjs";

const puzzle = createPuz({
  width: 3,
  height: 3,
  solution: "ABCDEFGHI",
  title: "Tiny example",
  author: "Example constructor",
  clues: [
    "First row",
    "First column",
    "Second column",
    "Third column",
    "Second row",
    "Third row",
  ],
});

const { bytes } = writePuz(puzzle);
```

Clues use `.puz` order: scan cells row-major, assigning Across before Down when
both entries begin in the same cell. `getEntries`, `getAcrossEntries`, and
`getDownEntries` expose the derived numbering and cell indexes.

The base solution and fill contain one byte-sized character per cell. Use `.`
for a normal block, `:` for a diagramless block, and `-` for an empty fill.
Multi-character answers belong in the rebus extensions:

```ts
import { getRebus, setRebusFill, setRebusSolution } from "puzjs";

const withRebus = setRebusSolution(puzzle, 4, "HEART");
const solvedRebus = setRebusFill(withRebus, 4, "HEART");
console.log(getRebus(solvedRebus));
```

Metadata and rebus text that cannot be represented in Windows-1252 causes the
writer to upgrade the output to version 2.0 and report a `VERSION_UPGRADED`
diagnostic. Unchanged raw strings are retained so a valid, untouched parsed file
can be written byte-for-byte.

## Markup, timer, and raw extensions

```ts
import {
  GridMarkup,
  appendExtension,
  getMarkup,
  getTimer,
  setCellMarkup,
  setTimer,
} from "puzjs";

const marked = setCellMarkup(puzzle, 0, GridMarkup.Circled);
const timed = setTimer(marked, { elapsedSeconds: 95, running: false });

console.log(getMarkup(timed), getTimer(timed));

const vendorData = new Uint8Array([1, 2, 3]);
const withVendorRecord = appendExtension(timed, "VEND", vendorData);
```

Typed readers select the last well-formed duplicate record and validation
reports duplicates. Typed setters update that occurrence, or append a
conventional record if none exists. Raw records retain their tag bytes, payload,
stored checksum, terminator, order, and duplicates. Typed setters and the
tag/payload raw-edit overloads compute a fresh checksum; the exact-record
overloads preserve the supplied value. Untouched raw records, including
deliberately malformed ones, retain their stored checksum exactly.

## Lock and unlock solutions

```ts
import {
  lockSolution,
  scrambleString,
  unlockSolution,
  unscrambleString,
} from "puzjs";

scrambleString("AEBFCDG", 1234); // "MLOOPKJ"
unscrambleString("MLOOPKJ", 1234); // "AEBFCDG"

const locked = lockSolution(puzzle, 5274);
const unlocked = unlockSolution(locked.document, 5274);

if (unlocked.ok) {
  console.log(unlocked.document.solution);
} else {
  console.warn(unlocked.reason);
}
```

Keys are four-digit integers from `1000` through `9999`. Zero-containing keys
are accepted but reported as compatibility warnings because Across Lite did not
historically generate them. Grids below 12 playable cells or above 39 by 39 are
also reported as compatibility concerns. Locking changes only playable base-grid
letters; block positions and rebus records remain intact. A wrong key returns
the original document unchanged.

Solution scrambling is casual obfuscation, not encryption. The keyspace has
only 9,000 values and the verifier is a 16-bit checksum, so brute force and
checksum collisions are practical. A successful unlock means only that the
checksum matched; it is not cryptographic proof that the key or plaintext is
unique.

## API map

- Binary codec: `parsePuz`, `writePuz`, `validatePuz`,
  `computeDocumentChecksums`
- Construction and editing: `createPuz`, `setMetadata`, `setClues`,
  `setSolution`, `setFill`, `setCellFill`, `clearFill`, `setPuzzleType`,
  `setSolutionState`
- Grid helpers: `getCell`, `getCells`, `getRows`, `getColumns`, `getEntries`,
  `getAcrossEntries`, `getDownEntries`, `getProgress`, `checkFill`
- Typed extensions: `getRebus`, `setRebusSolution`, `removeRebusSolution`,
  `getRebusFill`, `setRebusFill`, `getMarkup`, `getCellMarkup`,
  `setCellMarkup`, `getTimer`, `setTimer`, `removeTimer`
- Raw extensions: `getExtensions`, `appendExtension`, `updateExtension`,
  `removeExtensions`, `validateExtensions`
- Scrambling: `scrambleString`, `unscrambleString`, `scrambleSolution`,
  `unscrambleSolution`, `lockSolution`, `unlockSolution`, `isSolutionLocked`

Constants such as `PuzzleType`, `SolutionState`, `GridMarkup`, and
`ExtensionTag`, the error classes, and all public document/result types are also
exported from the package root.

## Scope and compatibility

This package handles the binary `.puz` format only. Across Lite text files,
IPUZ, JPZ, rendering, and filesystem or network I/O are intentionally outside
scope. Files that rely on undocumented application behavior can still produce
compatibility diagnostics even when their bytes are structurally valid.

The implementation was cross-checked against the reverse-engineered
[Confuzzle format notes](https://github.com/rjkat/confuzzle/blob/master/puz.md),
[puzpy's format notes and implementation](https://github.com/alexdej/puzpy),
[Brian Raiter's scrambling analysis](https://www.muppetlabs.com/~breadbox/txt/acre.html)
and its [CC0 reference code](https://www.muppetlabs.com/~breadbox/txt/scramble-c.txt),
plus [XWord's loader](https://github.com/mrichards42/xword/blob/33454713ec2210017121b6d8c13bcec5893fb99b/puz/formats/puz/load_puz.cpp)
for compatibility behavior such as Windows-1252 text. These are
reverse-engineered references, not an official normative specification.

## Development

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run pack:check
```

The test corpus uses original synthetic puzzles and published scrambling
vectors; it does not redistribute commercial crossword content.

## License

MIT
