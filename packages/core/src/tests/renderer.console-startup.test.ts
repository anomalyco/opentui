import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { Writable } from "node:stream"

import { ANSI } from "../ansi.js"
import { capture } from "../console.js"
import { clearEnvCache } from "../lib/env.js"
import {
  createTestRenderer as createRenderer,
  type TestRenderer,
  type TestRendererOptions,
} from "../testing/test-renderer.js"
import { ManualClock } from "../testing/manual-clock.js"
import { TextRenderable, type ScrollbackRenderContext } from "../index.js"
import { NativeSession } from "../NativeSession.js"
import { NativeError, NativeStatus } from "../zig.js"

let renderer: TestRenderer | null = null
let previousShowConsole: string | undefined
let previousUseAlternateScreen: string | undefined
let previousOverrideStdout: string | undefined
let previousUseConsole: string | undefined

async function createTestRenderer(options: TestRendererOptions & { startupPending?: boolean; startupCPR?: string }) {
  const writes: string[] = []
  const stdout =
    options.stdout ??
    (new Writable({
      write(chunk, _encoding, callback) {
        writes.push(Buffer.from(chunk).toString())
        if (options.startupCPR && writes.at(-1)!.includes("\x1b[6n")) {
          setImmediate(() => {
            renderer!.stdin.emit("data", Buffer.from(options.startupCPR!))
            callback()
          })
          return
        }
        callback()
      },
    }) as NodeJS.WriteStream)
  const result = await createRenderer({
    clock: new ManualClock(),
    ...options,
    stdout,
    bufferedOutput: options.bufferedOutput ?? "stdout",
    remote: true,
  })
  renderer = result.renderer
  await renderer.setupTerminal()
  await renderer.nativeScene.driver.idle()
  if (!options.startupPending && renderer.screenMode === "split-footer") {
    renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  }
  await renderer.nativeScene.driver.idle()
  writes.length = 0
  return {
    ...result,
    stdout,
    writes,
    output: () => writes.join(""),
    renderOnce: async () => {
      await result.renderOnce()
      await result.renderer.nativeScene?.driver.idle()
    },
  }
}

function textScrollbackWrite(data: string) {
  return (ctx: ScrollbackRenderContext) => {
    const lines = data.replace(/\r/g, "").split("\n")
    if (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop()
    }

    const normalizedLines = lines.length > 0 ? lines : [""]
    const width = Math.max(
      1,
      Math.min(
        ctx.width,
        normalizedLines.reduce((max, line) => Math.max(max, line.length), 1),
      ),
    )
    const height = Math.max(1, normalizedLines.length)
    const root = new TextRenderable(ctx.renderContext, {
      id: "scrollback-test-text",
      position: "absolute",
      left: 0,
      top: 0,
      width,
      height,
      content: normalizedLines.map((line) => line.slice(0, width)).join("\n"),
    })

    return {
      root,
      width,
      height,
    }
  }
}

function requireSnapshotRoot(root: TextRenderable | null): TextRenderable {
  if (root === null) {
    throw new Error("expected scrollback snapshot root")
  }

  return root
}

// Until the startup cursor report arrives, a split-footer renderer that captures stdout draws no frame.
async function blockSplitStartupCursorSeed(result: Awaited<ReturnType<typeof createTestRenderer>>) {
  await result.renderOnce()
  expect(result.output()).toBe("")
  expect(result.renderer.getNativeStats().nativeFrameCount).toBe(0)
  return () => result.renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
}

// The row of the last cursor move before the last `text` in `output`: the row `text` was drawn on.
function rowOf(output: string, text: string): number | undefined {
  const at = output.lastIndexOf(text)
  const move = at < 0 ? null : /.*\x1b\[(\d+);\d+H/s.exec(output.slice(0, at))
  return move ? Number(move[1]) : undefined
}

// Rows that reach scrollback in a terminal of `rows` rows: a line feed or IND on the last row keeps the top row, while
// CSI S deletes it on xterm. Text is ignored, so the output must not wrap.
function scrollbackRows(output: string, rows: number): number {
  let row = 1
  let saved = 1
  let kept = 0
  for (const [, cup, esc] of output.matchAll(/\x1b\[(\d*)(?:;\d*)?H|\x1b([78D])|\n/g)) {
    if (cup !== undefined) row = Math.min(Number(cup) || 1, rows)
    else if (esc === "7") saved = row
    else if (esc === "8") row = saved
    else if (row === rows) kept++
    else row++
  }
  return kept
}

beforeEach(() => {
  previousShowConsole = process.env.SHOW_CONSOLE
  previousUseAlternateScreen = process.env.OTUI_USE_ALTERNATE_SCREEN
  previousOverrideStdout = process.env.OTUI_OVERRIDE_STDOUT
  previousUseConsole = process.env.OTUI_USE_CONSOLE
  delete process.env.SHOW_CONSOLE
  delete process.env.OTUI_USE_ALTERNATE_SCREEN
  delete process.env.OTUI_OVERRIDE_STDOUT
  delete process.env.OTUI_USE_CONSOLE
  clearEnvCache()
})

afterEach(async () => {
  renderer?.destroy()
  await renderer?.closed
  renderer = null
  capture.claimOutput()

  if (previousShowConsole === undefined) {
    delete process.env.SHOW_CONSOLE
  } else {
    process.env.SHOW_CONSOLE = previousShowConsole
  }

  if (previousUseAlternateScreen === undefined) {
    delete process.env.OTUI_USE_ALTERNATE_SCREEN
  } else {
    process.env.OTUI_USE_ALTERNATE_SCREEN = previousUseAlternateScreen
  }

  if (previousOverrideStdout === undefined) {
    delete process.env.OTUI_OVERRIDE_STDOUT
  } else {
    process.env.OTUI_OVERRIDE_STDOUT = previousOverrideStdout
  }

  if (previousUseConsole === undefined) {
    delete process.env.OTUI_USE_CONSOLE
  } else {
    process.env.OTUI_USE_CONSOLE = previousUseConsole
  }

  clearEnvCache()
})

test("CliRenderer initializes its clock before SHOW_CONSOLE triggers a render", async () => {
  process.env.SHOW_CONSOLE = "true"
  clearEnvCache()

  const result = await createTestRenderer({
    clock: new ManualClock(),
  })

  renderer = result.renderer

  expect(renderer).toBeDefined()
})

test("CliRenderer destroy from a published output write delivers terminal mode exits", async () => {
  const writes: string[] = []
  let armed = false
  const stdout = new Writable({
    write(chunk, _encoding, callback) {
      writes.push(Buffer.from(chunk).toString())
      if (armed) {
        armed = false
        renderer!.destroy()
      }
      callback()
    },
  }) as NodeJS.WriteStream
  const result = await createTestRenderer({
    width: 4,
    height: 2,
    screenMode: "alternate-screen",
    stdout,
    bufferedOutput: "stdout",
    kittyKeyboard: true,
    clock: new ManualClock(),
    consoleMode: "disabled",
  })
  renderer = result.renderer
  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[?5u"))
  await renderer.nativeScene!.driver.idle()
  expect(writes.join("")).toContain("\x1b[?1049h")
  expect(writes.join("")).toMatch(/\x1b\[>[0-9]+u/)
  writes.length = 0
  armed = true
  await result.renderOnce()
  await renderer.closed
  expect(renderer.isDestroyed).toBe(true)
  const output = writes.join("")
  expect(output).toContain("\x1b[?1049l")
  expect(output).toContain("\x1b[<u")
  expect(output).toContain("\x1b[?2026l")
  expect(output.indexOf("\x1b[?1049l")).toBeGreaterThan(output.indexOf("\x1b[?2026l"))
})

test("CliRenderer uses its shared clock for debounced resize", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({
    width: 40,
    height: 20,
    clock,
  })

  renderer = result.renderer
  renderer.requestResize(70, 30)

  expect(renderer.width).toBe(40)
  expect(renderer.height).toBe(20)

  clock.advance(99)

  expect(renderer.width).toBe(40)
  expect(renderer.height).toBe(20)

  clock.advance(1)

  expect(renderer.width).toBe(70)
  expect(renderer.height).toBe(30)
})

test("CliRenderer repaints when a debounced resize returns to the original size", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({ width: 80, height: 24, clock, screenMode: "alternate-screen" })
  renderer = result.renderer
  await result.renderOnce()

  const render = spyOn(renderer.nativeScene, "commit")
  const requestRender = spyOn(renderer, "requestRender")
  try {
    renderer.requestResize(60, 20)
    clock.advance(50)
    renderer.requestResize(80, 24)
    clock.advance(99)
    expect(requestRender).not.toHaveBeenCalled()

    clock.advance(1)
    expect(requestRender).toHaveBeenCalledTimes(1)
    await result.renderOnce()
    expect(render.mock.calls.at(-1)?.[0]).toBe(true)
    expect([renderer.width, renderer.height]).toEqual([80, 24])
  } finally {
    render.mockRestore()
    requestRender.mockRestore()
  }
})

test("CliRenderer ignores a size-unchanged resize signal without an intermediate size change", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({ width: 80, height: 24, clock, screenMode: "alternate-screen" })
  renderer = result.renderer

  const requestRender = spyOn(renderer, "requestRender")
  try {
    renderer.requestResize(80, 24)
    clock.advance(100)
    expect(requestRender).not.toHaveBeenCalled()
  } finally {
    requestRender.mockRestore()
  }
})

test("CliRenderer consumes a pending debounced resize when split-footer resizes immediately", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({ width: 80, height: 24, clock, screenMode: "alternate-screen" })
  renderer = result.renderer

  renderer.requestResize(60, 20)
  renderer.screenMode = "split-footer"
  renderer.requestResize(70, 30)
  await result.renderOnce()
  expect([renderer.width, renderer.height]).toEqual([70, 12])
  clock.advance(100)
  expect([renderer.width, renderer.height]).toEqual([70, 12])
})

