import { test, expect, beforeEach, afterEach, spyOn } from "bun:test"
import tty from "node:tty"
import { createTestRenderer, type TestRenderer, type MockInput, type MockMouse } from "../testing/test-renderer.js"
import { ManualClock } from "../testing/manual-clock.js"
import { CliRenderEvents, createCliRenderer, RendererControlState } from "../renderer.js"
import { Renderable } from "../Renderable.js"
import { TextRenderable } from "../renderables/Text.js"
import { createTestStdin, RecordingWriteStream } from "../testing/test-streams.js"

class TestRenderable extends Renderable {
  constructor(renderer: TestRenderer, options: any) {
    super(renderer, options)
  }
}

let renderer: TestRenderer
let mockInput: MockInput
let mockMouse: MockMouse
let renderOnce: () => Promise<void>
let captureCharFrame: () => string

beforeEach(async () => {
  ;({ renderer, mockInput, mockMouse, renderOnce, captureCharFrame } = await createTestRenderer({}))
  await renderer.setupTerminal()
})

afterEach(async () => {
  renderer.destroy()
  await renderer.closed
})

type ControlStep = "start" | "pause" | "stop" | "auto" | "live" | "drop" | "raf" | "cancelRaf" | "suspend" | "resume"

const IDLE = RendererControlState.IDLE
const AUTO = RendererControlState.AUTO_STARTED
const STARTED = RendererControlState.EXPLICIT_STARTED
const PAUSED = RendererControlState.EXPLICIT_PAUSED
const STOPPED = RendererControlState.EXPLICIT_STOPPED
const SUSPENDED = RendererControlState.EXPLICIT_SUSPENDED

// Each row runs its steps from a set-up IDLE renderer and checks the final control state.
const controlCases: Array<[steps: ControlStep[], state: RendererControlState, running: boolean, live?: number]> = [
  [[], IDLE, false],
  [["start"], STARTED, true],
  [["start", "pause"], PAUSED, false],
  [["start", "stop"], STOPPED, false],
  [["start", "auto"], AUTO, true],
  [["auto"], IDLE, false],
  [["live"], AUTO, true, 1],
  [["live", "drop"], IDLE, false],
  [["start", "live", "drop"], STARTED, true],
  [["start", "suspend"], SUSPENDED, false],
  [["suspend", "resume"], IDLE, false],
  [["start", "suspend", "resume"], STARTED, true],
  [["start", "pause", "suspend", "resume"], PAUSED, false],
  [["live", "suspend", "resume"], AUTO, true, 1],
  [["start", "pause", "start"], STARTED, true],
  [["start", "suspend", "resume", "auto"], AUTO, true],
  [["start", "pause", "start", "suspend", "resume", "auto", "stop"], STOPPED, false],
  [["start", "suspend", "resume", "suspend", "resume", "pause", "suspend", "resume"], PAUSED, false],
  // Live owners added or removed while suspended decide whether resume restarts automatic rendering.
  [["raf", "suspend", "cancelRaf", "resume"], IDLE, false],
  [["start", "raf", "suspend", "cancelRaf", "resume"], STARTED, true],
  [["start", "auto", "suspend", "resume"], AUTO, true],
  [["raf", "suspend", "cancelRaf", "live", "resume"], AUTO, true, 1],
  [["suspend", "live", "resume"], AUTO, true, 1],
  [["suspend", "live", "drop", "resume"], IDLE, false],
]

for (const [steps, state, running, live = 0] of controlCases) {
  test(`control steps [${steps.join(", ")}] end ${state}`, async () => {
    let frame = -1
    for (const step of steps) {
      if (step === "raf") frame = renderer.requestAnimationFrame(() => {})
      else if (step === "cancelRaf") renderer.cancelAnimationFrame(frame)
      else if (step === "live") renderer.requestLive()
      else if (step === "drop") renderer.dropLive()
      else await renderer[step]()
    }
    const suspended = state === SUSPENDED
    expect({
      state: renderer.controlState,
      running: renderer.isRunning,
      live: renderer.liveRequestCount,
      mouse: renderer.useMouse,
    }).toEqual({ state, running, live, mouse: !suspended })
  })
}

test("dropping the last live owner keeps a pending render", async () => {
  const text = new TextRenderable(renderer, { content: "before" })
  renderer.root.add(text)
  await renderOnce()
  renderer.requestLive()
  text.content = "after"
  renderer.dropLive()
  expect(renderer.isRunning).toBe(false)
  await renderer.idle()
  expect(captureCharFrame()).toContain("after")
})

