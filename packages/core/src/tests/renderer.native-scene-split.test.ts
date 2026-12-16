import { afterEach, expect, spyOn, test } from "bun:test"
import { OptimizedBuffer } from "../buffer.js"
import { NativeSession } from "../NativeSession.js"
import { CliRenderEvents } from "../renderer.js"
import { Renderable, RenderableEvents } from "../Renderable.js"
import { BoxRenderable } from "../renderables/Box.js"
import { RGBA } from "../lib/RGBA.js"
import { CodeRenderable } from "../renderables/Code.js"
import { EmbeddedTerminalRenderable } from "../renderables/EmbeddedTerminal.js"
import { TextRenderable } from "../renderables/Text.js"
import { SyntaxStyle } from "../syntax-style.js"
import {
  createTestRenderer,
  ManualClock,
  MockTreeSitterClient,
  type TestRenderer,
  type TestRendererOptions,
} from "../testing.js"
import { settle } from "../testing/harness.js"
import { createTestStdout, RecordingWriteStream } from "../testing/test-streams.js"

const renderers: TestRenderer[] = []
afterEach(async () => {
  for (const renderer of renderers.splice(0)) {
    renderer.destroy()
    await renderer.closed
  }
})

async function setup(options: TestRendererOptions = {}) {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    externalOutputMode: "capture-stdout",
    width: 24,
    height: 10,
    footerHeight: 3,
    consoleMode: "disabled",
    ...options,
  })
  renderers.push(result.renderer)
  return result
}

/** A set-up split-footer terminal whose native output reaches `stdout`, so tests can read the scrollback bytes. */
async function setupTerminal({
  columns = 40,
  maxBytes,
  ...options
}: { columns?: number; maxBytes?: bigint } & TestRendererOptions = {}) {
  const stdout = new RecordingWriteStream(columns, options.height ?? 10) as RecordingWriteStream & NodeJS.WriteStream
  const nativeSession =
    maxBytes === undefined
      ? undefined
      : new NativeSession(stdout, { output: { chunkSize: 4096, spanCapacity: 128, maxBytes, controlCapacity: 4096 } })
  const clock = new ManualClock()
  const result = await setup({
    width: columns,
    stdout,
    nativeSession,
    bufferedOutput: "stdout",
    remote: true,
    clock,
    ...options,
  })
  const driver = result.renderer.nativeScene.driver
  await result.renderer.setupTerminal()
  await driver.idle()
  result.renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await driver.idle()
  stdout.clear()
  const frame = async () => {
    await result.renderOnce()
    await driver.idle()
  }
  /** Renders frames until `text` reaches the terminal; the queue drains a bounded number of commits per frame. */
  const drainUntil = async (text: string) => {
    for (let attempt = 0; attempt < 100 && !stdout.text().includes(text); attempt++) await frame()
    expect(stdout.text()).toContain(text)
  }
  /** The terminal text that matches `pattern`, in output order. */
  const printed = (pattern: RegExp) => Array.from(stdout.text().match(pattern) ?? [])
  return { ...result, stdout, clock, frame, drainUntil, printed }
}

const decoder = new TextDecoder()
const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`)

type Terminal = Awaited<ReturnType<typeof setupTerminal>>
// A mode round trip is an identity on the visible main screen, not on the terminal byte stream.
// All two-write histories over a continuing row and a new row; no resize or passthrough writes.
const historyWrites = ["a", "\n日"]
test.each(historyWrites.flatMap((first) => historyWrites.map((second) => [first, second] as const)))(
  "an alternate-screen round trip preserves split history after %j, %j",
  async (first, second) => {
    const terminal = await setupTerminal({ columns: 12, height: 8, footerHeight: 2 })
    terminal.renderer.root.add(new TextRenderable(terminal.renderer, { content: "footer" }))
    const view = await createTestRenderer({ width: 12, height: 8 })
    renderers.push(view.renderer)
    const vt = new EmbeddedTerminalRenderable(view.renderer, { cols: 12, rows: 8 })
    view.renderer.root.add(vt)
    const screen = async () => {
      vt.write(terminal.stdout.bytes())
      terminal.stdout.clear()
      await view.renderOnce()
      return vt.screen().text
    }
    for (const write of [first, second]) {
      terminal.stdout.write(write)
      await terminal.frame()
    }
    const before = await screen()
    expect(before).toContain(second.trim())
    expect(before).toContain("footer")
    terminal.renderer.externalOutputMode = "passthrough"
    terminal.renderer.screenMode = "alternate-screen"
    await terminal.frame()
    terminal.renderer.screenMode = "split-footer"
    terminal.renderer.externalOutputMode = "capture-stdout"
    await terminal.frame()
    expect(await screen()).toBe(before)
  },
)

const writeRow = ({ renderer }: Terminal, row: string) =>
  renderer.writeToScrollback(({ renderContext }) => ({
    root: new TextRenderable(renderContext, { content: row, width: row.length, height: 1 }),
  }))

test.each([
  ["one stdout write", (terminal: Terminal, rows: string[]) => terminal.stdout.write(rows.join("\n") + "\n")],
  ["stdout writes", (terminal: Terminal, rows: string[]) => rows.forEach((row) => terminal.stdout.write(row + "\n"))],
  ["writeToScrollback calls", (terminal: Terminal, rows: string[]) => rows.forEach((row) => writeRow(terminal, row))],
] as const)("%s of 300 rows reach scrollback once and in order", async (name, write) => {
  const terminal = await setupTerminal()
  // A frame takes as many captured rows as one native split render does (64), but 8 writer commits.
  const perFrame = name === "writeToScrollback calls" ? 8 : 64
  const rows = lines(300)
  write(terminal, rows)
  expect(terminal.externalOutput.take().map(({ text }) => text)).toEqual(rows)
  await terminal.frame()
  expect(terminal.printed(/line \d+/g)).toEqual(rows.slice(0, perFrame))
  for (let frame = 1; frame < Math.ceil(300 / perFrame); frame++) await terminal.frame()
  expect(terminal.printed(/line \d+/g)).toEqual(rows)
})

// About 460 KiB of 78-cell rows: more than the default Session output capacity (8 MiB / 24 bytes = 349,525 cells).
const jsonRows = Array.from({ length: 6_000 }, (_, row) => `{"row":${row},"data":"`.padEnd(76, "x") + '"},')

test.each([
  ["one 460 KiB write", (terminal: Terminal) => terminal.stdout.write(jsonRows.join("\n") + "\n")],
  [
    "64 KiB writes with a frame after each",
    async (terminal: Terminal) => {
      for (let row = 0; row < jsonRows.length; row += 800) {
        terminal.stdout.write(jsonRows.slice(row, row + 800).join("\n") + "\n")
        await terminal.frame()
      }
    },
  ],
] as const)("captured stdout of %s is queued whole and reaches the terminal in order", async (_name, write) => {
  const terminal = await setupTerminal({ columns: 80 })
  await write(terminal)
  expect(terminal.externalOutput.take()).toHaveLength(jsonRows.length)
  terminal.renderer.destroy()
  await terminal.renderer.closed
  expect(terminal.printed(/"row":\d+/g)).toEqual(jsonRows.map((_, row) => `"row":${row}`))
})