test("CliRenderer repaints a skipped resize after switching to split-footer", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({ width: 80, height: 24, clock, screenMode: "alternate-screen" })
  renderer = result.renderer

  renderer.requestResize(60, 20)
  renderer.screenMode = "split-footer"
  await result.renderOnce()

  const render = spyOn(renderer.nativeScene, "commit")
  const requestRender = spyOn(renderer, "requestRender")
  try {
    renderer.requestResize(80, 24)
    expect(requestRender).toHaveBeenCalledTimes(1)
    await result.renderOnce()
    expect(render.mock.calls.at(-1)?.[0]).toBe(true)
  } finally {
    render.mockRestore()
    requestRender.mockRestore()
  }
})

test("CliRenderer applies explicit screen and output modes", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  expect(renderer.screenMode).toBe("split-footer")
  expect(renderer.footerHeight).toBe(6)
  expect(renderer.externalOutputMode).toBe("capture-stdout")
  expect(renderer.consoleMode).toBe("disabled")
})

test("CliRenderer consoleMode disabled restores the original console", async () => {
  process.env.OTUI_USE_CONSOLE = "true"
  clearEnvCache()

  const originalConsole = global.console

  const result = await createTestRenderer({
    consoleMode: "console-overlay",
  })

  renderer = result.renderer

  expect(global.console).not.toBe(originalConsole)

  renderer.consoleMode = "disabled"

  expect(global.console).toBe(originalConsole)
})

test("OTUI_USE_CONSOLE=false leaves the global console unchanged", async () => {
  process.env.OTUI_USE_CONSOLE = "false"
  clearEnvCache()

  const originalConsole = global.console

  const result = await createTestRenderer({
    consoleMode: "console-overlay",
  })

  renderer = result.renderer

  expect(global.console).toBe(originalConsole)
})

test("CliRenderer clamps split footer height to terminal height at startup", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 5,
    screenMode: "split-footer",
    footerHeight: 12,
    externalOutputMode: "capture-stdout",
  })

  renderer = result.renderer

  expect(renderer.footerHeight).toBe(12)
  expect(renderer.height).toBe(5)
  renderer.root.add(new TextRenderable(renderer, { content: "top" }))
  await result.renderOnce()
  expect(rowOf(result.output(), "top")).toBe(1)
})

test("CliRenderer rejects captured output outside split-footer mode", async () => {
  await expect(
    createTestRenderer({
      screenMode: "main-screen",
      externalOutputMode: "capture-stdout",
    }),
  ).rejects.toThrow('externalOutputMode "capture-stdout" requires screenMode "split-footer"')
})

test("CliRenderer writeToScrollback throws when screen mode is not split-footer", async () => {
  const result = await createTestRenderer({
    screenMode: "main-screen",
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  expect(() => renderer!.writeToScrollback(textScrollbackWrite("ignored\n"))).toThrow(
    'writeToScrollback requires screenMode "split-footer" and externalOutputMode "capture-stdout"',
  )
})

test("CliRenderer writeToScrollback throws when external output mode is passthrough", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  expect(() => renderer!.writeToScrollback(textScrollbackWrite("ignored\n"))).toThrow(
    'writeToScrollback requires screenMode "split-footer" and externalOutputMode "capture-stdout"',
  )
})

test("CliRenderer writeToScrollback enqueues snapshot commits to native", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  renderer.writeToScrollback(textScrollbackWrite("api-line-1\napi-line-2\n"))
  await renderer.nativeScene.driver.idle()
  expect(result.output()).toBe("")

  await result.renderOnce()

  expect(result.output()).toContain("api-line-1")
  expect(result.output()).toContain("api-line-2")
})

