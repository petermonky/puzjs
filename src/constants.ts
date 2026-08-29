export const HEADER_SIZE = 0x34;
export const MAGIC = "ACROSS&DOWN\0";
export const MAGIC_BYTES = Uint8Array.from([
  0x41, 0x43, 0x52, 0x4f, 0x53, 0x53, 0x26, 0x44, 0x4f, 0x57, 0x4e, 0x00,
]);
export const MASK_STRING = "ICHEATED";

export const BLOCK = ".";
export const DIAGRAMLESS_BLOCK = ":";
export const BLANK = "-";

export const PuzzleType = {
  Normal: 0x0001,
  Diagramless: 0x0401,
} as const;

export const SolutionState = {
  Unlocked: 0x0000,
  NotProvided: 0x0002,
  Locked: 0x0004,
} as const;

export const GridMarkup = {
  PreviouslyIncorrect: 0x10,
  Incorrect: 0x20,
  Revealed: 0x40,
  Circled: 0x80,
} as const;

export const ExtensionTag = {
  Rebus: "GRBS",
  RebusSolutions: "RTBL",
  Timer: "LTIM",
  Markup: "GEXT",
  RebusFill: "RUSR",
} as const;

export type KnownExtensionTag =
  (typeof ExtensionTag)[keyof typeof ExtensionTag];
