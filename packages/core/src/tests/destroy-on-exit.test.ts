import { describe, expect, it } from "bun:test"
import { spawnSync } from "node:child_process"
import { dirname, extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const testFilePath = fileURLToPath(import.meta.url)
const testDir = dirname(testFilePath)
const fixturePath = join(testDir, `destroy-on-exit.fixture${extname(testFilePath)}`)
const packageRoot = testFilePath.includes(`${sep}.node-test${sep}`)
  ? resolve(testDir, "..", "..", "..")
  : resolve(testDir, "..", "..")
const workspaceRoot = resolve(packageRoot, "..", "..")

type ExitMode =
  | "idle"
  | "during-render"
  | "destroy-first"
  | "on-destroy-exit"
  | "destroy-listener-exit"
  | "root-destroyed-exit"
  | "session-error-exit"
  | "setup-throw-exit"
  | "signal"
  | "signal-hangup"
  | "signal-during-resume"
  | "stop"

const runFixture = (code: number, mode: ExitMode) => {
  const result = spawnSync(process.execPath, [...getFixtureRuntimeArgs(), fixturePath, code.toString(), mode], {
    cwd: packageRoot,
    env: { ...process.env, OSC7577_TOKEN: "dummy-token-replace-me" },
    timeout: 5000,
    // A stopped child ignores SIGTERM.
    killSignal: "SIGKILL",
  })

  return { result, stdout: result.stdout?.toString() ?? "" }
}

function getFixtureRuntimeArgs(): string[] {
  if (process.versions.bun) {
    return []
  }

  return [
    "--permission",
    `--allow-fs-read=${workspaceRoot}`,
    "--allow-child-process",
    "--allow-worker",
    "--allow-ffi",
    "--experimental-ffi",
  ]
}

// Every exit path leaves raw mode. A Session that can still write restores the alternate screen and bracketed paste
// first; a cleanup callback that terminates the process runs only after restoration. A status reported from a destroy
// listener reaches the terminal before restoration only when destroy() runs before process exit. The OSC 7577 record
// stays on every exit path; only destroy-first clears it, before destroy().
const exitCases: Array<[mode: ExitMode, code: number, cleanupExits: boolean, restores: boolean, reports?: true]> = [
  ["idle", 0, false, true],
  ["idle", 1, false, true],
  ["during-render", 0, false, true],
  ["destroy-first", 0, false, true, true],
  ["on-destroy-exit", 0, true, true],
  ["destroy-listener-exit", 0, true, true],
  ["root-destroyed-exit", 0, true, true],
  ["session-error-exit", 1, true, false],
  ["setup-throw-exit", 1, false, false],
  ["signal", 0, false, true, true],
  ["signal-hangup", 0, false, true, true],
  // Signal listeners return with raw mode, so a signal during resume() destroys the renderer.
  ["signal-during-resume", 0, false, true],
]

describe("destroy on process exit", () => {
  for (const [mode, code, cleanupExits, restores, reports = false] of exitCases) {
    // Windows has no POSIX signals: SIGTERM ends the child without running its handlers.
    const signalTest = mode.startsWith("signal") && process.platform === "win32" ? it.skip : it
    signalTest(`restores the terminal for ${mode} exit with code ${code}`, () => {
      const { result, stdout } = runFixture(code, mode)

      expect(result.status).toBe(code)
      expect(stdout).toContain("raw mode disabled")
      for (const sequence of restores ? ["\x1b[?1049l", "\x1b[?2004l"] : []) {
        expect(stdout).toContain(sequence)
        expect(stdout.indexOf(sequence)).toBeLessThan(stdout.indexOf("raw mode disabled"))
        if (cleanupExits) expect(stdout.indexOf(sequence)).toBeLessThan(stdout.indexOf("cleanup terminating"))
      }
      expect(stdout.includes("cleanup terminating")).toBe(cleanupExits)
      const status = stdout.indexOf("\x1b]7501;state=clear\x1b\\")
      expect(status >= 0 && status < stdout.indexOf("\x1b[?1049l")).toBe(reports)
      if (restores) expect(stdout).toMatch(/\x1b\]7577;pid=\d+:time=\d+:argv=Zml4dHVyZQ==:mac=[0-9a-f]{64}\x1b\\/)
      const clear = stdout.indexOf(":clear=1:")
      expect(clear >= 0 && clear < stdout.indexOf("\x1b[?1049l")).toBe(mode === "destroy-first")
    })
  }

  // An outside SIGTSTP restores the terminal before the process group stops and sets it up again after, also when the
  // system drops the stop; SIGCONT alone does nothing.
  const stopTest = process.platform === "win32" ? it.skip : it
  stopTest("restores the terminal around every outside stop", () => {
    const { result, stdout } = runFixture(0, "stop")
    const stop = ["\x1b[?1049l", "raw mode disabled", "group SIGTSTP", "\x1b[?1049h"]
    const steps = [0, "\x1b[?1049h", ...stop, ...stop, "\x1b[?1049l", "raw mode disabled"]
    expect([result.status, ...(stdout.match(/\x1b\[\?1049[hl]|raw mode disabled|group \w+/g) ?? [])]).toEqual(steps)
  })
})