test("CliRenderer writeToScrollback passes width and widthMethod to the scrollback writer", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  let receivedContext: ScrollbackRenderContext | null = null

  renderer.writeToScrollback((ctx) => {
    receivedContext = ctx

    const root = new TextRenderable(ctx.renderContext, {
      id: "scrollback-context-test",
      position: "absolute",
      left: 0,
      top: 0,
      width: 3,
      height: 1,
      content: "ctx",
    })

    return {
      root,
      width: 3,
      height: 1,
    }
  })

  expect(receivedContext).not.toBeNull()

  if (receivedContext === null) {
    throw new Error("expected writeToScrollback to provide context")
  }

  const writeContext = receivedContext as ScrollbackRenderContext
  expect(writeContext.width).toBe(result.renderer.width)
  expect(writeContext.widthMethod).toBe(result.renderer.widthMethod)
})

test("CliRenderer writeToScrollback runs snapshot teardown after enqueueing", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  let teardownCalls = 0
  let snapshotRoot: TextRenderable | null = null

  renderer.writeToScrollback((ctx) => {
    const root = new TextRenderable(ctx.renderContext, {
      id: "scrollback-teardown-success",
      position: "absolute",
      left: 0,
      top: 0,
      width: 4,
      height: 1,
      content: "done",
    })
    snapshotRoot = root

    return {
      root,
      width: 4,
      height: 1,
      teardown: () => {
        teardownCalls += 1
      },
    }
  })

  expect(teardownCalls).toBe(1)
  expect(requireSnapshotRoot(snapshotRoot).isDestroyed).toBe(true)
  await result.renderOnce()
  expect(result.output()).toContain("done")
})

test("CliRenderer writeToScrollback runs snapshot teardown when snapshot validation fails", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  let teardownCalls = 0
  let snapshotRoot: TextRenderable | null = null

  expect(() => {
    renderer!.writeToScrollback((ctx) => {
      const root = new TextRenderable(ctx.renderContext, {
        id: "scrollback-teardown-failure",
        position: "absolute",
        left: 0,
        top: 0,
        width: 4,
        height: 1,
        content: "fail",
      })
      snapshotRoot = root

      return {
        root,
        width: Number.NaN,
        height: 1,
        teardown: () => {
          teardownCalls += 1
        },
      }
    })
  }).toThrow("writeToScrollback produced a non-finite width")

  expect(teardownCalls).toBe(1)
  expect(requireSnapshotRoot(snapshotRoot).isDestroyed).toBe(true)
})

test("CliRenderer preserves append order when writeToScrollback and stdout capture are interleaved", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  renderer.writeToScrollback(textScrollbackWrite("api-1\n"))
  result.stdout.write("stdout-1\n")
  renderer.writeToScrollback(textScrollbackWrite("api-2\n"))

  await result.renderOnce()

  const output = result.output()
  expect(output).toContain("api-1")
  expect(output.indexOf("stdout-1")).toBeGreaterThan(output.indexOf("api-1"))
  expect(output.indexOf("api-2")).toBeGreaterThan(output.indexOf("stdout-1"))
  expect(result.externalOutput.take().map(({ startOnNewLine }) => startOnNewLine)).toEqual([true, false, true])
})

test("CliRenderer writeToScrollback bypasses global console capture singleton", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  capture.claimOutput()

  renderer.writeToScrollback(textScrollbackWrite("api-only\n"))
  await result.renderOnce()

  expect(capture.size).toBe(0)
  expect(capture.claimOutput()).toBe("")
})

test("CliRenderer keeps stdout captured until a deferred passthrough switch drains", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const unblockStartupSeed = await blockSplitStartupCursorSeed(result)

  try {
    result.stdout.write("older\n")
    renderer.externalOutputMode = "passthrough"
    result.stdout.write("newer\n")
    await renderer.nativeScene.driver.idle()
    expect(result.output()).toBe("")

    unblockStartupSeed()
    await result.renderOnce()

    expect(result.output()).toContain("older")
    expect(result.output().indexOf("newer")).toBeGreaterThan(result.output().indexOf("older"))
    expect(renderer.externalOutputMode).toBe("passthrough")
    result.writes.length = 0
    result.stdout.write("direct\n")
    expect(result.output()).toBe("direct\n")
  } finally {
    unblockStartupSeed()
  }
})

test("CliRenderer drains deferred passthrough output before leaving split-footer", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const unblockStartupSeed = await blockSplitStartupCursorSeed(result)

  try {
    result.stdout.write("before-leave\n")
    renderer.externalOutputMode = "passthrough"
    await renderer.nativeScene.driver.idle()
    expect(result.output()).toBe("")

    renderer.screenMode = "main-screen"
    await result.renderOnce()
    expect(result.output()).toContain("before-leave")
    expect(renderer.externalOutputMode).toBe("passthrough")
    expect(renderer.screenMode).toBe("main-screen")
  } finally {
    unblockStartupSeed()
  }
})

test("CliRenderer leaving split-footer aborts an in-flight startup CPR reply", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({
    startupPending: true,
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
    clock,
  })

  renderer = result.renderer

  const keypresses: string[] = []
  const sequences: string[] = []
  renderer.keyInput.on("keypress", (event) => {
    keypresses.push(event.name)
  })
  renderer.prependInputHandler((sequence) => {
    sequences.push(sequence)
    return false
  })

  renderer.stdin.emit("data", Buffer.from("\x1b["))

  result.stdout.write("before-leave\n")
  renderer.externalOutputMode = "passthrough"
  renderer.screenMode = "main-screen"
  await result.renderOnce()

  // The reply no longer seeds a footer: it reaches input handlers as a plain cursor report, not as keys.
  renderer.stdin.emit("data", Buffer.from("24;80R"))
  clock.advance(20)

  expect(keypresses).toEqual([])
  expect(sequences).toEqual(["\x1b[24;80R"])
})

test("CliRenderer preserves split render offset when switching to passthrough", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const footer = new TextRenderable(renderer, { content: "[footer]" })
  renderer.root.add(footer)
  result.stdout.write("seed\n")
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(3)

  renderer.externalOutputMode = "passthrough"
  footer.content = "########"
  await result.renderOnce()
  expect(rowOf(result.output(), "########")).toBe(3)
})