const wide = (prefix: string, count: number) => lines(count).map((row) => `${prefix} ${row}`.padEnd(40, "."))
const writeBlock = ({ renderer }: Terminal, rows: string[]) =>
  renderer.writeToScrollback(({ renderContext }) => ({
    root: new TextRenderable(renderContext, { content: rows.join("\n"), width: 40, height: rows.length }),
  }))

test.each(["frames", "destroy"] as const)(
  "commits that exceed the Session output capacity together drain in separate batches through %s",
  async (drain) => {
    // 1,024 cells per native split render: 24 bytes per snapshot cell.
    const terminal = await setupTerminal({ maxBytes: 24_576n })
    writeBlock(terminal, wide("a", 15))
    writeBlock(terminal, wide("b", 15))
    terminal.stdout.write(wide("c", 40).join("\n") + "\n")
    const rows = [...wide("a", 15), ...wide("b", 15), ...wide("c", 40)].map((row) => row.replace(/\.+$/, ""))
    if (drain === "frames") {
      await terminal.frame()
      expect(terminal.printed(/[abc] line \d+/g)).toEqual(rows.slice(0, 15))
      await terminal.drainUntil("c line 39")
    } else {
      terminal.renderer.destroy()
      await terminal.renderer.closed
    }
    expect(terminal.printed(/[abc] line \d+/g)).toEqual(rows)
  },
)

test("a snapshot larger than the Session output capacity throws at the call and queues nothing", async () => {
  const terminal = await setupTerminal({ maxBytes: 24_576n })
  expect(() => writeBlock(terminal, wide("a", 30))).toThrow("Scrollback snapshot exceeds the Session output capacity")
  expect(terminal.externalOutput.take()).toEqual([])
  writeBlock(terminal, wide("b", 1))
  await terminal.drainUntil("b line 0")
})

// Each drain ends with `last` on the terminal. A transition that changes the split footer waits for queued rows.
const drains = {
  frames: (terminal: Terminal, last: string) => terminal.drainUntil(last),
  passthrough: async (terminal: Terminal, last: string) => {
    terminal.renderer.externalOutputMode = "passthrough"
    // The switch waits for the queue, so this write is still captured behind it.
    terminal.stdout.write("still captured\n")
    await terminal.drainUntil("still captured")
    expect(terminal.renderer.externalOutputMode).toBe("passthrough")
    expect(terminal.stdout.text().indexOf("still captured")).toBeGreaterThan(terminal.stdout.text().indexOf(last))
  },
  resize: async (terminal: Terminal, last: string) => {
    let printedAtResize = ""
    terminal.renderer.once("resize", () => (printedAtResize = terminal.stdout.text()))
    terminal.renderer.resize(60, 12)
    await terminal.drainUntil(last)
    expect(printedAtResize).toContain(last)
    expect([terminal.renderer.width, terminal.renderer.height]).toEqual([60, 3])
  },
  suspend: async (terminal: Terminal, last: string) => {
    await terminal.renderer.suspend()
    expect(terminal.stdout.text().lastIndexOf("\x1b[?25h")).toBeGreaterThan(terminal.stdout.text().indexOf(last))
  },
  destroy: async (terminal: Terminal, last: string) => {
    terminal.renderer.destroy()
    await terminal.renderer.closed
    for (const restore of ["\x1b[?25h", "\x1b[J"]) {
      expect(terminal.stdout.text().lastIndexOf(restore)).toBeGreaterThan(terminal.stdout.text().indexOf(last))
    }
  },
  "alternate-screen": async (terminal: Terminal, last: string) => {
    terminal.renderer.externalOutputMode = "passthrough"
    terminal.renderer.screenMode = "alternate-screen"
    await terminal.drainUntil("\x1b[?1049h")
    expect(terminal.stdout.text().indexOf("\x1b[?1049h")).toBeGreaterThan(terminal.stdout.text().indexOf(last))
  },
}

// More rows than one frame or one flush batch carries (64).
test.each(
  (["stdout", "writer"] as const).flatMap((source) =>
    Object.keys(drains).map((drain) => [source, drain as keyof typeof drains] as const),
  ),
)("queued %s rows reach the terminal once and in order before %s", async (source, drain) => {
  const terminal = await setupTerminal()
  const rows = lines(70)
  if (source === "stdout") terminal.stdout.write(rows.join("\n") + "\n")
  else for (const row of rows) writeRow(terminal, row)
  await drains[drain](terminal, "line 69")
  expect(terminal.printed(/line \d+/g)).toEqual(rows)
})

