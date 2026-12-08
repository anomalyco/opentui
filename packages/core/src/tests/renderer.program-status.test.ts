import { afterEach, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { dirname, extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { inspect } from "node:util"
import type { NativeSession } from "../NativeSession.js"
import { createTestRenderer, type TestRenderer } from "../testing/test-renderer.js"
import { RecordingWriteStream } from "../testing/test-streams.js"
import type { ProgramStatus } from "../types.js"
import { NativeError } from "../zig.js"

let renderer: TestRenderer | null = null

afterEach(async () => {
  renderer?.destroy()
  await renderer?.closed.catch(() => {})
  renderer = null
})

async function setup(
  beforeSetup?: (renderer: TestRenderer) => void,
): Promise<{ renderer: TestRenderer; stdout: RecordingWriteStream }> {
  const stdout = new RecordingWriteStream(8, 3)
  ;({ renderer } = await createTestRenderer({
    stdout: stdout as unknown as NodeJS.WriteStream,
    bufferedOutput: "stdout",
    remote: true,
    forwardEnvKeys: [],
  }))
  beforeSetup?.(renderer)
  await renderer.setupTerminal()
  await renderer.nativeScene.driver.idle()
  return { renderer, stdout }
}

const token = "dummy-token-replace-me"

// Test streams are not process.stdout, so tests set the token that the constructor and setProgramResumeToken ignore.
function setToken(renderer: TestRenderer): void {
  ;(renderer as unknown as { programResumeToken: () => string }).programResumeToken = () => token
}

const testFilePath = fileURLToPath(import.meta.url)
const fixturePath = join(dirname(testFilePath), `program-resume-token.fixture${extname(testFilePath)}`)
const packageRoot = testFilePath.includes(`${sep}.node-test${sep}`)
  ? resolve(dirname(testFilePath), "..", "..", "..")
  : resolve(dirname(testFilePath), "..", "..")

function fixtureRuntimeArgs(): string[] {
  if (process.versions.bun) return []
  return [
    // The fixture writes its results to stderr.
    "--disable-warning=SecurityWarning",
    "--disable-warning=ExperimentalWarning",
    "--permission",
    `--allow-fs-read=${resolve(packageRoot, "..", "..")}`,
    "--allow-worker",
    "--allow-ffi",
    "--experimental-ffi",
  ]
}

/** The OSC 7577 reports in the output, each checked against its mac, pid, and time, without pid and time. */
function resumeReports(output: string, pid = process.pid): string[] {
  const reports = output.matchAll(/\x1b\]7577;(pid=(\d+):time=(\d+):(.*?)):mac=([0-9a-f]{64})\x1b\\/g)
  return [...reports].map(([, body, reportPid, time, fields, mac]) => {
    expect(mac).toBe(createHash("sha256").update(`${body}:${token}`).digest("hex"))
    expect(Number(reportPid)).toBe(pid)
    expect(Math.abs(Number(time) - Date.now() / 1000)).toBeLessThan(60)
    return fields!
  })
}

describe("renderer program resume", () => {
  test("reports when the terminal becomes active and after resume, until cleared", async () => {
    // Native code takes only a cwd that is absolute on its platform.
    const [cwd, cwdBase64] =
      process.platform === "win32" ? ["C:\\Users\\me", "QzpcVXNlcnNcbWU="] : ["/home/me", "L2hvbWUvbWU="]
    const { renderer, stdout } = await setup((renderer) => {
      setToken(renderer)
      // The terminal is not active yet: the report is kept and goes out at setup.
      expect(renderer.setProgramResume({ argv: ["nvim", "-S", "世界"], cwd })).toBe(false)
    })
    await renderer.suspend()
    await renderer.resume()
    expect(renderer.clearProgramResume()).toBe(true)
    await renderer.suspend()
    await renderer.resume()
    await renderer.nativeScene.driver.idle()
    const report = `argv=bnZpbQ==,LVM=,5LiW55WM:cwd=${cwdBase64}`
    expect(resumeReports(stdout.text())).toEqual([report, report, "clear=1"])
    expect(stdout.text()).not.toContain(token)
    expect(inspect(renderer)).not.toContain(token)
    // A destroy listener also runs on SIGHUP and SIGTERM, where the record must stay.
    renderer.destroy()
    expect(renderer.setProgramResume({ argv: ["nvim"] })).toBe(false)
    expect(renderer.clearProgramResume()).toBe(false)
  })

  test("clears the record before an invalid report throws", async () => {
    const { renderer, stdout } = await setup(setToken)
    expect(renderer.setProgramResume({ argv: ["nvim"] })).toBe(true)
    expect(() => renderer.setProgramResume({ argv: ["./run.sh"] })).toThrow(NativeError)
    expect(() => renderer.setProgramResume({ argv: "nvim" } as never)).toThrow(TypeError)
    // The kept report is forgotten too: resume sends nothing.
    await renderer.suspend()
    await renderer.resume()
    await renderer.nativeScene.driver.idle()
    expect(resumeReports(stdout.text())).toEqual(["argv=bnZpbQ==", "clear=1", "clear=1"])
  })

  test("takes the token only for process.stdout", async () => {
    const saved = process.env.OSC7577_TOKEN
    process.env.OSC7577_TOKEN = token
    const { renderer, stdout } = await setup().finally(() => {
      if (saved === undefined) delete process.env.OSC7577_TOKEN
      else process.env.OSC7577_TOKEN = saved
    })
    renderer.setProgramResumeToken(token)
    expect(renderer.setProgramResume({ argv: ["nvim"] })).toBe(false)
    expect(renderer.clearProgramResume()).toBe(false)
    await renderer.nativeScene.driver.idle()
    expect(stdout.text()).not.toContain("\x1b]7577;")
  })

  test("takes the token from setProgramResumeToken", () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "OSC7577_TOKEN"))
    const result = spawnSync(process.execPath, [...fixtureRuntimeArgs(), fixturePath, token], {
      cwd: packageRoot,
      env,
      timeout: 5000,
    })
    expect(result.status).toBe(0)
    // Without the variable, the renderer reports only after it gets the token.
    expect(result.stderr.toString()).toBe("false,true")
    expect(resumeReports(result.stdout.toString(), result.pid)).toEqual(["argv=Zml4dHVyZQ=="])
  })
})

