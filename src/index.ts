export {
  BLOCK,
  BLANK,
  DIAGRAMLESS_BLOCK,
  ExtensionTag,
  GridMarkup,
  HEADER_SIZE,
  MAGIC,
  MASK_STRING,
  PuzzleType,
  SolutionState,
} from "./constants.js";

export {
  PuzEncodingError,
  PuzError,
  PuzOperationError,
  PuzParseError,
  PuzValidationError,
} from "./errors.js";

export {
  computeDocumentChecksums,
  parsePuz,
  validatePuz,
  writePuz,
} from "./codec.js";

export {
  clearFill,
  createPuz,
  setCellFill,
  setClues,
  setFill,
  setMetadata,
  setPuzzleType,
  setSolution,
  setSolutionState,
} from "./document.js";

export {
  checkFill,
  getAcrossEntries,
  getCell,
  getCells,
  getColumns,
  getDownEntries,
  getEntries,
  getProgress,
  getRows,
  isBlock,
} from "./grid.js";

export {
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
} from "./extensions.js";

export {
  fillHasBlanks,
  isSolutionLocked,
  lockSolution,
  unlockSolution,
} from "./operations.js";

export {
  normalizeKey,
  scrambleSolution,
  scrambleString,
  solutionChecksumInput,
  unscrambleSolution,
  unscrambleString,
} from "./scramble.js";

export {
  checksumRegion,
  checksumRegions,
  computeComponentChecksums,
  computeGlobalChecksum,
  computeMaskedChecksums,
  maskChecksums,
  unmaskChecksums,
} from "./checksum.js";

export type { KnownExtensionTag } from "./constants.js";
export type { PuzComponentChecksums } from "./checksum.js";
export type { ExtensionWriteOptions } from "./extensions.js";
export type { NormalizedPuzKey } from "./scramble.js";
export type {
  Direction,
  ParsePuzOptions,
  PuzBinaryInput,
  PuzCell,
  PuzChecksums,
  PuzCheckResult,
  PuzDiagnostic,
  PuzDocument,
  PuzEntry,
  PuzExtensionRecord,
  PuzHeader,
  PuzInitializer,
  PuzKey,
  PuzMetadata,
  PuzOperationResult,
  PuzParseResult,
  PuzProgress,
  PuzRawString,
  PuzRawStrings,
  PuzRebus,
  PuzTimer,
  PuzUnlockResult,
  PuzWriteResult,
  ValidationMode,
  WritePuzOptions,
} from "./types.js";