// After the round trip the footer sits below the history rows, and the next write starts where the history ends.
// Before capture resumes, "frame" draws a frame and "narrow" also narrows the terminal.
test.each([
  ["one", "", 1, 4],
  ["one\ntwo\nthree", "", 3, 6],
  ["one\ntwo\nthree", "frame", 3, 6],
  ["one\ntwo\nthree", "narrow", 3, 6],
] as const)("CliRenderer keeps split history %j across an alternate-screen trip %j", async (text, step, rows, col) => {
  const result = await createTestRenderer({
    width: 30,
    height: 8,
    screenMode: "split-footer",
    footerHeight: 2,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  // The last cursor move before `text` in the output: the cell where it was drawn.
  const cellOf = (text: string) => /.*(\x1b\[\d+;\d+H)/s.exec(result.output().split(text)[0]!)?.[1]

  result.stdout.write(text)
  await result.renderOnce()

  renderer.externalOutputMode = "passthrough"
  renderer.screenMode = "alternate-screen"
  renderer.screenMode = "split-footer"
  if (step) await result.renderOnce()
  if (step === "narrow") result.resize(20, 8)
  await renderer.nativeScene.driver.idle()
  result.writes.length = 0
  renderer.externalOutputMode = "capture-stdout"
  await result.renderOnce()
  expect(result.output()).not.toContain(ANSI.clearScreen)
  expect(cellOf("[footer]")).toBe(`\x1b[${rows + 1};1H`)

  result.writes.length = 0
  result.stdout.write("\nfour")
  await result.renderOnce()
  expect(cellOf("\r\n")).toBe(`\x1b[${rows};${col}H`)
  expect(cellOf("four")).toBe(`\x1b[${rows + 1};1H`)
  expect(cellOf("[footer]")).toBe(`\x1b[${rows + 2};1H`)
})

test("CliRenderer does not force split repaint when switching to passthrough with no pending output", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const frames = renderer.getNativeStats().nativeFrameCount

  renderer.externalOutputMode = "passthrough"

  await renderer.nativeScene.driver.idle()
  expect(result.output()).toBe("")
  expect(renderer.getNativeStats().nativeFrameCount).toBe(frames)
})

// `history` is the rows that reach scrollback, in this 10-row terminal and in ones that grew to 12 or 10,001 rows unseen.
for (const [name, screenMode, change, dimensions, output, history] of [
  [
    "alternate-screen resize",
    "alternate-screen",
    (target: TestRenderer) => target.resize(20, 6),
    [20, 6],
    "\x1b[14t",
    0,
  ],
  [
    "split-footer resize",
    "split-footer",
    (target: TestRenderer) => target.resize(20, 6),
    [20, 4],
    ANSI.moveCursorAndClear(2, 1) + "\x1b[14t",
    0,
  ],
  [
    "entering split-footer",
    "main-screen",
    (target: TestRenderer) => (target.screenMode = "split-footer"),
    [40, 4],
    ANSI.scrollDown(6),
    0,
  ],
  [
    "growing footerHeight",
    "split-footer",
    (target: TestRenderer) => (target.footerHeight = 6),
    [40, 6],
    "\x1b[65535H\n\n",
    2,
  ],
  [
    "shrinking footerHeight",
    "split-footer",
    (target: TestRenderer) => (target.footerHeight = 3),
    [40, 3],
    `${ANSI.moveCursor(7, 1)}\x1b[2K`,
    0,
  ],
] as const) {
  test(`CliRenderer publishes ${name} geometry before stdout callbacks`, async () => {
    const writes: { output: string; dimensions: (readonly number[])[] }[] = []
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        if (renderer && !renderer.isDestroyed) {
          const current = renderer.currentRenderBuffer
          const next = renderer.nextRenderBuffer
          const driver = renderer.nativeScene.driver
          const native = driver.renderLib.sessionGetRendererState(driver.context, driver.session)
          writes.push({
            output: Buffer.from(chunk).toString(),
            dimensions: [
              [renderer.width, renderer.height],
              [current.width, current.height],
              [next.width, next.height],
              [native.width, native.height],
            ],
          })
        }
        callback()
      },
    }) as NodeJS.WriteStream
    const result = await createTestRenderer({
      width: 40,
      height: 10,
      screenMode,
      footerHeight: 4,
      stdout,
      bufferedOutput: "stdout",
      clock: new ManualClock(),
      consoleMode: "disabled",
    })
    renderer = result.renderer
    renderer.footerHeight = 4
    renderer.stdin.emit("data", Buffer.from("\x1b[4;100;400t"))
    await renderer.nativeScene.driver.idle()
    writes.length = 0

    const current = renderer.currentRenderBuffer
    const next = renderer.nextRenderBuffer
    const lib = renderer.nativeScene.driver.renderLib
    const method = name === "alternate-screen resize" ? "sessionResizeRenderer" : "sessionSetScreen"
    const failure = new NativeError("injected resize", NativeStatus.InvalidArgument)
    const resizeSpy = spyOn(lib, method).mockImplementation(() => {
      throw failure
    })
    try {
      expect(() => change(renderer!)).toThrow(failure)
      expect(writes).toEqual([])
      expect(renderer.screenMode).toBe(screenMode)
      expect(renderer.footerHeight).toBe(4)
      expect([renderer.width, renderer.height]).toEqual([current.width, current.height])
      expect(renderer.currentRenderBuffer).toBe(current)
      expect(renderer.nextRenderBuffer).toBe(next)
    } finally {
      resizeSpy.mockRestore()
    }

    change(renderer)
    await renderer.nativeScene.driver.idle()

    // A DA1 query ends the pixel query batch: the terminal has missed no reply yet.
    const written = writes.map((write) => write.output).join("")
    expect(written).toBe(output.replace("\x1b[14t", "\x1b[14t\x1b[c"))
    expect([10, 12, 10_001].map((rows) => scrollbackRows(written, rows))).toEqual([history, history, history])
    for (const write of writes) {
      expect(write.dimensions).toEqual([dimensions, dimensions, dimensions, dimensions])
    }
  })
}

for (const screenMode of ["alternate-screen", "split-footer"] as const) {
  test(`CliRenderer preserves ${screenMode} geometry when native resize fails and retries`, async () => {
    const result = await createTestRenderer({
      width: 40,
      height: 10,
      screenMode,
      footerHeight: 4,
      consoleMode: "disabled",
    })
    renderer = result.renderer
    const originalHeight = renderer.height
    let resizeEvents = 0
    renderer.on("resize", () => resizeEvents++)
    const lib = renderer.nativeScene.driver.renderLib
    const original = lib.sessionResizeRenderer
    try {
      for (const status of [
        NativeStatus.InvalidArgument,
        NativeStatus.OutOfMemory,
        NativeStatus.WrongContext,
        NativeStatus.StaleHandle,
      ]) {
        const failure = new NativeError("injected resize", status)
        lib.sessionResizeRenderer = () => {
          throw failure
        }
        expect(() => renderer!.resize(60, 16)).toThrow(failure)
        expect([renderer.terminalWidth, renderer.terminalHeight]).toEqual([40, 10])
        expect([renderer.width, renderer.height]).toEqual([40, originalHeight])
        expect([renderer.currentRenderBuffer.width, renderer.currentRenderBuffer.height]).toEqual([40, originalHeight])
        expect(resizeEvents).toBe(0)
      }
    } finally {
      lib.sessionResizeRenderer = original
    }
    renderer.resize(60, 16)
    expect([renderer.terminalWidth, renderer.terminalHeight]).toEqual([60, 16])
    expect([renderer.width, renderer.height]).toEqual([60, screenMode === "split-footer" ? 4 : 16])
    expect([renderer.currentRenderBuffer.width, renderer.currentRenderBuffer.height]).toEqual([
      renderer.width,
      renderer.height,
    ])
    expect(resizeEvents).toBe(1)
  })
}