for (const screenMode of ["main-screen", "alternate-screen"] as const) {
  test(`resume() forces the next ${screenMode} render to fully repaint`, async () => {
    renderer.destroy()
    await renderer.closed
    const stdout = new RecordingWriteStream()
    ;({ renderer, mockInput, mockMouse, renderOnce } = await createTestRenderer({
      screenMode,
      stdout: stdout as unknown as NodeJS.WriteStream,
      bufferedOutput: "stdout",
    }))
    await renderer.setupTerminal()
    renderer.root.add(new TextRenderable(renderer, { content: "resume repaint" }))
    await renderOnce()

    renderer.start()
    await renderer.suspend()
    stdout.clear()

    await renderer.resume()
    await renderOnce()
    renderer.pause()
    await renderer.idle()

    expect(stdout.text()).toContain("resume repaint")
    stdout.clear()
    await renderOnce()
    expect(stdout.text()).not.toContain("resume repaint")
  })
}

// A stopped job gets no SIGWINCH: its shell owns the terminal meanwhile, and `fg` sends only SIGCONT. The runtime's
// cached stdout size is stale until `_refreshSize()` reads the terminal again. Each row: the terminal's size at resume,
// a size the app asked for while suspended, and the size the resumed frame has.
const stoppedResizes: Array<[columns: number, rows: number, requested: [number, number] | null, w: number, h: number]> =
  [
    [100, 24, null, 100, 24],
    [80, 10, null, 80, 10],
    [0, 0, null, 80, 24],
    [80, 24, [71, 19], 71, 19],
    // A size the Session rejects is reported and dropped, as a live resize is.
    [80, 24, [0, 0], 80, 24],
  ]
// Piped: a wrapper pipes process stdout, which then has no size, and the terminal stays on stdin; sizes are the same.
for (const [piped, [columns, rows, requested, width, height]] of [false, true].flatMap((piped) =>
  stoppedResizes.map((row) => [piped, row] as const),
)) {
  test(`${piped ? "piped " : ""}resume() with the terminal at ${columns}x${rows} after ${requested ?? "no"} request renders at ${width}x${height}`, async () => {
    renderer.destroy()
    await renderer.closed
    const stdout = process.stdout
    const keys = ["columns", "rows", "_refreshSize"]
    const saved = keys.map((key) => Object.getOwnPropertyDescriptor(stdout, key))
    const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY")
    const terminal = { columns: 80, rows: 24 }
    Object.defineProperties(stdout, {
      columns: { configurable: true, writable: true, value: piped ? undefined : 80 },
      rows: { configurable: true, writable: true, value: piped ? undefined : 24 },
      _refreshSize: { configurable: true, value: () => piped || Object.assign(stdout, terminal) },
    })
    Object.defineProperty(process.stdin, "isTTY", { configurable: true, value: piped || process.stdin.isTTY })
    // As Node: fd 0 opens as a TTY only while stdin is one and the terminal has not hung up.
    let hungUp = false
    const fd0 = spyOn(tty, "WriteStream").mockImplementation((() => {
      if (hungUp || !process.stdin.isTTY) throw new Error("uv_tty_init returned EINVAL")
      return { ...terminal, destroy() {} }
    }) as never)
    try {
      const clock = new ManualClock()
      const stdin = createTestStdin()
      const config = {
        stdin,
        stdout,
        width: 40,
        height: 12,
        clock,
        bufferedOutput: "memory",
        consoleMode: "disabled",
      } as const
      renderer = await createCliRenderer(config)
      // Startup takes the terminal's size, not the 40x12 fallback.
      expect([renderer.width, renderer.height]).toEqual([80, 24])
      await renderer.suspend()
      Object.assign(terminal, { columns, rows })
      if (requested) renderer.requestResize(...requested)
      await renderer.resume()
      await (renderer as unknown as { loop(force: boolean): Promise<void> }).loop(true)
      const frame = renderer.currentRenderBuffer
      expect([renderer.width, renderer.height, frame.width, frame.height]).toEqual([width, height, width, height])
      // The consumed request leaves nothing behind: asking again for the same size paints nothing.
      const frames = renderer.getStats().nativeFrameCount
      renderer.requestResize(width, height)
      clock.advance(200)
      await renderer.idle()
      expect(renderer.getStats().nativeFrameCount).toBe(frames)
      // A resize signal takes the terminal's size too.
      Object.assign(piped ? terminal : stdout, { columns: 90, rows: 30 })
      process.emit("SIGWINCH")
      clock.advance(200)
      await renderer.idle()
      expect([renderer.width, renderer.height]).toEqual([90, 30])
      // One with the size unchanged stands for a change and its return, merged: it repaints.
      const settled = renderer.getStats().nativeFrameCount
      process.emit("SIGWINCH")
      clock.advance(200)
      await renderer.idle()
      expect(renderer.getStats().nativeFrameCount).toBe(settled + 1)
      // A resize signal after a hangup keeps the size and throws nothing.
      hungUp = true
      process.emit("SIGWINCH")
    } finally {
      fd0.mockRestore()
      Object.defineProperty(process.stdin, "isTTY", stdinTTY ?? { configurable: true, value: undefined })
      renderer.destroy()
      await renderer.closed
      keys.forEach((key, i) => (saved[i] ? Object.defineProperty(stdout, key, saved[i]!) : delete (stdout as any)[key]))
    }
  })
}