// Captured stdout holds at most 64 MiB of queued rows (9,776 79-cell rows); past that its oldest unwritten rows
// collapse into "[N lines dropped]" rows. Terminals: stalled renders frames only while a writer waits for drain;
// draining renders 64 commits per 512 rows; suspending starts to flush a nearly full queue at row 9,600; replaying asks
// for a replay reset at row 9,000; interleaved puts a writer row before every
// 399-cell row (3,020 of them reach the bound); burst writes 8 rows, holds them in
// a frame, and writes the rest in one call.
const capturedMaxBytes = 64 * 1024 * 1024
test.each([
  ["ignores", "stalled", 11_000, 79],
  ["ignores", "draining", 12_000, 79],
  ["ignores", "suspending", 10_000, 79],
  ["ignores", "replaying", 15_000, 79],
  ["ignores", "interleaved", 4_000, 399],
  ["ignores", "burst", 20_000, 78],
  ["respects", "draining", 6_000, 79],
] as const)(
  "a writer that %s backpressure on a %s terminal keeps %i %i-cell rows bounded",
  async (mode, pace, rows, cells) => {
    const terminal = await setupTerminal({ columns: Math.max(80, cells + 1) })
    type Queue = { size: number; capturedBytes: number }
    const queue = (terminal.renderer as unknown as { externalOutputQueue: Queue }).externalOutputQueue
    const create = OptimizedBuffer.create
    let created = 0
    const spy = spyOn(OptimizedBuffer, "create").mockImplementation((...args) => (created++, create(...args)))
    let refused = 0
    // A refused writer stays refused until a drain, and a drain finds the queue below the high-water mark.
    let unanswered = 0
    const drains: boolean[] = []
    terminal.stdout.on("drain", () => {
      // After destroy, only once every queued row is written.
      const flushed =
        (!terminal.renderer.isDestroyed || queue.size === 0) && !terminal.renderer.getSchedulerState().isRendering
      drains.push(unanswered > 0 && queue.capturedBytes < capturedMaxBytes / 2 && flushed)
      unanswered = 0
    })
    let maxRows = 0
    let maxBytes = 0
    let wrongResults = 0
    let suspended: Promise<void> | undefined
    let held: Promise<void> | undefined
    const text = (row: number) => `row ${row} `.padEnd(cells, ".") + "\n"
    let row = 0
    const apps: string[] = []
    // The first frame after a refusal writes 10 more rows in its listener, more than the frame takes.
    let refill = 0
    terminal.renderer.on(CliRenderEvents.FRAME, () => {
      for (; refill > 0 && row < rows - 1; refill--) terminal.stdout.write(text(++row))
    })
    for (; row < rows; row++) {
      if ((row % 1000 === 500 || pace === "interleaved") && pace !== "burst")
        writeRow(terminal, apps[apps.push(`app ${row}`) - 1]!)
      const burst = pace === "burst" && row === 8
      if (burst) {
        terminal.stdout.hold()
        held = terminal.frame()
        await settle()
        // A listener that writes again sees a consistent queue.
        terminal.renderer.once(CliRenderEvents.EXTERNAL_OUTPUT, () => writeRow(terminal, "nested"))
      }
      if (pace === "suspending" && row === 9_600) {
        suspended = terminal.renderer.suspend()
        await settle()
      }
      if (pace === "replaying" && row === 9_000) terminal.renderer.resetSplitFooterForReplay()
      const size = queue.size
      const written = terminal.stdout.write(
        burst ? Array.from({ length: rows - 8 }, (_, at) => text(at + 8)).join("") : text(row),
      )
      maxRows = Math.max(maxRows, queue.size)
      maxBytes = Math.max(maxBytes, queue.capturedBytes)
      // A write that collapses rows is refused even when it leaves the queue below half.
      const collapsed = queue.size < size + (burst ? rows - 8 : 1)
      if (written !== (queue.capturedBytes < capturedMaxBytes / 2 && unanswered === 0 && !collapsed)) wrongResults++
      refused += written ? 0 : 1
      unanswered += written ? 0 : 1
      if (burst) break
      refill = !written && mode === "respects" ? 10 : 0
      if (!written && mode === "respects")
        for (let frames = 0, wanted = drains.length + 1; drains.length < wanted && frames < 100; frames++)
          await terminal.frame()
      else if (row % 512 === 0 && pace === "draining") await terminal.frame()
      else if (row % 64 === 0 && pace === "stalled") await settle()
    }
    spy.mockRestore()
    terminal.stdout.release()
    await held
    await suspended
    if (suspended) terminal.renderer.resume()
    // A stalled terminal takes no rows, so nothing wakes a refused writer.
    await settle()
    if (pace === "stalled" || pace === "interleaved") expect(drains).toEqual([])
    terminal.renderer.destroy()
    await terminal.renderer.closed
    // A queued 80-column row costs at least 6 KiB (7,018 bytes measured), so the bound holds fewer than 10,923 rows.
    // Writer rows do not count; the interleaved row queues one before every row.
    expect(maxRows).toBeLessThan(capturedMaxBytes / 6144 + (pace === "interleaved" ? rows : 0))
    expect([maxBytes <= capturedMaxBytes, queue.capturedBytes]).toEqual([true, 0])
    expect(wrongResults).toBe(0)
    expect(refused).toBeGreaterThan(0)
    expect(drains.every(Boolean)).toBe(true)
    expect([unanswered, drains.length]).toEqual([0, mode === "respects" ? refused : drains.length])
    // Whole terminal rows: each "N lines dropped" row stands alone where its rows were; writer rows are never dropped.
    const output = terminal.stdout.text()
    const matches = Array.from(output.matchAll(/\x1b\[49m(row \d+ \.*|app \d+|\[\d+ lines dropped\])\x1b\[0m\r\n/g))
    const lines = matches.map(([, line]) => line!)
    // A replay reset clears once, between the rows written before it and the rows after it.
    const clear = pace === "replaying" ? output.indexOf("\x1b[2J") : Infinity
    expect(output.indexOf("\x1b[2J", clear + 1)).toBe(-1)
    let next = 0
    let crossed = false
    const kept: number[] = []
    for (const { 1: line, index } of matches) {
      if (line!.startsWith("app")) continue
      if (index > clear && !crossed) expect(next).toBe(9_000)
      crossed ||= index > clear
      const count = Number(line!.match(/\d+/)![0])
      if (!line!.startsWith("[")) kept.push(count)
      if (!line!.startsWith("[")) expect(count).toBe(next)
      next += line!.startsWith("[") ? count : 1
    }
    expect(next).toBe(rows)
    // A later collapse adds an earlier marker's rows to its own, so no two markers stand together.
    const adjacent = lines.some((line, index) => line.startsWith("[") && lines[index + 1]?.startsWith("["))
    expect(adjacent).toBe(pace === "replaying" && adjacent)
    expect(kept.length < rows).toBe(mode === "ignores")
    // The newest rows always survive: as many as half the bound holds by the estimate, less a margin for markers.
    const newest = Math.floor(capturedMaxBytes / 2 / (3_072 + 48 * cells)) - 100
    expect(kept.slice(-newest)).toEqual(Array.from({ length: newest }, (_, index) => rows - newest + index))
    if (pace === "stalled") expect(lines[0]![0]).toBe("[")
    // Drops on both sides of writer rows share one marker.
    if (pace === "interleaved") expect(lines.filter((line) => line[0] === "[")).toHaveLength(1)
    if (pace === "burst") {
      // Only the rows that stay are painted and reported, in queue order.
      expect(created).toBeLessThan(capturedMaxBytes / 2 / 6144 + 12)
      const reported = terminal.externalOutput
        .take()
        .map(({ text }) => text)
        .filter((line) => line !== "nested")
      expect(reported.map((line) => line.replace(/ \.+$/, ""))).toEqual(lines.map((line) => line.replace(/ \.+$/, "")))
    } else {
      expect(terminal.printed(/app \d+/g)).toEqual(apps)
    }
  },
  // Each row writes thousands of rows; a loaded or slow runner needs more than the 5 s default.
  30_000,
)

test("cancelling the last animation frame keeps the render that captured stdout requested", async () => {
  const { renderer, stdout, clock } = await setupTerminal()
  let callbacks = 0
  const handle = renderer.requestAnimationFrame(() => callbacks++)
  stdout.write("captured\n")
  renderer.cancelAnimationFrame(handle)
  clock.advance(100)
  await settle()
  await renderer.idle()
  expect(stdout.text()).toContain("captured")
  expect(callbacks).toBe(0)
  expect(renderer.isRunning).toBe(false)
})

test.each(["frames", "suspend", "destroy"] as const)(
  "a replay reset behind queued rows clears at its boundary when %s drains the queue",
  async (drain) => {
    const terminal = await setupTerminal()
    terminal.stdout.write(lines(10).join("\n") + "\npartial")
    terminal.renderer.resetSplitFooterForReplay({ clearSavedLines: true })
    terminal.renderer.resetSplitFooterForReplay({ clearSavedLines: false })
    let tailColumn = -1
    terminal.renderer.writeToScrollback(({ renderContext, tailColumn: tail }) => {
      tailColumn = tail
      return { root: new TextRenderable(renderContext, { content: "after", width: 5, height: 1 }) }
    })
    // Rows queued after the request start a fresh scrollback, not the partial row before it.
    expect(tailColumn).toBe(0)
    await drains[drain](terminal, "after")
    const replay = "\x1b[r\x1b[0m\x1b[H\x1b[2J\x1b[3J\x1b[H"
    expect(terminal.stdout.text()).toContain("\x1b[?2026h\x1b[?25l" + replay)
    expect(terminal.printed(/line \d+|partial|after|\x1b\[r\x1b\[0m\x1b\[H\x1b\[2J\x1b\[3J\x1b\[H/g)).toEqual([
      ...lines(10),
      "partial",
      replay,
      "after",
    ])
    // Scrollback published before the clear no longer counts: the footer follows the one row after it.
    if (drain !== "destroy") expect((terminal.renderer as unknown as { renderOffset: number }).renderOffset).toBe(2)
  },
)

test("split-footer replay and resize clears stay inside one sync update and batch up to 64 on the replay frame", async () => {
  const outsideSync = (text: string) => text.replace(/\x1b\[\?2026h[\s\S]*?\x1b\[\?2026l/g, "")
  const rowCount = (s: string) => s.replace(/\x1b\[[0-9;?]*[@-~]/g, "").match(/\br\d+\b/g)?.length ?? 0
  for (const sync of ["always", "never"] as const) {
    for (const count of [0, 40, 80] as const) {
      const terminal = await setupTerminal({ columns: 40, height: 12, footerHeight: 3, synchronizedOutput: sync })
      terminal.renderer.root.add(new TextRenderable(terminal.renderer, { content: "FOOT" }))
      await terminal.frame()
      terminal.stdout.clear()
      terminal.renderer.resetSplitFooterForReplay({ clearSavedLines: true })
      terminal.renderer.resetSplitFooterForReplay({ clearSavedLines: false })
      expect(terminal.stdout.text()).toBe("")
      for (let i = 0; i < count; i++) writeRow(terminal, `r${i}`)
      // One skipped frame must retain both the staged clear and the 64-writer replay batch.
      const driver = terminal.renderer.nativeScene.driver
      const orig = driver.renderSplit.bind(driver)
      let skipOnce = true
      const spy = spyOn(driver, "renderSplit").mockImplementation((...args) => {
        if (skipOnce) {
          skipOnce = false
          terminal.renderer.nativeScene.cancelFrame()
          return { status: 2 }
        }
        return orig(...args)
      })
      await terminal.frame()
      expect(terminal.stdout.text()).toBe("")
      await terminal.frame()
      spy.mockRestore()
      const first = terminal.stdout.text()
      const replay = "\x1b[r\x1b[0m\x1b[H\x1b[2J\x1b[3J\x1b[H"
      expect(first).toContain(replay)
      expect(first.indexOf(replay, first.indexOf(replay) + 1)).toBe(-1)
      if (sync === "always") {
        expect(outsideSync(first)).toBe("")
        expect(first.startsWith("\x1b[?2026h\x1b[?25l" + replay)).toBe(true)
      } else {
        expect(first).not.toContain("\x1b[?2026")
      }
      expect(rowCount(first)).toBe(Math.min(count, 64))
      if (count > 64) {
        terminal.stdout.clear()
        await terminal.frame()
        expect(rowCount(terminal.stdout.text())).toBe(8)
        await terminal.drainUntil(`r${count - 1}`)
        expect(rowCount(terminal.stdout.text())).toBe(count - 64)
      }
    }
  }
  // Narrowing resize + footerHeight change in RESIZE listener coalesce into one sync frame; passthrough/alt defer; empty replay drains on suspend/destroy.
  const t = await setupTerminal({ columns: 40, height: 12, footerHeight: 3 })
  t.renderer.root.add(new TextRenderable(t.renderer, { content: "FOOT" }))
  await t.frame()
  t.stdout.clear()
  t.renderer.once("resize", () => (t.renderer.footerHeight = 5))
  t.renderer.resize(24, 12)
  await t.renderer.nativeScene.driver.idle()
  expect(t.stdout.text()).toBe("")
  await t.frame()
  const resized = t.stdout.text()
  expect(outsideSync(resized)).toBe("")
  expect(resized).toMatch(/^\x1b\[\?2026h\x1b\[\?25l\x1b\[\d+;1H\x1b\[J/)
  t.stdout.clear()
  t.renderer.resetSplitFooterForReplay()
  t.renderer.externalOutputMode = "passthrough"
  t.renderer.screenMode = "alternate-screen"
  expect(t.stdout.text()).toBe("")
  await t.drainUntil("\x1b[?1049h")
  const modeOut = t.stdout.text()
  expect(modeOut.indexOf("\x1b[?2026h\x1b[?25l\x1b[r")).toBe(0)
  expect(modeOut.indexOf("\x1b[?1049h")).toBeGreaterThan(modeOut.indexOf("\x1b[?2026l"))
  // Clear-only drain preserves pending footerHeight transition across suspend -> resume; destroy also drains clear.
  for (const kind of ["replay", "narrow", "destroy"] as const) {
    const u = await setupTerminal({ columns: 40, height: 12, footerHeight: 3 })
    await u.frame()
    u.stdout.clear()
    if (kind === "narrow") u.renderer.resize(30, 12)
    else u.renderer.resetSplitFooterForReplay()
    if (kind === "destroy") {
      u.renderer.destroy()
      await u.renderer.closed
    } else {
      u.renderer.footerHeight = 4
      await u.renderer.suspend()
      // A suspended snapshot drain does not apply native transitions; a second suspend must still resume cleanly.
      writeRow(u, "while-suspended")
      await u.renderer.suspend()
      await u.renderer.resume()
      await u.frame()
    }
    const text = u.stdout.text()
    expect(text).toContain(
      kind === "narrow" ? "\x1b[J" : "\x1b[?2026h\x1b[?25l\x1b[r\x1b[0m\x1b[H\x1b[2J\x1b[H\x1b[?2026l",
    )
    expect(text.lastIndexOf("\x1b[?25h")).toBeGreaterThan(text.indexOf(kind === "narrow" ? "\x1b[J" : "\x1b[2J"))
  }
  // Failed 0-commit flush during suspend keeps staged clear for retry; idle driver.write resets replay batch to 8.
  const v = await setupTerminal({ columns: 40, height: 12, footerHeight: 3 })
  v.renderer.resetSplitFooterForReplay()
  const vorig = v.renderer.nativeScene.driver.renderSplit.bind(v.renderer.nativeScene.driver)
  let failOnce = true
  const vspy = spyOn(v.renderer.nativeScene.driver, "renderSplit").mockImplementation((...a) =>
    failOnce ? ((failOnce = false), { status: 3 }) : vorig(...a),
  )
  await expect(v.renderer.suspend()).rejects.toThrow("Native split output frame failed")
  vspy.mockRestore()
  expect(v.stdout.text()).toBe("")
  await v.renderer.suspend()
  expect(v.stdout.text()).toContain("\x1b[?2026h\x1b[?25l\x1b[r\x1b[0m\x1b[H\x1b[2J\x1b[H\x1b[?2026l")
  await v.renderer.resume()
  v.stdout.clear()
  v.renderer.resetSplitFooterForReplay()
  expect(v.renderer.nativeScene.driver.write(new TextEncoder().encode("raw!"))).toBe(true)
  await v.renderer.nativeScene.driver.idle()
  expect(v.stdout.text()).toContain("\x1b[2J\x1b[Hraw!")
  v.stdout.clear()
  for (let i = 0; i < 40; i++) writeRow(v, `r${i}`)
  await v.frame()
  expect(rowCount(v.stdout.text())).toBe(8)
  await v.drainUntil("r39")
  v.renderer.resetSplitFooterForReplay()
  expect(v.renderer.nativeScene.driver.write(new TextEncoder().encode("raw2"))).toBe(true)
  await v.renderer.nativeScene.driver.idle()
  v.stdout.clear()
  for (let i = 0; i < 40; i++) writeRow(v, `r${i}`)
  await v.renderer.suspend()
  const syncChunks = v.stdout.text().match(/\x1b\[\?2026h[\s\S]*?\x1b\[\?2026l/g) ?? []
  expect(syncChunks.map(rowCount)).toEqual([8, 8, 8, 8, 8])
})

// A wide grapheme that does not fit the row starts the next one; native must count the rows the terminal uses.
// A row that fills the width keeps its last cell (#1580). The footer starts below the empty row after the newline.
// Old text on the start row (`~`) gives way to the right of a row, and only there. `{ red }` is a 9-cell writer row on a
// red background that continues the last row, and "\n" ends its line; runs on a red background show in brackets.
// A row with [terminal rows, footer height] lists its scrollback and screen down to the footer: a pane of one row or
// none has no valid scroll region (DECSTBM needs two rows), so output must not reach the footer. With no row, a row that
// never ends (`abcde`) has nowhere to stay and is lost (accepted). `{ footer }` sets the footer height.
const smallPane = ["a\nb\n", { red: "w1\nw2\n" }, "abcde", { red: "XXXXXX\n" }, "abcdefghi", "x\n"] as const
const smallPaneRows = ["a", "b", "[w1]", "[w2]", "abcde[XXXX]", "[XX]", "abcdefghi", "x", "", "FFFFFFFFF"] as const
const noRowRows = ["a", "b", "[w1]", "[w2]", "[XXXXXX]", "abcdefghi", "x", "FFFFFFFFF"] as const
test.each([
  ["a captured ASCII line", ["abcdefghijklmnopqrs\n"], ["abcdefghi", "jklmnopqr", "s"]],
  ["a captured line of wide characters", ["一二三四五六七八九\n"], ["一二三四", "五六七八", "九"]],
  ["a captured wide character at the last column", ["abcdefgh一\n"], ["abcdefgh", "一"]],
  ["a captured full-width ASCII line", ["012345678\n"], ["012345678"]],
  ["a captured full-width line of wide characters", ["a一二三四\n"], ["a一二三四"]],
  ["a captured short line", ["abc\n"], ["abc"]],
  ["a captured line continued after wide characters", ["你好", "a世界", "x\n"], ["你好a世界", "x"]],
  ["a continued wide character at the last column", ["abcdefgh", "一x", "y\n"], ["abcdefgh", "一xy"]],
  ["a wide character at the edge of a continued row", ["abcde", "fghijklm一\n"], ["abcdefghi", "jklm一"]],
  ["a tab in a continued row", ["abc", "\tX\n"], ["abc     X"]],
  ["a tab that reaches the right margin of a continued row", ["abcdefgh", "\tX\n"], ["abcdefghX"]],
  ["a continued wide character that wraps early", ["abc", "defgh一", "x\n"], ["abcdefgh", "一x"]],
  [
    "the same early wrap at the pinned bottom",
    ["\n".repeat(8), "abc", "defgh一", "x\n"],
    ["", "", "", "", "abcdefgh", "一x"],
  ],
  [
    "rows continued at the pinned bottom",
    ["\n".repeat(8), "abcde", { red: "XXXXXX\n" }, "abcd", { red: "YY" }, "efg", "z\n", "ab", { red: "一二三四\n" }],
    ["abcde[XXXX]", "[XX]", "abcd[YY]efg", "z", "ab[一二三]", "[四]"],
  ],
  ["output in a two-row pane", smallPane, smallPaneRows, [4, 2]],
  ["output in a one-row pane", smallPane, smallPaneRows, [4, 3]],
  ["output in a one-row pane under the default footer", smallPane, smallPaneRows, [13, 12]],
  ["output with no row above the footer", smallPane, noRowRows, [4, 4]],
  ["output in a one-row pane of a two-row terminal", smallPane, smallPaneRows, [2, 1]],
  ["output in a one-row terminal", smallPane, noRowRows, [1, 1]],
  ["output after the footer shrinks", ["abcde", { footer: 2 }, "fghijk", "!\n"], ["fghijk!", "", "FFFFFFFFF"], [4, 4]],
] as const)("%s shows its terminal rows above the split footer", async (_name, writes, rows, ...[size]) => {
  const [height, footerHeight] = (size as readonly [number, number] | undefined) ?? [10, 3]
  const terminal = await setupTerminal({ columns: 9, height, footerHeight })
  terminal.renderer.root.add(new TextRenderable(terminal.renderer, { content: "FFFFFFFFF" }))
  for (const write of writes) {
    if (typeof write === "string") terminal.stdout.write(write)
    else if ("footer" in write) terminal.renderer.footerHeight = write.footer
    else
      terminal.renderer.writeToScrollback(({ renderContext }) => ({
        root: new TextRenderable(renderContext, {
          content: write.red.trimEnd(),
          width: 9,
          height: write.red.trimEnd().split("\n").length,
          bg: "#ff0000",
        }),
        startOnNewLine: false,
        trailingNewline: write.red.endsWith("\n"),
      }))
    await terminal.frame()
  }
  const view = await createTestRenderer({ width: 9, height: height + 8 })
  renderers.push(view.renderer)
  const vt = new EmbeddedTerminalRenderable(view.renderer, { cols: 9, rows: height })
  view.renderer.root.add(vt)
  vt.write("~".repeat(9) + "\r" + terminal.stdout.text())
  // With the cursor on the bottom row, a taller VT pulls the scrollback down above the screen.
  if (size) (vt.write(`\x1b[${height};1H`), (vt.height = height + 8))
  await view.renderOnce()
  const screen = view
    .captureSpans()
    .lines.map(({ spans }) => spans.map((s) => (s.bg.r ? `[${s.text}]` : s.text)).join(""))
  expect(screen.join("\n").replace(/ +$/gm, "").trimEnd()).toBe((size ? rows : [...rows, "", "FFFFFFFFF"]).join("\n"))
})

// A size the terminal took while suspended applies before native resume, which reserves main-screen rows for the
// renderer's height: the shell's rows stay above the frame, and a row captured meanwhile goes out under a footer that
// already has the new width.
test.each(["main-screen", "split-footer"] as const)("%s resume takes a size set while suspended", async (mode) => {
  const externalOutputMode = mode === "split-footer" ? "capture-stdout" : "passthrough"
  const terminal = await setupTerminal({ height: 6, footerHeight: 2, screenMode: mode, externalOutputMode })
  terminal.renderer.root.add(new TextRenderable(terminal.renderer, { content: "F".repeat(12) }))
  await terminal.frame()
  await terminal.renderer.suspend()
  terminal.stdout.write("queued\n")
  terminal.renderer.requestResize(8, 9)
  terminal.stdout.clear()
  await terminal.renderer.resume()
  await terminal.frame()
  const view = await createTestRenderer({ width: 8, height: 18 })
  renderers.push(view.renderer)
  const vt = new EmbeddedTerminalRenderable(view.renderer, { cols: 8, rows: 9 })
  view.renderer.root.add(vt)
  const shell = lines(8).map((line) => line.replace("line ", "sh"))
  // With the cursor on the bottom row, the taller VT pulls the scrollback down above the screen.
  vt.write(shell.join("\r\n") + "\r\n$" + terminal.stdout.text() + "\x1b[9;1H")
  vt.height = 18
  await view.renderOnce()
  const screen = view.captureCharFrame()
  // The split footer owns the rows above it; the main screen must keep the shell's.
  const lost = mode === "main-screen" ? shell.filter((line) => !screen.includes(line)) : []
  expect({ lost, wide: terminal.stdout.text().includes("F".repeat(9)) }).toEqual({ lost: [], wide: false })
  expect(terminal.printed(/queued/g)).toHaveLength(mode === "split-footer" ? 1 : 0)
})

// Each commit is "text:rowColumns", plus "\n" when it ends its line. No variable of the test's environment reaches the
// renderer: the last column alone selects the width method.
const wcwidth = { environment: { OPENTUI_FORCE_WCWIDTH: "1" } }
const ghostty = { environment: { TERM_PROGRAM: "ghostty", TERM_PROGRAM_VERSION: "1.3.0" }, remote: false }
test.each<[string, string | string[], string[], TestRendererOptions?]>([
  ["wraps ASCII at the width", "abcdefghijk\n", ["abcdefghi:9", "jk:2\n"]],
  ["wraps wide characters by display cells", "一二三四五\n", ["一二三四:9", "五:2\n"]],
  ["keeps emoji and grapheme clusters", "ok👍🏽 👩‍🚀 e\u0301\n", ["ok👍🏽 👩‍🚀 e\u0301:9\n"]],
  ["keeps VS16 on a text base", "#\ufe0f1\ufe0f\u20e3B C\n", ["#\ufe0f1\ufe0f\u20e3B C:7\n"]],
  ["counts a soft hyphen", "A\u00adB C\n", ["A\u00adB C:5\n"]],
  ["hides C0 and C1 controls", "a\x07b\u0080\u009fc\n", ["abc:3\n"]],
  ["counts a ZWJ family by code point under wcwidth", "A👨‍👩‍👧B\n", ["A👨‍👩‍👧B:8\n"], wcwidth],
  ["counts a modifier and a mark under wcwidth", "A👍🏽e\u0301😀B\n", ["A👍🏽e\u0301😀B:9\n"], wcwidth],
  ["keeps keycaps and VS16 narrow under wcwidth", "1️⃣1️⃣1️⃣1️⃣❤️一\n", ["1️⃣1️⃣1️⃣1️⃣❤️一:7\n"], wcwidth],
  ["counts a conjunct as wide under unicode-wide", "A\u0915\u093fB C\n", ["A\u0915\u093fB C:6\n"], ghostty],
  ["expands tabs to 8-cell stops within the row", "a\tb\tc\n", ["a       b:9", "c:1\n"]],
  ["ends a line at CRLF", "one\r\ntwo\r\n", ["one:3\n", "two:3\n"]],
  ["restarts a wrapped line at CR", "0123456789%\r60%\n\n", ["60%:3\n", ":0\n"]],
  // Writes that continue a row are cut where the terminal row ends.
  ["wraps a wide character at the last column of a continued row", ["abcdefgh", "一x"], ["abcdefgh:8", ":1", "一x:3"]],
  ["pads at the terminal edge, not at the write width", ["abcde", "fghijklm一\n"], ["abcde:5", "fghi:4", "jklm一:6\n"]],
  ["counts tab stops from the row, not the write", ["a", "bc", "\tX\n"], ["a:1", "bc:2", "     X:6\n"]],
  ["stops a tab at the last column", "\t\tb\n", ["        b:9\n"]],
  ["keeps a wide character that wraps early", ["abc", "defgh一", "x\n"], ["abc:3", "defgh:6", "一:2", "x:1\n"]],
])("captured stdout %s", async (_name, text, commits, ...[options]) => {
  const { renderer, stdout, frame } = await setupTerminal({ columns: 9, forwardEnvKeys: [], ...options })
  const written: string[] = []
  renderer.on(CliRenderEvents.EXTERNAL_OUTPUT, ({ snapshot, rowColumns, trailingNewline }) => {
    expect(snapshot.width).toBe(Math.max(1, rowColumns))
    const row = decoder.decode(snapshot.getRealCharBytes(true)).trimEnd()
    written.push(`${row}:${rowColumns}${trailingNewline ? "\n" : ""}`)
    // Captured rows are plain text: every cell keeps the terminal's default foreground.
    const intents = (snapshot as OptimizedBuffer).withBuffers(({ fg }) =>
      Array.from({ length: rowColumns }, (_, x) => RGBA.fromArray(fg.slice(x * 4, x * 4 + 4)).intent),
    )
    expect(intents.filter((intent) => intent !== "default")).toEqual([])
  })
  // A frame after each write: writes within one frame join into one.
  for (const write of [text].flat()) (stdout.write(write), await frame())
  expect(written).toEqual(commits)
})

// Writes within one frame print what their bytes print in one write, wherever they are cut: inside a UTF-8 sequence,
// an escape sequence, or a grapheme. A cut inside CRLF is left out (a terminal ends the line; captured stdout does not).
test("captured stdout in one frame prints the same bytes however they are cut into writes", async () => {
  const pieces = ["ab", "x".repeat(7), "e", "\u0301", "\u2764", "\ufe0f", "\u{1f468}", "\u200d", "\u{1f4bb}"]
  pieces.push("\u{1f44d}", "\u{1f3fd}", "\u4e00", "\t", "\r\n", "\n", "\x1b[31m")
  for (let seed = 1; seed <= 24; seed++) {
    let state = seed
    const random = (n: number) => Math.floor(((state = (state * 48271) % 2147483647) / 2147483647) * n)
    const bytes = Buffer.from(Array.from({ length: 16 }, () => pieces[random(pieces.length)]).join(""))
    const cuts = Array.from({ length: 1 + random(5) }, () => 1 + random(bytes.length - 1))
    const printed: string[] = []
    for (const at of [[], cuts.filter((at) => bytes[at - 1] !== 13).sort((a, b) => a - b)]) {
      const { renderer, stdout, frame } = await setupTerminal({ columns: 9 })
      ;[0, ...at].forEach((start, index) => stdout.write(bytes.subarray(start, at[index] ?? bytes.length)))
      let before
      do ((before = stdout.text()), await frame())
      while (before !== stdout.text())
      printed.push(stdout.text())
      renderer.destroy()
    }
    expect(printed[1], JSON.stringify([bytes.toString(), cuts])).toBe(printed[0]!)
  }
})

// Without a newline every row continues the one before it, so the rows a collapse drops move the tail. The first
// dropped dot ends the "partial" row, then 30 rows of 16 dots, then 12 dots that a writer row cuts short: 32 rows.
// After it each dropped row holds 16 dots, up to the newest rows of a last write too large to keep whole. The writer
// row does not split the 16-column marker row, which stands alone.
test("a collapse drops whole terminal rows, counts them, and predicts the tail the terminal reaches", async () => {
  const { renderer, stdout, frame } = await setupTerminal({ columns: 16 })
  const tail = renderer as unknown as { getPendingSplitTailColumn(): number; splitTailColumn: number }
  const create = OptimizedBuffer.create
  const created: OptimizedBuffer[] = []
  const spy = spyOn(OptimizedBuffer, "create").mockImplementation(
    (...args) => created[created.push(create(...args)) - 1]!,
  )
  stdout.write("partial")
  await frame()
  for (let dot = 0; dot < 23_000; dot++) {
    if (dot === 501) writeRow({ renderer } as Terminal, "app")
    stdout.write(".")
  }
  stdout.write(".".repeat(300_000))
  const predicted = tail.getPendingSplitTailColumn()
  await renderer.suspend()
  spy.mockRestore()
  expect(tail.splitTailColumn).toBe(predicted)
  const markers = Array.from(
    stdout.text().matchAll(/\r\n(?:\x1b\[[0-9;]*[A-Za-z])*\[(\d+) lines d[a-z]*\x1b\[0m\r\n/g),
    ([, rows]) => Number(rows),
  )
  const kept = stdout.text().split(".").length - 1
  expect([markers.length, 323_000 - kept]).toEqual([1, 501 + 16 * (markers[0]! - 32)])
  renderer.resume()
  renderer.destroy()
  await renderer.closed
  expect(created.filter((buffer) => !(buffer as unknown as { _destroyed: boolean })._destroyed)).toEqual([])
}, 30_000)

// After the frame the published tail is 4; the queued newline resets it. A listener's write ends the row at 6.
test("the predicted tail column counts every cell of a trailing wide character", async () => {
  const { renderer, stdout, frame } = await setupTerminal()
  renderer.once(CliRenderEvents.EXTERNAL_OUTPUT, () =>
    renderer.root.add(new TextRenderable(renderer, { content: "NEW" })),
  )
  stdout.write("ab二")
  await frame()
  // The frame prints the unfinished row and what its listener changed, and needs no other.
  const printed = ["ab二", "NEW"].map((text) => stdout.text().includes(text))
  expect([...printed, renderer.getSchedulerState().hasScheduledRender]).toEqual([true, true, false])
  stdout.write("\nab二")
  renderer.once(CliRenderEvents.EXTERNAL_OUTPUT, () => stdout.write("cd"))
  let tailColumn = -1
  renderer.writeToScrollback(({ renderContext, tailColumn: tail }) => {
    tailColumn = tail
    return { root: new TextRenderable(renderContext, { content: "x", width: 1, height: 1 }) }
  })
  expect(tailColumn).toBe(6)
})

// A held row is at most 8 code units a cell (72 at 9 columns); a longer one goes to the queue at once.
test("captured stdout holds no more than 8 code units a cell", async () => {
  const { renderer, stdout } = await setupTerminal({ columns: 9 })
  const cells: number[] = []
  renderer.on(CliRenderEvents.EXTERNAL_OUTPUT, ({ rowColumns }) => cells.push(rowColumns))
  stdout.write("e" + "\u0301".repeat(71))
  expect(cells).toEqual([])
  stdout.write("\u0301")
  expect(cells).toEqual([1])
})

// A resize waits for an unfinished stdout row as it waits for queued rows.
test("a resize waits for an unfinished captured stdout row", async () => {
  const { renderer, stdout, drainUntil } = await setupTerminal()
  stdout.write("held")
  renderer.resize(30, 12)
  expect(renderer.width).toBe(40)
  await drainUntil("held")
})

// A post-process hook runs after paint; the row it writes still goes out with its frame.
test("captured stdout written by a post-process hook reaches that frame", async () => {
  const { renderer, stdout, frame } = await setupTerminal()
  const hook = () => (renderer.removePostProcessFn(hook), stdout.write("ready"))
  renderer.addPostProcessFn(hook)
  await frame()
  expect(stdout.text()).toContain("ready")
})

// A write after a frame has presented waits for the next frame, which a later mark can still join.
test("captured stdout written as a frame ends joins a combining mark before the next frame", async () => {
  const { renderer, stdout, frame } = await setupTerminal()
  renderer.once(CliRenderEvents.FRAME, () => stdout.write("xe"))
  await frame()
  stdout.write("\u0301y\n")
  await frame()
  expect(stdout.text()).toContain("xe\u0301y")
})

test("captured stdout that fails mid-write queues and leaks none of its rows", async () => {
  const stdout = createTestStdout(24, 10)
  const { externalOutput } = await setup({ stdout })
  const registered = new Set(Renderable.renderablesByNumber.keys())
  const create = OptimizedBuffer.create
  const created: OptimizedBuffer[] = []
  const spy = spyOn(OptimizedBuffer, "create").mockImplementation((...args) => {
    if (created.length === 2) throw new Error("allocation failed")
    created.push(create.apply(OptimizedBuffer, args))
    return created.at(-1)!
  })
  try {
    expect(() => stdout.write("a\nb\nc\n")).toThrow("allocation failed")
  } finally {
    spy.mockRestore()
  }
  expect(created.map((buffer) => (buffer as unknown as { _destroyed: boolean })._destroyed)).toEqual([true, true])
  expect(new Set(Renderable.renderablesByNumber.keys())).toEqual(registered)
  expect(externalOutput.take()).toEqual([])
  stdout.write("d\n")
  expect(externalOutput.takeText()).toBe("d")
})

test("capture-stdout set after destruction leaves stdout uncaptured", async () => {
  const stdout = createTestStdout(24, 10)
  const { renderer } = await setup({ stdout, externalOutputMode: "passthrough" })
  const write = stdout.write
  renderer.destroy()
  await renderer.closed
  renderer.externalOutputMode = "capture-stdout"
  expect(stdout.write).toBe(write)
  expect(stdout.write("after destruction\n")).toBe(true)
})

test.each([
  ["writer", "NaN rowColumns", { rowColumns: Number.NaN }, null],
  ["surface", "NaN rowColumns", { rowColumns: Number.NaN }, null],
  [
    "writer",
    "non-boolean flags",
    { startOnNewLine: 0, trailingNewline: "yes" },
    { startOnNewLine: false, trailingNewline: true },
  ],
  ["surface", "non-boolean flags", { trailingNewline: 0 }, { startOnNewLine: true, trailingNewline: false }],
] as const)(
  "a %s commit with %s fails at the call or is coerced; frames keep presenting",
  async (source, _name, fields, flags) => {
    const { renderer, renderOnce, externalOutput } = await setup()
    const errors: unknown[] = []
    renderer.on(CliRenderEvents.RENDER_ERROR, (event) => errors.push(event))
    const commit = () => {
      if (source === "writer") {
        renderer.writeToScrollback(({ renderContext }) => ({
          root: new TextRenderable(renderContext, { content: "x", width: 1, height: 1 }),
          ...(fields as object),
        }))
        return
      }
      const surface = renderer.createScrollbackSurface()
      try {
        surface.root.add(new TextRenderable(surface.renderContext, { content: "x", width: 1, height: 1 }))
        surface.render()
        surface.commitRows(0, 1, fields as object)
      } finally {
        surface.destroy()
      }
    }
    if (flags === null) {
      expect(commit).toThrow(RangeError)
      expect(externalOutput.take()).toEqual([])
    } else {
      commit()
      expect(externalOutput.take()).toMatchObject([{ text: "x", ...flags }])
    }
    await renderOnce()
    await renderOnce()
    expect(errors).toEqual([])
  },
)

test("detached paint retries independently inside a main frame and commits retained rows", async () => {
  const { renderer, renderOnce, captureCharFrame, externalOutput } = await setup()
  const surface = renderer.createScrollbackSurface()
  let fail = true
  const box = new BoxRenderable(surface.renderContext, {
    width: 24,
    height: 2,
    renderBefore() {
      if (fail) throw new Error("detached paint failed")
    },
  })
  box.add(new TextRenderable(surface.renderContext, { content: "detached", height: 1 }))
  surface.root.add(box)
  const footer = new BoxRenderable(renderer, { width: 24, height: 1, renderBefore: () => surface.render() })
  footer.add(new TextRenderable(renderer, { content: "footer", height: 1 }))
  renderer.root.add(footer)
  expect(() => surface.render()).toThrow("detached paint failed")
  expect(() => surface.commitRows(0, 1)).toThrow("requires render()")
  fail = false
  await renderOnce()
  expect(captureCharFrame()).toContain("footer")
  expect(captureCharFrame()).not.toContain("detached")
  surface.commitRows(0, 1)
  surface.commitRows(1, 2)
  expect(externalOutput.takeText()).toContain("detached")
})

test.each(["writer", "geometry", "measurement"] as const)(
  "snapshot %s failure releases provisional nodes",
  async (kind) => {
    const { renderer, externalOutput } = await setup()
    const registered = new Set(Renderable.renderablesByNumber.keys())
    let root: BoxRenderable | undefined
    expect(() =>
      renderer.writeToScrollback(({ renderContext }) => {
        root = new BoxRenderable(renderContext, { width: 12 })
        if (kind === "writer") throw new Error("writer failed")
        if (kind === "geometry") return { root, width: NaN, height: 1 }
        let fail = true
        const child = new BoxRenderable(renderContext, {})
        child.setMeasureProvider(() => {
          if (fail) throw new Error("measurement failed")
          return { width: 12, height: 3 }
        })
        root.add(child)
        expect(() => renderContext.nativeScene.measureSnapshot(root!)).toThrow("measurement failed")
        fail = false
        expect(renderContext.nativeScene.measureSnapshot(root)).toBe(3)
        throw new Error("writer failed")
      }),
    ).toThrow(kind === "geometry" ? "width" : "writer failed")
    expect(root?.isDestroyed).toBe(true)
    expect(new Set(Renderable.renderablesByNumber.keys())).toEqual(registered)
    renderer.writeToScrollback(({ renderContext }) => ({
      root: new TextRenderable(renderContext, { content: "next", width: 4, height: 1 }),
    }))
    expect(externalOutput.takeText()).toBe("next")
    expect(new Set(Renderable.renderablesByNumber.keys())).toEqual(registered)
  },
)

test("detached destruction waits for active child cleanup", async () => {
  const { renderer, renderOnce } = await setup()
  const registered = new Set(Renderable.renderablesByNumber.keys())
  const surface = renderer.createScrollbackSurface()
  const driver = surface.renderContext.nativeScene.driver
  const child = new TextRenderable(surface.renderContext, { content: "child" })
  surface.root.add(child)
  child.on(RenderableEvents.DESTROYED, () => {
    surface.destroy()
    expect(driver.disposed).toBe(false)
  })
  child.destroy()
  expect(driver.disposed).toBe(true)
  expect(surface.root.isDestroyed).toBe(true)
  expect(new Set(Renderable.renderablesByNumber.keys())).toEqual(registered)
  await renderOnce()
})

test("settlement ignores removed code and cancels mounted pending highlights on destruction", async () => {
  const { renderer } = await setup()
  const surface = renderer.createScrollbackSurface()
  const client = new MockTreeSitterClient()
  const style = SyntaxStyle.fromStyles({}, renderer.nativeScene)
  try {
    const code = new CodeRenderable(surface.renderContext, {
      content: "const pending = true",
      filetype: "typescript",
      syntaxStyle: style,
      treeSitterClient: client,
      width: "100%",
    })
    surface.root.add(code)
    surface.render()
    expect(code.isHighlighting).toBe(true)
    surface.root.remove(code)
    await surface.settle(0)
    expect(code.isDestroyed).toBe(false)
    surface.root.add(code)
    const settling = surface.settle(10_000)
    surface.destroy()
    await expect(settling).rejects.toThrow("destroyed")
    client.resolveAllHighlightOnce()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(code.isDestroyed).toBe(true)
  } finally {
    surface.destroy()
    client.resolveAllHighlightOnce()
    await client.destroy()
    style.destroy()
  }
})