test("CliRenderer preserves footerHeight when native resize fails and retries", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    consoleMode: "disabled",
  })
  renderer = result.renderer
  const failure = new NativeError("injected footer resize", NativeStatus.InvalidArgument)
  const resizeSpy = spyOn(renderer.nativeScene.driver, "setScreen").mockImplementation(() => {
    throw failure
  })
  try {
    expect(() => {
      renderer!.footerHeight = 6
    }).toThrow(failure)
    expect(renderer.footerHeight).toBe(4)
    expect(renderer.height).toBe(4)
  } finally {
    resizeSpy.mockRestore()
  }
  renderer.footerHeight = 6
  expect(renderer.footerHeight).toBe(6)
  expect(renderer.height).toBe(6)
  expect(renderer.currentRenderBuffer.height).toBe(6)
})

test("CliRenderer rejects overflowing native resize before publishing geometry", async () => {
  const result = await createTestRenderer({ width: 2, height: 2, consoleMode: "disabled" })
  renderer = result.renderer
  expect(() => renderer!.resize(65536, 65536)).toThrow("InvalidArgument")
  expect([renderer.width, renderer.height]).toEqual([2, 2])
  expect([renderer.terminalWidth, renderer.terminalHeight]).toEqual([2, 2])
  renderer.resize(4, 1)
  expect([renderer.width, renderer.height]).toEqual([4, 1])
  expect([renderer.currentRenderBuffer.width, renderer.currentRenderBuffer.height]).toEqual([4, 1])
})

test("CliRenderer resetSplitFooterForReplay rejects suspended terminal ownership", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  await renderer.suspend()
  result.writes.length = 0

  expect(() => renderer!.resetSplitFooterForReplay({ clearSavedLines: true })).toThrow(
    "resetSplitFooterForReplay requires an active terminal",
  )
  await renderer.nativeScene!.driver.idle()
  expect(result.output()).toBe("")
})

test("CliRenderer uses Session suspend/resume in split-footer mode", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  const suspendSpy = spyOn(renderer.nativeScene.driver, "suspend")
  const resumeSpy = spyOn(renderer.nativeScene.driver, "resume")
  try {
    await renderer.suspend()
    await renderer.resume()
    expect(suspendSpy).toHaveBeenCalledTimes(1)
    expect(resumeSpy).toHaveBeenCalledTimes(1)
  } finally {
    suspendSpy.mockRestore()
    resumeSpy.mockRestore()
  }
})

test("CliRenderer split-footer resume forces the next footer repaint", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "footer-before-suspend" }))
  await result.renderOnce()
  await renderer.suspend()
  result.writes.length = 0
  await renderer.resume()
  await result.renderOnce()
  expect(result.output()).toContain("footer-before-suspend")
})

test("CliRenderer applies suspended screen mode changes on resume", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "main-screen",
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  await renderer.suspend()
  result.writes.length = 0
  renderer.screenMode = "alternate-screen"
  await renderer.nativeScene!.driver.idle()
  expect(result.output()).toBe("")
  await renderer.resume()
  expect(result.output().match(/\x1b\[\?1049h/g)).toHaveLength(1)
})

test("CliRenderer resumes preserved split-footer reservation after suspended screen roundtrip", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(7)

  await renderer.suspend()
  result.writes.length = 0
  renderer.screenMode = "alternate-screen"
  renderer.screenMode = "split-footer"
  await renderer.resume()
  expect(result.output()).not.toContain("\x1b[?1049h")
  expect(result.output()).not.toContain(ANSI.scrollDown(6))
  expect(result.output()).toContain("\x1b[?25l")
  result.writes.length = 0
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(7)
})

test("CliRenderer does not flush captured split output during resize while suspended", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  await renderer.suspend()
  result.writes.length = 0
  result.stdout.write("during-suspend\n")
  renderer.resize(60, 16)

  await renderer.nativeScene!.driver.idle()
  expect(result.output()).toBe("")
  await renderer.resume()
  await result.renderOnce()
  expect(result.output()).toContain("during-suspend")
})

test("CliRenderer accepts a suspended split-footer width shrink without terminal output and repaints on resume", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "resized-footer", height: 1 }))
  await result.renderOnce()
  await renderer.suspend()
  result.writes.length = 0

  renderer.resize(20, 10)
  await renderer.nativeScene!.driver.idle()

  expect(result.output()).toBe("")
  expect([renderer.terminalWidth, renderer.terminalHeight]).toEqual([20, 10])
  expect([renderer.width, renderer.height]).toEqual([20, 4])
  expect([renderer.currentRenderBuffer.width, renderer.currentRenderBuffer.height]).toEqual([20, 4])

  await renderer.resume()
  await result.renderOnce()
  expect(result.output()).toContain("resized-footer")
  expect(result.captureCharFrame()).toContain("resized-footer")
})

test("CliRenderer recomputes queued split tail after a blocked resize", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    width: 10,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const unblockStartupSeed = await blockSplitStartupCursorSeed(result)

  try {
    result.stdout.write("123456789012345")
    renderer.resize(20, 10)

    let tailColumn = -1
    renderer.writeToScrollback((ctx) => {
      tailColumn = ctx.tailColumn
      const root = new TextRenderable(ctx.renderContext, {
        id: "tail-after-resize-probe",
        content: "x",
        width: 1,
        height: 1,
      })

      return {
        root,
        width: 1,
        height: 1,
        startOnNewLine: false,
        trailingNewline: false,
      }
    })

    expect(tailColumn).toBe(15)
  } finally {
    unblockStartupSeed()
  }
})

test("CliRenderer preserves captured split output when switching output mode while suspended", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  await renderer.suspend()
  result.writes.length = 0
  result.stdout.write("during-suspend\n")
  renderer.externalOutputMode = "passthrough"
  result.stdout.write("still-captured\n")
  expect(result.output()).toBe("")

  await renderer.resume()
  await result.renderOnce()
  expect(result.output().match(/during-suspend|still-captured/g)).toEqual(["during-suspend", "still-captured"])
  expect(renderer.externalOutputMode).toBe("passthrough")
})