test("requestRender() does not trigger when renderer is suspended", async () => {
  renderer.start()
  await renderer.suspend()
  const frames = renderer.getStats().nativeFrameCount

  renderer.requestRender()
  await renderer.idle()
  expect(renderer.getStats().nativeFrameCount).toBe(frames)
})

test("requestRender() does trigger when renderer is paused", async () => {
  renderer.destroy()
  await renderer.closed
  const clock = new ManualClock()
  ;({ renderer, mockInput, mockMouse, renderOnce } = await createTestRenderer({ clock }))

  renderer.start()
  renderer.pause()
  await renderer.idle()

  const frames = renderer.getStats().nativeFrameCount

  renderer.requestRender()
  clock.advance(20)
  await renderer.idle()

  expect(renderer.getStats().nativeFrameCount).toBe(frames + 1)
})

test("keyboard input is suspended when renderer is suspended", async () => {
  renderer.start()

  let keyEventReceived = false
  const onKeypress = () => {
    keyEventReceived = true
  }
  renderer.keyInput.on("keypress", onKeypress)

  mockInput.pressKey("a")
  expect(keyEventReceived).toBe(true)

  keyEventReceived = false
  await renderer.suspend()

  mockInput.pressKey("b")
  expect(keyEventReceived).toBe(false)
  await renderer.resume()
  mockInput.pressKey("c")
  expect(keyEventReceived).toBe(true)
  renderer.keyInput.off("keypress", onKeypress)
})

test("mouse input is suspended when renderer is suspended", async () => {
  renderer.start()

  const testRenderable = new TestRenderable(renderer, {
    x: 0,
    y: 0,
    width: renderer.width,
    height: renderer.height,
  })
  renderer.root.add(testRenderable)
  await renderOnce()

  let mouseEventReceived = false
  testRenderable.onMouse = () => {
    mouseEventReceived = true
  }

  await mockMouse.click(0, 0)
  expect(mouseEventReceived).toBe(true)

  mouseEventReceived = false
  await renderer.suspend()

  await mockMouse.click(0, 0)
  expect(mouseEventReceived).toBe(false)

  await renderer.resume()
  await mockMouse.click(0, 0)
  expect(mouseEventReceived).toBe(true)

  renderer.root.remove(testRenderable)
  testRenderable.destroy()
})

test("paste input is suspended when renderer is suspended", async () => {
  renderer.start()

  let pasteEventReceived = false
  const onPaste = () => {
    pasteEventReceived = true
  }
  renderer.keyInput.on("paste", onPaste)

  mockInput.pasteBracketedText("pasted text")
  expect(pasteEventReceived).toBe(true)

  pasteEventReceived = false
  await renderer.suspend()

  mockInput.pasteBracketedText("pasted text 2")
  expect(pasteEventReceived).toBe(false)

  await renderer.resume()

  mockInput.pasteBracketedText("pasted text 3")
  expect(pasteEventReceived).toBe(true)

  renderer.keyInput.off("paste", onPaste)
})

test("keystrokes received immediately after resume() completes without another yield", async () => {
  renderer.start()

  const received: string[] = []
  const onKeypress = (e: { name: string }) => received.push(e.name)
  renderer.keyInput.on("keypress", onKeypress)

  await renderer.suspend()
  await renderer.resume()
  mockInput.pressKey("a")
  mockInput.pressKey("b")

  expect(received).toEqual(["a", "b"])
  renderer.keyInput.off("keypress", onKeypress)
})

