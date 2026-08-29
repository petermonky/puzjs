import {
  BLOCK,
  DIAGRAMLESS_BLOCK,
  SolutionState,
} from "./constants.js";
import { checksumRegion } from "./checksum.js";
import { getProgress } from "./grid.js";
import {
  normalizeKey,
  scrambleSolution,
  solutionChecksumInput,
  unscrambleSolution,
} from "./scramble.js";
import type {
  PuzDiagnostic,
  PuzDocument,
  PuzKey,
  PuzOperationResult,
  PuzUnlockResult,
} from "./types.js";

function asciiBytes(value: string): Uint8Array {
  return Uint8Array.from(
    [...value].map((character) => character.charCodeAt(0)),
  );
}

function compatibilityDiagnostics(
  document: PuzDocument,
  keyDigits: readonly number[],
): PuzDiagnostic[] {
  const diagnostics: PuzDiagnostic[] = [];
  const playable = [...document.solution].filter(
    (cell) => cell !== BLOCK && cell !== DIAGRAMLESS_BLOCK,
  ).length;

  if (keyDigits.includes(0)) {
    diagnostics.push({
      code: "NONSTANDARD_SCRAMBLE_KEY",
      severity: "warning",
      message:
        "Across Lite generated keys without zero digits; this key is supported by the algorithm but may be nonstandard",
    });
  }
  if (playable < 12) {
    diagnostics.push({
      code: "NONSTANDARD_SCRAMBLE_SIZE",
      severity: "warning",
      message:
        "Across Lite historically refused to scramble solutions with fewer than 12 playable cells",
      expected: 12,
      actual: playable,
    });
  }
  if (document.width > 39 || document.height > 39) {
    diagnostics.push({
      code: "NONSTANDARD_GRID_SIZE",
      severity: "warning",
      message:
        "This grid exceeds the 39 by 39 limit observed in Across Lite, although the binary header can represent it",
      expected: "at most 39x39",
      actual: `${document.width}x${document.height}`,
    });
  }
  return diagnostics;
}

/** Return whether the locked-solution bit is set. */
export function isSolutionLocked(document: PuzDocument): boolean {
  return (document.header.solutionState & SolutionState.Locked) !== 0;
}

/**
 * Obfuscate the base solution with an Across Lite key and set the locked bit.
 *
 * Rebus and other extensions are retained unchanged. Compatibility concerns
 * such as zero-containing keys are returned as warnings.
 *
 * @throws {PuzOperationError} When the key or solution grid cannot be scrambled.
 */
export function lockSolution(
  document: PuzDocument,
  key: PuzKey,
): PuzOperationResult {
  const digits = normalizeKey(key);
  const diagnostics = compatibilityDiagnostics(document, digits);

  if (isSolutionLocked(document)) {
    return {
      document,
      diagnostics: [
        ...diagnostics,
        {
          code: "SOLUTION_ALREADY_LOCKED",
          severity: "warning",
          message: "The solution is already locked; no changes were made",
        },
      ],
    };
  }
  if ((document.header.solutionState & SolutionState.NotProvided) !== 0) {
    return {
      document,
      diagnostics: [
        ...diagnostics,
        {
          code: "SOLUTION_NOT_PROVIDED",
          severity: "error",
          message: "A puzzle without a solution cannot be locked",
        },
      ],
    };
  }

  const checksumInput = solutionChecksumInput(
    document.solution,
    document.width,
    document.height,
  );
  const scrambledChecksum = checksumRegion(asciiBytes(checksumInput));
  const solution = scrambleSolution(
    document.solution,
    document.width,
    document.height,
    key,
  );

  return {
    document: {
      ...document,
      solution,
      header: {
        ...document.header,
        solutionState:
          (document.header.solutionState &
            ~(SolutionState.Locked | SolutionState.NotProvided)) |
          SolutionState.Locked,
        scrambledChecksum,
      },
    },
    diagnostics,
  };
}

/**
 * Attempt to unlock a document and verify the candidate plaintext checksum.
 *
 * A wrong key returns the original document unchanged. Successful verification
 * is collision-prone and is not cryptographic proof of the key.
 */
export function unlockSolution(
  document: PuzDocument,
  key: PuzKey,
): PuzUnlockResult {
  let digits: readonly number[];
  try {
    digits = normalizeKey(key);
  } catch {
    return {
      ok: false,
      document,
      diagnostics: [
        {
          code: "INVALID_SCRAMBLE_KEY",
          severity: "error",
          message: "The key must be an integer from 1000 through 9999",
        },
      ],
      reason: "invalid-key",
    };
  }

  if (!isSolutionLocked(document)) {
    return {
      ok: false,
      document,
      diagnostics: [],
      reason: "not-locked",
    };
  }

  const solution = unscrambleSolution(
    document.solution,
    document.width,
    document.height,
    key,
  );
  const input = solutionChecksumInput(
    solution,
    document.width,
    document.height,
  );
  if (checksumRegion(asciiBytes(input)) !== document.header.scrambledChecksum) {
    return {
      ok: false,
      document,
      diagnostics: compatibilityDiagnostics(document, digits),
      reason: "checksum-mismatch",
    };
  }

  return {
    ok: true,
    document: {
      ...document,
      solution,
      header: {
        ...document.header,
        solutionState: document.header.solutionState & ~SolutionState.Locked,
        scrambledChecksum: 0,
      },
    },
    diagnostics: compatibilityDiagnostics(document, digits),
    verification: "checksum",
  };
}

/** Return whether at least one playable cell lacks a complete user entry. */
export function fillHasBlanks(document: PuzDocument): boolean {
  const progress = getProgress(document);
  return progress.filled < progress.playable;
}