test("CliRenderer preserves captured split output until startup cursor seed unblocks passthrough switch", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({
    startupPending: true,
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
    clock,
  })

  renderer = result.renderer
  result.stdout.write("during-startup\n")
  renderer.externalOutputMode = "passthrough"
  result.stdout.write("still-captured\n")
  expect(result.output()).toBe("")
  clock.advance(120)
  await result.renderOnce()
  expect(result.output().match(/during-startup|still-captured/g)).toEqual(["during-startup", "still-captured"])
  expect(renderer.externalOutputMode).toBe("passthrough")
})

test("CliRenderer flushes pending split output on suspend even when startup cursor seeding is pending", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const unblockStartupSeed = await blockSplitStartupCursorSeed(result)

  try {
    result.stdout.write("before-suspend\n")
    await renderer.suspend()

    expect(result.output()).toContain("before-suspend")
    expect(result.output().lastIndexOf("\x1b[?25h")).toBeGreaterThan(result.output().indexOf("before-suspend"))
  } finally {
    unblockStartupSeed()
  }
})

test("CliRenderer clears split footer surface when leaving split-footer mode", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "visible-footer" }))
  await result.renderOnce()
  result.writes.length = 0
  renderer.screenMode = "main-screen"
  await renderer.nativeScene!.driver.idle()
  expect(result.output()).toContain(ANSI.moveCursorAndClear(7, 1))
  result.writes.length = 0
  await result.renderOnce()
  expect(rowOf(result.output(), "visible-footer")).toBe(1)
})

test("CliRenderer destroy does not clear split footer surface when clearOnShutdown is false", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
    clearOnShutdown: false,
  })

  renderer = result.renderer
  result.stdout.write("before-destroy\n")

  renderer.destroy()
  await renderer.closed

  const output = result.output()
  expect(output).toContain("before-destroy")
  expect(output.lastIndexOf("\x1b[?25h")).toBeGreaterThan(output.indexOf("before-destroy"))
  expect(output).not.toContain("\x1b[J")
})

test("CliRenderer split-footer passthrough ignores console capture writes", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  const requestRenderSpy = spyOn(renderer, "requestRender")

  // The capture keeps the newest 1,000 writes, as the console log cache does.
  for (let write = 0; write <= 1000; write++) capture.write("stdout", `${write}\n`)

  expect(capture.size).toBe(1000)
  expect(capture.claimOutput().slice(0, 4)).toBe("1\n2\n")
  expect(requestRenderSpy).toHaveBeenCalledTimes(0)
  requestRenderSpy.mockRestore()
  await result.renderOnce()
  expect(result.externalOutput.take()).toEqual([])
})

test("CliRenderer split-footer captures direct console writes when console mode is disabled", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  result.stdout.write("direct write\n")
  await result.renderOnce()

  expect(result.externalOutput.take()).toMatchObject([
    { text: "direct write", rowColumns: 12, startOnNewLine: false, trailingNewline: true },
  ])
  expect(result.output()).toContain("direct write")
  expect(capture.size).toBe(0)
})

test("CliRenderer split-footer repaints footer frame with no pending commits", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "footer-only" }))

  await result.renderOnce()

  expect(result.output()).toContain("footer-only")
  expect(result.externalOutput.take()).toEqual([])
  expect(renderer.getNativeStats().nativeFrameCount).toBe(1)
})

test("CliRenderer split-footer forces one repaint for the complete pending batch", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "forced-footer" }))
  // Pinned: new rows scroll above the footer, which is not drawn again.
  result.stdout.write("1\n2\n3\n4\n5\n")
  await result.renderOnce()
  result.writes.length = 0
  result.stdout.write("pinned\n")
  await result.renderOnce()
  expect(result.output()).toContain("pinned")
  expect(result.output()).not.toContain("forced-footer")

  // Resume forces a full repaint: one frame writes both rows, then the whole footer.
  await renderer.suspend()
  result.stdout.write("line-1\nline-2\n")
  await renderer.resume()
  result.writes.length = 0
  await result.renderOnce()
  const output = result.output()
  expect(output.match(/line-\d/g)).toEqual(["line-1", "line-2"])
  expect(output.indexOf("forced-footer")).toBeGreaterThan(output.indexOf("line-2"))
  expect(output.match(/\x1b\[\?2026h/g)).toHaveLength(1)
})

test("CliRenderer split-footer starts in settling phase and then pins as output grows", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(2)

  // Settling: each row moves the footer down one row.
  for (const [line, row] of [
    ["a", 3],
    ["b", 4],
    ["c", 5],
  ] as const) {
    result.writes.length = 0
    result.stdout.write(`${line}\n`)
    await result.renderOnce()
    expect(rowOf(result.output(), "[footer]")).toBe(row)
  }

  result.writes.length = 0
  for (let i = 0; i < 8; i++) {
    result.stdout.write(`line-${i}\n`)
    await result.renderOnce()
  }

  // Pinned to the bottom: rows go to the row above the footer.
  expect(rowOf(result.output(), "[footer]")).toBe(7)
  expect(rowOf(result.output(), "line-7")).toBe(6)
})

test("CliRenderer split-footer footerHeight changes coalesce and defer settling cleanup to the next native frame", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  renderer.root.add(new TextRenderable(renderer, { content: "settling-footer" }))
  await result.renderOnce()
  result.writes.length = 0

  renderer.footerHeight = 8
  renderer.footerHeight = 3

  expect(result.output()).toBe("")

  await result.renderOnce()

  expect(rowOf(result.output(), "settling-footer")).toBe(2)
  expect(renderer.getNativeStats().nativeFrameCount).toBe(2)
  expect(renderer.height).toBe(3)
  result.writes.length = 0
  await result.renderOnce()
  expect(result.output()).toBe("")
})

test("CliRenderer split-footer grow then shrink back before frame keeps grown top line", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))

  result.stdout.write("a\n")
  await result.renderOnce()
  result.stdout.write("b\n")
  await result.renderOnce()

  expect(rowOf(result.output(), "[footer]")).toBe(4)
  result.writes.length = 0

  renderer.footerHeight = 8
  renderer.footerHeight = 4

  await result.renderOnce()

  expect(rowOf(result.output(), "[footer]")).toBe(3)
})