test("keystrokes survive multiple rapid suspend/resume cycles", async () => {
  renderer.start()

  const received: string[] = []
  const onKeypress = (e: { name: string }) => received.push(e.name)
  renderer.keyInput.on("keypress", onKeypress)

  for (let i = 0; i < 5; i++) {
    await renderer.suspend()
    await renderer.resume()
  }
  mockInput.pressKey("a")

  expect(received).toEqual(["a"])
  renderer.keyInput.off("keypress", onKeypress)
})

test("input buffered during suspension is drained on resume", async () => {
  renderer.start()

  const received: string[] = []
  const onKeypress = (e: { name: string }) => received.push(e.name)
  renderer.keyInput.on("keypress", onKeypress)

  await renderer.suspend()
  // Simulate stale input accumulating in stdin's internal buffer during
  // suspension (e.g. from a child process or kernel line buffer).
  // push() writes to the Readable's internal buffer without emitting.
  renderer.stdin.push(Buffer.from("x"))
  await renderer.resume()
  mockInput.pressKey("a")

  // "x" should have been drained — only "a" received
  expect(received).toEqual(["a"])
  renderer.keyInput.off("keypress", onKeypress)
})

test("suspend/resume does not leak stdin listeners", async () => {
  renderer.start()
  const baseline = renderer.stdin.listenerCount("data")

  for (let i = 0; i < 10; i++) {
    await renderer.suspend()
    await renderer.resume()
  }

  expect(renderer.stdin.listenerCount("data")).toBe(baseline)
})

const transitionsDuringFrame = {
  suspend: async (target: TestRenderer) => {
    await target.suspend()
    await target.resume()
  },
  setupTerminal: (target: TestRenderer) => target.setupTerminal(),
}

for (const [transition, run] of Object.entries(transitionsDuringFrame)) {
  test(`a screen mode set during a frame waits for a ${transition} that starts before the frame ends`, async () => {
    renderer.destroy()
    await renderer.closed
    const stdout = new RecordingWriteStream()
    ;({ renderer, renderOnce } = await createTestRenderer({
      screenMode: "main-screen",
      stdout: stdout as unknown as NodeJS.WriteStream,
      bufferedOutput: "stdout",
    }))
    if (transition !== "setupTerminal") await renderer.setupTerminal()
    const errors: unknown[] = []
    renderer.on(CliRenderEvents.RENDER_ERROR, ({ error }) => errors.push(error))
    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    renderer.setFrameCallback(async () => {
      entered.resolve()
      await gate.promise
    })
    const frame = renderOnce()
    await entered.promise
    renderer.screenMode = "alternate-screen"
    stdout.clear()
    const transitioned = run(renderer)
    gate.resolve()

    await frame
    await transitioned
    await renderOnce()

    expect({ mode: renderer.screenMode, errors }).toEqual({ mode: "alternate-screen", errors: [] })
    expect(stdout.text()).toContain("\x1b[?1049h")
  })
}

// Terminal mode changes and transitions are refused while another transition or a suspension owns the terminal.
const refusedDuringTransitions: Array<[name: string, act: (target: TestRenderer) => Promise<unknown>, error: string]> =
  [
    [
      "suspend() before setup",
      async () => {
        const fresh = await createTestRenderer({})
        try {
          return fresh.renderer.suspend()
        } finally {
          await fresh.dispose()
        }
      },
      "requires completed terminal setup",
    ],
    ["resume() while running", async (target) => target.resume(), "requires completed suspension"],
    ["a second suspend()", async (target) => (void target.suspend(), target.suspend()), "no pending transition"],
    ["useMouse while suspended", async (target) => (await target.suspend(), (target.useMouse = false)), "mouse modes"],
    [
      "Kitty flags while suspended",
      async (target) => (await target.suspend(), target.enableKittyKeyboard(1)),
      "Kitty modes",
    ],
    [
      "disabling Kitty while suspended",
      async (target) => (await target.suspend(), target.disableKittyKeyboard()),
      "Kitty modes",
    ],
    ["Kitty flags out of range", async (target) => target.enableKittyKeyboard(32), "0..31"],
    [
      "a screen mode during suspend()",
      async (target) => (void target.suspend(), (target.screenMode = "alternate-screen")),
      "during a terminal transition",
    ],
  ]

for (const [name, act, error] of refusedDuringTransitions) {
  test(`${name} throws`, async () => {
    await expect(act(renderer)).rejects.toThrow(error)
    await renderer.idle()
  })
}
