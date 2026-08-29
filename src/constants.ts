/** Fixed byte length of the binary `.puz` header. */
export const HEADER_SIZE = 0x34;
/** NUL-terminated signature found at header offset `0x02`. */
export const MAGIC = "ACROSS&DOWN\0";
export const MAGIC_BYTES = Uint8Array.from([
  0x41, 0x43, 0x52, 0x4f, 0x53, 0x53, 0x26, 0x44, 0x4f, 0x57, 0x4e, 0x00,
]);
/** Conventional XOR mask used for component checksums. */
export const MASK_STRING = "ICHEATED";

/** Normal crossword block marker. */
export const BLOCK = ".";
/** Diagramless crossword block marker. */
export const DIAGRAMLESS_BLOCK = ":";
/** Empty playable-cell marker in a fill grid. */
export const BLANK = "-";

/** Established values for the 16-bit puzzle-type field. */
export const PuzzleType = {
  Normal: 0x0001,
  Diagramless: 0x0401,
} as const;

/** Established bits for the 16-bit solution-state field. */
export const SolutionState = {
  Unlocked: 0x0000,
  NotProvided: 0x0002,
  Locked: 0x0004,
} as const;

/** Established GEXT cell-markup bits. Unrecognized bits remain preservable. */
export const GridMarkup = {
  PreviouslyIncorrect: 0x10,
  Incorrect: 0x20,
  Revealed: 0x40,
  Circled: 0x80,
} as const;

/** Established four-byte extension tags with typed support. */
export const ExtensionTag = {
  Rebus: "GRBS",
  RebusSolutions: "RTBL",
  Timer: "LTIM",
  Markup: "GEXT",
  RebusFill: "RUSR",
} as const;

/** One of the extension tags with typed public operations. */
export type KnownExtensionTag =
  (typeof ExtensionTag)[keyof typeof ExtensionTag];