test("CliRenderer split-footer pinned footerHeight shrink defers clear-stale-row cleanup to the next native frame", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))

  for (let i = 0; i < 12; i += 1) {
    result.stdout.write(`line-${i}\n`)
    await result.renderOnce()
  }

  expect(rowOf(result.output(), "[footer]")).toBe(7)

  result.writes.length = 0

  renderer.footerHeight = 3

  expect(result.output()).toBe("")

  await result.renderOnce()

  expect(result.output()).toContain("\x1b[10;1H\x1b[2K")
  expect(rowOf(result.output(), "[footer]")).toBe(7)
  result.writes.length = 0
  await result.renderOnce()
  expect(result.output()).toBe("")
})

test("CliRenderer split-footer reuses the reserved gap when reopening the footer before new output arrives", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))

  for (let i = 0; i < 12; i += 1) {
    result.stdout.write(`line-${i}\n`)
    await result.renderOnce()
  }

  expect(rowOf(result.output(), "[footer]")).toBe(7)
  result.writes.length = 0

  renderer.footerHeight = 8
  expect(result.output()).toBe("")

  await result.renderOnce()
  // The native transition keeps the 4 rows it scrolls off, also in a terminal that grew unseen.
  expect([10, 12, 10_001].map((rows) => scrollbackRows(result.output(), rows))).toEqual([4, 4, 4])
  expect(rowOf(result.output(), "[footer]")).toBe(3)

  // Shrinking back clears the stale rows and keeps the footer top: the gap stays reserved.
  result.writes.length = 0
  renderer.footerHeight = 4
  await result.renderOnce()
  for (const row of [7, 8, 9, 10]) expect(result.output()).toContain(`\x1b[${row};1H\x1b[2K`)
  expect(rowOf(result.output(), "[footer]")).toBe(3)

  // Growing into the gap scrolls nothing.
  result.writes.length = 0
  renderer.footerHeight = 7
  await result.renderOnce()
  expect(scrollbackRows(result.output(), 10)).toBe(0)
  expect(result.output()).not.toContain("\x1b[2K")
  expect(rowOf(result.output(), "[footer]")).toBe(3)
})

test.each([
  ["shrink clears stale rows without reverse scrolling", 10, 3, `${ANSI.moveCursor(7, 1)}\x1b[2K`],
  ["growth by 4000 rows feeds every line", 4100, 4004, `\x1b[65535H${"\n".repeat(4000)}`],
  ["growth past one screen packet scrolls every row", 4100, 4096, `\x1b[65535H${"\n".repeat(4000)}\x1b[92S`],
] as const)("CliRenderer split-footer passthrough footerHeight %s", async (_name, height, footerHeight, output) => {
  const result = await createTestRenderer({
    width: 40,
    height,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  renderer.footerHeight = footerHeight
  await renderer.nativeScene!.driver.idle()
  expect(renderer.footerHeight).toBe(footerHeight)
  expect(result.output()).toBe(output)
})

// The scrub clears from the visible footer top: the settling origin, a deferred transition's source, or, after a
// width shrink, a band that covers rows the terminal may have reflowed.
test.each([
  ["a width shrink while settling", [80, 24, 6], 0, null, [44, 22], 2],
  ["a width shrink from a mid-settling origin", [80, 24, 6], 4, null, [44, 24], 6],
  ["a width shrink when pinned", [80, 24, 6], 20, null, [44, 24], 12],
  ["a width shrink with a deferred footer shrink", [40, 10, 4], 0, 3, [20, 10], 2],
  ["a width and height change with a deferred footer shrink", [40, 10, 4], 0, 3, [20, 12], 2],
  ["a height change with a deferred footer shrink", [40, 10, 4], 0, 3, [40, 12], 2],
] as const)(
  "CliRenderer split-footer resize scrub after %s",
  async (_name, [width, height, footerHeight], rows, nextFooterHeight, [nextWidth, nextHeight], clearStart) => {
    const result = await createTestRenderer({
      width,
      height,
      screenMode: "split-footer",
      footerHeight,
      externalOutputMode: "capture-stdout",
      consoleMode: "disabled",
    })
    renderer = result.renderer
    for (let row = 0; row < rows; row++) {
      result.stdout.write(`line-${row}\n`)
      await result.renderOnce()
    }
    result.writes.length = 0
    // A footer shrink waits for the next frame.
    if (nextFooterHeight !== null) renderer.footerHeight = nextFooterHeight
    expect(result.output()).toBe("")

    result.resize(nextWidth, nextHeight)
    await renderer.nativeScene!.driver.idle()

    expect(result.output()).toBe("")
    // The scrub lands inside the next synchronized frame and replaces the deferred row cleanup.
    await result.renderOnce()
    const frame = result.output()
    const scrub = ANSI.moveCursorAndClear(clearStart, 1)
    expect(frame.startsWith("\x1b[?2026h\x1b[?25l" + scrub)).toBe(true)
    expect(frame.endsWith("\x1b[?2026l")).toBe(true)
    expect(frame).not.toContain("\x1b[2K")
  },
)

test("CliRenderer split-footer footerHeight changes do not queue deferred transitions while startup cursor seeding blocks the first frame", async () => {
  const clock = new ManualClock()
  const result = await createTestRenderer({
    startupPending: true,
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
    clock,
  })

  renderer = result.renderer
  await blockSplitStartupCursorSeed(result)
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  renderer.footerHeight = 3

  await renderer.nativeScene!.driver.idle()
  expect(result.output()).toBe("")
  // No cursor report: the seed times out, and the first frame clears no row it never drew.
  clock.advance(120)
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(2)
  expect(result.output()).not.toContain("\x1b[2K")
})

test("CliRenderer entering split capture seeds from current terminal cursor row", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 20,
    screenMode: "main-screen",
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.footerHeight = 6
  renderer.setCursorPosition(1, 4, true)

  renderer.screenMode = "split-footer"
  renderer.externalOutputMode = "capture-stdout"
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  await result.renderOnce()

  expect(rowOf(result.output(), "[footer]")).toBe(5)
})

// true: the way to main-screen passes through the alternate screen, which must not keep the split history parked.
test.each([false, true])("CliRenderer split capture after main-screen frames clears the old footer %p", async (alt) => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))

  await result.renderOnce()

  renderer.externalOutputMode = "passthrough"
  if (alt) renderer.screenMode = "alternate-screen"
  renderer.screenMode = "main-screen"
  await result.renderOnce()
  result.writes.length = 0

  renderer.screenMode = "split-footer"
  renderer.externalOutputMode = "capture-stdout"
  await result.renderOnce()

  // The main-screen frame left rows 7-10 under the old footer; the footer is drawn again from row 2.
  for (const row of [7, 8, 9, 10]) expect(result.output()).toContain(`\x1b[${row};1H\x1b[2K`)
  expect(rowOf(result.output(), "[footer]")).toBe(2)
})