describe("renderer program status", () => {
  test("writes OSC 7501 reports in call order", async () => {
    const { renderer, stdout } = await setup()
    stdout.clear()
    // Native tests pin each encoding rule. These rows pin how TypeScript packs, encodes, and reads fields.
    const reports: Array<[ProgramStatus, string]> = [
      [
        {
          state: "blocked",
          kind: "permission",
          progress: 10,
          id: "eu-west",
          app: "deploy",
          title: "世界",
          message: "Approve deploy to eu-west (production)?",
        },
        "state=blocked:id=eu-west:kind=permission:progress=10:app=deploy:title=5LiW55WM:msg=QXBwcm92ZSBkZXBsb3kgdG8gZXUtd2VzdCAocHJvZHVjdGlvbik/",
      ],
      [Object.assign(Object.create({ id: "build" }), { state: "working", app: undefined }), "state=working:id=build"],
      [{ state: "clear" }, "state=clear"],
    ]
    for (const [status] of reports) expect(renderer.setProgramStatus(status)).toBe(true)
    await renderer.nativeScene.driver.idle()
    expect(stdout.text()).toBe(reports.map(([, body]) => `\x1b]7501;${body}\x1b\\`).join(""))
    // Reports are accepted until the close starts in the microtask after destroy(), then refused.
    renderer.destroy()
    expect(renderer.setProgramStatus({ state: "done" })).toBe(true)
    await Promise.resolve()
    expect(renderer.setProgramStatus({ state: "done" })).toBe(false)
  })

  test("rejects invalid reports without output", async () => {
    const { renderer, stdout } = await setup(setToken)
    stdout.clear()
    const invalid: Array<[unknown, ErrorConstructor | typeof NativeError]> = [
      [{ state: "busy" }, TypeError],
      [{ state: ["idle"] }, TypeError],
      [{ state: "blocked", kind: "login" }, TypeError],
      [{ state: "idle", message: 1 }, TypeError],
      [{ state: "working", progress: "40" }, TypeError],
      [{ state: "clear", id: "" }, RangeError],
      [{ state: "working", progress: 1.5 }, RangeError],
      [{ state: "working", progress: -1 }, RangeError],
      // Native code owns the protocol rules; TypeScript only bounds the encoding work.
      [{ state: "working", progress: 101 }, NativeError],
      [{ state: "error", message: "x".repeat(1_000_000) }, NativeError],
    ]
    for (const [status, error] of invalid) {
      expect(() => renderer.setProgramStatus(status as ProgramStatus)).toThrow(error)
    }
    await renderer.nativeScene.driver.idle()
    expect(stdout.text()).toBe("")
    // A failed session refuses, also before the renderer reacts to the failure.
    stdout.emit("error", new Error("terminal gone"))
    expect(renderer.setProgramStatus({ state: "done" })).toBe(false)
    expect(renderer.setProgramResume({ argv: ["nvim"] })).toBe(false)
    expect(renderer.clearProgramResume()).toBe(false)
  })

  test("returns false when the report cannot be queued", async () => {
    ;({ renderer } = await createTestRenderer({ remote: true }))
    expect(renderer.setProgramStatus({ state: "working" })).toBe(false)
    expect(() => renderer!.setProgramStatus({ state: "idle", id: "a b" })).toThrow(NativeError)
    await renderer.setupTerminal()
    expect(renderer.setProgramStatus({ state: "working" })).toBe(true)
    await renderer.suspend()
    expect(renderer.setProgramStatus({ state: "idle" })).toBe(false)
    await renderer.resume()
    expect(renderer.setProgramStatus({ state: "idle" })).toBe(true)
    const session = (renderer as unknown as { nativeSession: NativeSession }).nativeSession
    // Nothing drains during this synchronous loop, so every size down to one byte is eventually refused.
    for (let size = 1 << 20; size >= 1; size >>= 1) while (session.write(new Uint8Array(size))) {}
    expect(renderer.setProgramStatus({ state: "done" })).toBe(false)
  })

  test("queries support at startup and detects the reply without key input", async () => {
    const { renderer, stdout } = await setup()
    expect(stdout.text()).toContain("\x1b]7501;?\x1b\\")
    expect(renderer.capabilities?.program_status).toBe(false)
    const keys: string[] = []
    renderer.keyInput.on("keypress", (key) => keys.push(key.sequence))
    let capabilities = 0
    renderer.on("capabilities", () => capabilities++)

    // libghostty-vt's exact reply (`osc.program_status.query_reply`, ghostty 9cd19b4).
    renderer.stdin.emit(
      "data",
      Buffer.from("\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\"),
    )

    expect(renderer.capabilities?.program_status).toBe(true)
    expect(capabilities).toBe(1)
    expect(keys).toEqual([])
  })
})
