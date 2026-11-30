import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// `Bun.Transpiler` merges these `export const` lines and the runtime does not, so offsets mapped
// through its text drift past the arm no test reaches. `g`, `K.a` and `K.b` never run, and `debugger` must not pause.
test("branch-cov reports unreached arms after adjacent const declarations", () => {
  // Bun reports scripts by their real path (macOS's temp dir is behind a symlink).
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "ot-branch-cov-test-")))
  try {
    const src = path.join(dir, "min.ts")
    const spec = path.join(dir, "min.test.ts")
    writeFileSync(
      src,
      'export const A = /a/g\nexport const B = /b/g\nexport const C = /c/g\n\nexport function f(x: number) {\n  if (x > 0) {\n    debugger\n    return "positive"\n  }\n  return "other"\n}\n\nexport function g(x: number) {\n  return x\n}\n\nexport class K {\n  a() {}\n  b() {}\n}\n',
    )
    writeFileSync(
      spec,
      'import { expect, test } from "bun:test"\nimport { f } from "./min"\ntest("f", () => expect(f(1)).toBe("positive"))\n',
    )
    const r = spawnSync(
      process.execPath,
      [path.join(import.meta.dir, "branch-cov.ts"), "--files", src, "--tests", spec],
      {
        encoding: "utf8",
        timeout: 10_000,
      },
    )
    expect(
      r.stdout.match(/(\d+\/\d+ arms reached|UNCOVERED \S+  .*)/g)?.map((l) => l.replace(/\S*[\\/]min/, "min")),
    ).toEqual([
      "2/6 arms reached",
      'UNCOVERED min.ts:10:3  return "other"',
      "UNCOVERED min.ts:13:8  export function g(x: number) {",
      "UNCOVERED min.ts:18:3  a() {}",
      "UNCOVERED min.ts:19:3  b() {}",
      "2/6 arms reached",
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 15_000)