test("CliRenderer accepts startup CPR before the query write callback and setup completion", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    startupCPR: "\x1b[5;1R\x1b[1;2R\x1b[1;3R",
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
  })
  renderer = result.renderer
  expect(renderer.getCursorState()).toMatchObject({ x: 1, y: 5 })
  // The main screen gets no OSC 66 probe, so reports shaped like its answers are not evidence.
  expect(renderer.capabilities).toMatchObject({ explicit_width: false, scaled_text: false })
  renderer.root.add(new TextRenderable(renderer, { content: "FOOTER", height: 1 }))
  await result.renderOnce()
  expect(result.output()).toContain(ANSI.moveCursor(6, 1))
  expect(result.output()).toContain("FOOTER")
})

test("CliRenderer preserves input after a CPR received before managed startup queries are published", async () => {
  const heldQuery = Promise.withResolvers<() => void>()
  const stdout = new Writable({
    write: (_chunk, _encoding, callback) => heldQuery.resolve(callback),
  }) as NodeJS.WriteStream
  const session = new NativeSession(stdout)
  session.write(Buffer.from("\x1b[6n"))
  const result = await createRenderer({
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    clock: new ManualClock(),
    stdout,
    nativeSession: session,
    bufferedOutput: "stdout",
    remote: true,
  })
  renderer = result.renderer
  const keypresses: string[] = []
  renderer.keyInput.on("keypress", (event) => keypresses.push(event.raw))
  const release = await heldQuery.promise
  const setup = renderer.setupTerminal()
  try {
    renderer.stdin.emit("data", Buffer.from("\x1b[7;1Rx"))
    expect(keypresses).toEqual(["x"])
  } finally {
    stdout._write = (_chunk, _encoding, callback) => callback()
    release()
    await setup
  }
})

test("CliRenderer reseeds split startup offset from non-home CPR capability response", async () => {
  const result = await createTestRenderer({
    startupPending: true,
    width: 40,
    height: 20,
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  // A capture round trip from another cursor row queues a move of the footer off row 2.
  renderer.setCursorPosition(1, 9, true)
  renderer.externalOutputMode = "passthrough"
  renderer.externalOutputMode = "capture-stdout"

  const keypresses: string[] = []
  renderer.keyInput.on("keypress", (event) => keypresses.push(event.raw))
  renderer.stdin.emit("data", Buffer.from("\x1b[0;1R"))
  await result.renderOnce()
  expect(result.output()).toBe("")
  renderer.stdin.emit("data", Buffer.from("\x1b[5;1R"))
  await result.renderOnce()
  expect(keypresses).toEqual([])
  // The footer goes below the reported row, and the queued move is dropped: no row is cleared.
  expect(rowOf(result.output(), "[footer]")).toBe(6)
  expect(result.output()).not.toContain("\x1b[2K")
})

test("CliRenderer does not consume standalone CPR replies during capability window", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 20,
    screenMode: "main-screen",
    externalOutputMode: "passthrough",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  const sequences: string[] = []
  renderer.prependInputHandler((sequence) => {
    sequences.push(sequence)
    return false
  })
  renderer.stdin.emit("data", Buffer.from("\x1b[7;11R"))
  expect(sequences).toEqual(["\x1b[7;11R"])
})

test("CliRenderer preserves cursor seed rows when split starts with zero pinned offset", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 12,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))
  await result.renderOnce()
  expect(rowOf(result.output(), "[footer]")).toBe(1)

  renderer.footerHeight = 4
  await result.renderOnce()

  expect(rowOf(result.output(), "[footer]")).toBe(2)
})

test("CliRenderer split-footer commits only unpublished captured output chunks", async () => {
  const result = await createTestRenderer({
    width: 40,
    height: 10,
    screenMode: "split-footer",
    footerHeight: 4,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer

  result.stdout.write("first\n")
  await result.renderOnce()

  result.stdout.write("second\n")
  await result.renderOnce()

  await result.renderOnce()

  expect(result.output().match(/first|second/g)).toEqual(["first", "second"])
  expect(result.externalOutput.take().map(({ text }) => text)).toEqual(["first", "second"])
  expect(renderer.getNativeStats().nativeFrameCount).toBe(3)
})

test("CliRenderer split-footer routes captured output through snapshot native commit path", async () => {
  const result = await createTestRenderer({
    screenMode: "split-footer",
    footerHeight: 6,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[footer]" }))

  result.stdout.write("line-1\nline-2\n")
  await result.renderOnce()

  expect(result.output().match(/line-\d/g)).toEqual(["line-1", "line-2"])
  expect(result.externalOutput.take().map(({ text }) => text)).toEqual(["line-1", "line-2"])
  expect(rowOf(result.output(), "[footer]")).toBe(4)
})

test("CliRenderer split-footer native scrollback tracks wrapped tail state across commits", async () => {
  const result = await createTestRenderer({
    width: 4,
    height: 6,
    screenMode: "split-footer",
    footerHeight: 2,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })

  renderer = result.renderer
  renderer.root.add(new TextRenderable(renderer, { content: "[F]" }))

  // A full row holds the wrap: the footer stays until the next character starts a row.
  result.stdout.write("abcd")
  await result.renderOnce()
  expect(rowOf(result.output(), "[F]")).toBe(2)

  result.writes.length = 0
  result.stdout.write("e")
  await result.renderOnce()

  expect(rowOf(result.output(), "[F]")).toBe(3)
})

test("CliRenderer allows env to force main-screen mode", async () => {
  process.env.OTUI_USE_ALTERNATE_SCREEN = "false"
  clearEnvCache()

  const result = await createTestRenderer({
    screenMode: "alternate-screen",
  })

  renderer = result.renderer

  expect(renderer.screenMode).toBe("main-screen")
})

test("CliRenderer allows env to force alternate-screen mode", async () => {
  process.env.OTUI_USE_ALTERNATE_SCREEN = "true"
  clearEnvCache()

  const result = await createTestRenderer({
    screenMode: "main-screen",
  })

  renderer = result.renderer

  expect(renderer.screenMode).toBe("alternate-screen")
})

test("CliRenderer allows env to force passthrough stdout", async () => {
  process.env.OTUI_OVERRIDE_STDOUT = "false"
  clearEnvCache()

  const result = await createTestRenderer({
    screenMode: "split-footer",
    externalOutputMode: "capture-stdout",
  })

  renderer = result.renderer

  expect(renderer.externalOutputMode).toBe("passthrough")
})

test("CliRenderer allows env to force captured stdout in split-footer", async () => {
  process.env.OTUI_OVERRIDE_STDOUT = "true"
  clearEnvCache()

  const result = await createTestRenderer({
    screenMode: "split-footer",
    externalOutputMode: "passthrough",
  })

  renderer = result.renderer

  expect(renderer.externalOutputMode).toBe("capture-stdout")
})
