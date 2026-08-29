import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectories: string[] = [];

function run(command: string, args: readonly string[]): string {
  return execFileSync(command, args, {
    cwd: packageRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      NO_COLOR: "1",
      npm_config_cache: join(tmpdir(), "puzjs-npm-cache"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function npmCommand(): string {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

beforeAll(() => {
  run(npmCommand(), ["run", "build"]);
}, 120_000);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("published package", () => {
  it("loads through the ESM export from plain JavaScript", () => {
    const entry = pathToFileURL(join(packageRoot, "dist/index.js")).href;
    const script = `
      import { createPuz, writePuz } from ${JSON.stringify(entry)};
      const puzzle = createPuz({
        width: 3,
        height: 3,
        solution: "ABCDEFGHI",
        clues: ["1A", "1D", "2D", "3D", "4A", "5A"]
      });
      const result = writePuz(puzzle);
      if (!(result.bytes instanceof Uint8Array) || result.bytes.length <= 52) {
        throw new Error("invalid ESM serialization result");
      }
    `;

    expect(() =>
      run(process.execPath, ["--input-type=module", "--eval", script]),
    ).not.toThrow();
  });

  it("loads through CommonJS require from plain JavaScript", () => {
    const entry = join(packageRoot, "dist/index.cjs");
    const script = `
      const { scrambleString, unscrambleString } = require(${JSON.stringify(entry)});
      const scrambled = scrambleString("AEBFCDG", 1234);
      if (scrambled !== "MLOOPKJ" || unscrambleString(scrambled, 1234) !== "AEBFCDG") {
        throw new Error("invalid CommonJS scrambling result");
      }
    `;

    expect(() => run(process.execPath, ["--eval", script])).not.toThrow();
  });

  it("ships declarations consumable by a strict TypeScript project", () => {
    const directory = mkdtempSync(join(tmpdir(), "puzjs-types-"));
    temporaryDirectories.push(directory);
    const source = join(directory, "consumer.ts");
    const config = join(directory, "tsconfig.json");

    writeFileSync(
      source,
      `
        import {
          createPuz,
          parsePuz,
          writePuz,
          type PuzDocument,
          type PuzWriteResult
        } from "@petermonky/puzjs";

        const document: PuzDocument = createPuz({
          width: 3,
          height: 3,
          solution: "ABCDEFGHI",
          clues: ["1A", "1D", "2D", "3D", "4A", "5A"]
        });
        const written: PuzWriteResult = writePuz(document);
        parsePuz(written.bytes, { validation: "strict" });
      `,
    );
    writeFileSync(
      config,
      JSON.stringify(
        {
          compilerOptions: {
            paths: {
              "@petermonky/puzjs": [join(packageRoot, "dist/index.d.ts")],
            },
            target: "ES2020",
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            skipLibCheck: false,
            noEmit: true,
          },
          files: [source],
        },
        undefined,
        2,
      ),
    );

    expect(() =>
      run(process.execPath, [
        join(packageRoot, "node_modules/typescript/bin/tsc"),
        "--project",
        config,
      ]),
    ).not.toThrow();
  });

  it("bundles for browsers without Node polyfills or built-ins", async () => {
    const result = await build({
      absWorkingDir: packageRoot,
      bundle: true,
      format: "esm",
      logLevel: "silent",
      platform: "browser",
      stdin: {
        contents: `
          import { createPuz, getEntries } from "@petermonky/puzjs";
          const puzzle = createPuz({
            width: 3,
            height: 3,
            solution: "ABCDEFGHI",
            clues: ["1A", "1D", "2D", "3D", "4A", "5A"]
          });
          globalThis.entryCount = getEntries(puzzle).length;
        `,
        loader: "js",
        resolveDir: packageRoot,
        sourcefile: "browser-consumer.js",
      },
      write: false,
    });

    const output = result.outputFiles[0]?.text ?? "";
    expect(output.length).toBeGreaterThan(0);
    expect(output).not.toMatch(/(?:node:|require\(["'](?:fs|path|buffer)["']\))/);
  });

  it("contains only the intended publication files", () => {
    const report = JSON.parse(
      run(npmCommand(), ["pack", "--dry-run", "--json"]),
    ) as Array<{ files: Array<{ path: string }> }>;
    const paths = report[0]?.files.map((file) => file.path) ?? [];

    expect(paths).toContain("package.json");
    expect(paths).toContain("README.md");
    expect(paths).toContain("CHANGELOG.md");
    expect(paths).toContain("LICENSE");
    expect(paths).toContain("dist/index.js");
    expect(paths).toContain("dist/index.cjs");
    expect(paths).toContain("dist/index.d.ts");
    expect(paths.every((path) => !path.startsWith("src/"))).toBe(true);
    expect(paths.every((path) => !path.startsWith("test/"))).toBe(true);
  });

  it("has publishable metadata and no runtime dependencies", () => {
    const manifest = JSON.parse(
      readFileSync(join(packageRoot, "package.json"), "utf8"),
    ) as {
      name?: string;
      private?: boolean;
      dependencies?: Record<string, string>;
      publishConfig?: { access?: string; registry?: string };
      repository?: { url?: string };
    };
    expect(manifest.name).toBe("@petermonky/puzjs");
    expect(manifest.private).not.toBe(true);
    expect(manifest.publishConfig).toEqual({
      access: "public",
      registry: "https://registry.npmjs.org/",
    });
    expect(manifest.repository?.url).toContain("github.com/petermonky/puzjs");
    expect(manifest.dependencies ?? {}).toEqual({});
  });
});
