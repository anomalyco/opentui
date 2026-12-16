import { test, expect, describe, afterEach } from "bun:test"
import { TerminalConsole, ConsolePosition, type ConsoleOptions } from "./console.js"
import { MouseEvent } from "./renderer.js"
import { stringWidth } from "./platform/runtime.js"
import { ManualClock } from "./testing/manual-clock.js"
import { createTestRenderer, type TestRendererSetup } from "./testing/test-renderer.js"

// Each test drives the renderer's console: logs go through the captured global console, mouse events through
// handleMouse, keys through the Kitty keyboard input, and the results are read from the frame and the copy callback.

function mouse(x: number, y: number, type: "down" | "up" | "drag", button = 0): MouseEvent {
  return new MouseEvent(null, { type, button, x, y, modifiers: { shift: false, alt: false, ctrl: false } })
}

let setup: TestRendererSetup | null = null

afterEach(() => {
  setup?.renderer.destroy()
  setup = null
})

async function openConsole(options: Omit<ConsoleOptions, "clock"> = {}, width = 60, height = 12) {
  const clock = new ManualClock()
  const copies: string[] = []
  setup = await createTestRenderer({
    width,
    height,
    clock,
    kittyKeyboard: true,
    consoleMode: "console-overlay",
    consoleOptions: {
      position: ConsolePosition.BOTTOM,
      sizePercent: 100,
      onCopySelection: (text) => copies.push(text),
      ...options,
    },
  })
  const { renderer, renderOnce, captureCharFrame, mockInput } = setup
  const con = renderer.console
  con.clear()
  con.show()
  const frameRows = async () => {
    await renderOnce()
    const { x, y, width, height } = con.bounds
    return captureCharFrame()
      .split("\n")
      .slice(y, y + height)
      .map((row) => row.slice(x, x + width))
  }
  // Press at `from`, drag to `to` and release there, in console cells (row 0 is the title bar).
  const select = (from: [number, number], to: [number, number]) => {
    const { x, y } = con.bounds
    con.handleMouse(mouse(x + from[0], y + from[1], "down"))
    con.handleMouse(mouse(x + to[0], y + to[1], "drag"))
    con.handleMouse(mouse(x + to[0], y + to[1], "up"))
  }
  const copy = () => mockInput.pressKey("c", { ctrl: true, shift: true })
  return { renderer, clock, con, copies, frameRows, select, copy, mockInput }
}

test("console bounds follow position, size percent and resize", async () => {
  const rows: Array<
    [ConsolePosition, number, [number, number], { x: number; y: number; width: number; height: number }]
  > = [
    [ConsolePosition.BOTTOM, 30, [80, 50], { x: 0, y: 35, width: 80, height: 15 }],
    [ConsolePosition.TOP, 40, [100, 50], { x: 0, y: 0, width: 100, height: 20 }],
    [ConsolePosition.LEFT, 30, [100, 50], { x: 0, y: 0, width: 30, height: 50 }],
    [ConsolePosition.RIGHT, 30, [100, 50], { x: 70, y: 0, width: 30, height: 50 }],
    // 5% of 10 rows is under one row; the console keeps one.
    [ConsolePosition.BOTTOM, 5, [100, 10], { x: 0, y: 9, width: 100, height: 1 }],
  ]
  const { renderer } = await openConsole({}, 40, 20)
  for (const [position, sizePercent, [width, height], bounds] of rows) {
    const con = new TerminalConsole(renderer, { position, sizePercent })
    try {
      // A new console takes the renderer's size.
      const initial = con.bounds
      con.resize(40, 20)
      expect(con.bounds).toEqual(initial)
      con.resize(width, height)
      expect(con.bounds).toEqual(bounds)
    } finally {
      con.destroy()
    }
  }
})

// Each encoding of plus and minus (keypad, plus with shift, Kitty forms) resizes the console as the plain key does.
test("each encoding of plus and minus resizes the console like the plain key", async () => {
  const { renderer, con } = await openConsole({ sizePercent: 30 }, 20, 40)
  const step = (key: string) => {
    const height = con.bounds.height
    renderer.stdin.emit("data", Buffer.from(key))
    return con.bounds.height - height
  }
  const plainKeys = { "61;2": "+", "43": "+", "43;2": "+", "43:43;2": "+", "57413": "+", "45": "-", "57412": "-" }
  expect(step("+")).toBeGreaterThan(0)
  for (const [code, plain] of Object.entries(plainKeys))
    expect([code, step(`\x1b[${code}u`)]).toEqual([code, step(plain)])
})

describe("selection and copy", () => {
  test("a drag copies the cells between press and release, in either direction", async () => {
    const { copies, frameRows, select, copy } = await openConsole()
    console.log("Hello World Test")
    console.log("Second Line")
    console.log("Third Line")
    const rows = await frameRows()
    const at = (row: number, text: string) => rows[row]!.indexOf(text)

    select([at(1, "Hello"), 1], [at(1, "Hello") + 5, 1])
    copy()
    select([at(1, "World") + 5, 1], [at(1, "World"), 1])
    copy()
    // Across rows: the rest of the first row, whole middle rows, the start of the last row.
    select([at(1, "World"), 1], [at(3, "Line"), 3])
    copy()

    const text = (row: number) => rows[row]!.slice(1).trimEnd()
    expect(copies).toEqual([
      "Hello",
      "World",
      [text(1).slice(at(1, "World") - 1), text(2), text(3).slice(0, at(3, "Line") - 1)].join("\n"),
    ])
  })

  test("copied text keeps the indent of continuation lines and skips rows past the last line", async () => {
    const { copies, select, copy } = await openConsole()
    console.log("Parent\nChild")

    select([1, 2], [8, 2])
    copy()
    select([1, 1], [1, 6])
    copy()

    expect(copies[0]).toBe("  Child")
    expect(copies[1]).toMatch(/^\[\d\d:\d\d:\d\d\] \[LOG\] Parent\n  Child$/)
  })

  test("the copy button copies the selection once", async () => {
    const { copies, frameRows, select, con } = await openConsole()
    console.log("Hello World")
    const rows = await frameRows()
    const button = rows[0]!.indexOf("[Copy (ctrl+shift+c)]")
    expect(button).toBeGreaterThan(0)
    const click = () => con.handleMouse(mouse(con.bounds.x + button, con.bounds.y, "down"))

    click()
    expect(copies).toEqual([])
    const start = rows[1]!.indexOf("Hello")
    select([start, 1], [start + 5, 1])
    click()
    click()
    expect(copies).toEqual(["Hello"])
  })

  test("Ctrl+Shift+C copies once; a base-layout C and custom bindings copy too; a blurred console ignores keys", async () => {
    const { renderer, con, copies, frameRows, select, copy, mockInput } = await openConsole({
      keyBindings: [{ name: "y", ctrl: true, action: "copy-selection" }],
    })
    console.log("Test")
    const start = (await frameRows())[1]!.indexOf("Test")
    const selectTest = () => select([start, 1], [start + 4, 1])

    copy()
    selectTest()
    copy()
    copy()
    selectTest()
    // Ctrl+Shift+ㅊ on a Korean layout, with C as its base-layout key.
    renderer.stdin.emit("data", Buffer.from("\x1b[12618::99;6u"))
    selectTest()
    mockInput.pressKey("y", { ctrl: true })
    selectTest()
    con.blur()
    copy()

    expect(copies).toEqual(["Test", "Test", "Test"])
  })

  test("the copy button label shows the last copy binding", async () => {
    const { con, frameRows } = await openConsole()
    expect((await frameRows())[0]).toContain("[Copy (ctrl+shift+c)]")

    con.keyBindings = [{ name: "y", ctrl: true, action: "copy-selection" }]

    const title = (await frameRows())[0]
    expect(title).toContain("[Copy (ctrl+y)]")
    expect(title).not.toContain("ctrl+shift+c")
  })

  test("a selection ends at release; a later press starts a new one", async () => {
    const { con, copies, frameRows, select, copy } = await openConsole()
    console.log("Hello World")
    const start = (await frameRows())[1]!.indexOf("Hello")

    select([start, 1], [start + 5, 1])
    con.handleMouse(mouse(con.bounds.x + start + 11, con.bounds.y + 1, "drag"))
    copy()
    select([start, 1], [start + 5, 1])
    con.handleMouse(mouse(con.bounds.x + start, con.bounds.y + 1, "down"))
    copy()

    expect(copies).toEqual(["Hello"])
  })

  test("only a left press inside the console starts a selection", async () => {
    const { con, copies, frameRows, copy } = await openConsole({ sizePercent: 50 })
    console.log("Test")
    const start = (await frameRows())[1]!.indexOf("Test")
    const { x, y } = con.bounds

    expect(con.handleMouse(mouse(0, 0, "down"))).toBe(false)
    expect(con.handleMouse(mouse(x + start, y + 1, "down", 2))).toBe(true)
    con.handleMouse(mouse(x + start + 4, y + 1, "drag", 2))
    con.handleMouse(mouse(x + start + 4, y + 1, "up", 2))
    copy()

    expect(copies).toEqual([])
  })

  test("without a copy callback the selection stays until one is set", async () => {
    const { con, copies, frameRows, select, copy } = await openConsole({ onCopySelection: undefined })
    console.log("Test")
    const start = (await frameRows())[1]!.indexOf("Test")
    select([start, 1], [start + 4, 1])

    expect(() => copy()).not.toThrow()
    con.onCopySelection = (text) => copies.push(text)
    copy()

    expect(copies).toEqual(["Test"])
  })
})

describe("auto-scroll during selection", () => {
  // 50 logs in an 11-row log area: the console opens at the bottom, showing Line 39 to Line 49.
  async function openScrolled() {
    const opened = await openConsole()
    for (let i = 0; i < 50; i++) console.log(`Line ${i}`)
    const top = async () => Number((await opened.frameRows())[1]!.match(/Line (\d+)/)![1])
    const drag = (row: number) =>
      opened.con.handleMouse(mouse(opened.con.bounds.x + 1, opened.con.bounds.y + row, "drag"))
    const release = (row: number) =>
      opened.con.handleMouse(mouse(opened.con.bounds.x + 1, opened.con.bounds.y + row, "up"))
    const press = (row: number) =>
      opened.con.handleMouse(mouse(opened.con.bounds.x + 1, opened.con.bounds.y + row, "down"))
    return { ...opened, top, press, drag, release }
  }

  test("dragging at the top edge scrolls up until release", async () => {
    const { clock, top, press, drag, release } = await openScrolled()
    expect(await top()).toBe(39)

    press(5)
    drag(1)
    clock.advance(100)
    expect(await top()).toBe(37)

    // It stops at the first line.
    clock.advance(5000)
    expect(await top()).toBe(0)

    release(1)
    clock.advance(100)
    expect(await top()).toBe(0)
  })

  test("dragging at the bottom edge scrolls down until release", async () => {
    const { clock, top, press, drag, release, mockInput } = await openScrolled()
    mockInput.pressKey("ARROW_UP", { shift: true })
    expect(await top()).toBe(0)

    press(5)
    drag(11)
    clock.advance(100)
    expect(await top()).toBe(2)

    release(11)
    clock.advance(100)
    expect(await top()).toBe(2)
  })

  test("auto-scroll stops when the drag leaves the edge or the console hides", async () => {
    const { con, clock, top, press, drag } = await openScrolled()

    press(5)
    drag(1)
    drag(5)
    clock.advance(100)
    expect(await top()).toBe(39)

    drag(1)
    con.hide()
    con.show()
    expect(await top()).toBe(39)
    clock.advance(100)
    expect(await top()).toBe(39)
  })

  test("the selection follows the auto-scroll", async () => {
    const { clock, copies, copy, press, drag } = await openScrolled()

    press(5)
    drag(1)
    clock.advance(100)
    // Copy while the button is still down: only the auto-scroll moved the selection's end.
    copy()

    // From Line 37 at the top row down to the press on Line 43: six whole rows and none of the pressed one.
    const lines = copies[0]!.split("\n")
    expect(lines.map((line) => line.match(/Line (\d+)/)?.[1])).toEqual(["37", "38", "39", "40", "41", "42", undefined])
    expect(lines[6]).toBe("")
  })
})

describe("log wrapping", () => {
  // Copying every row from the first to past the last returns the display lines, continuation lines indented.
  async function displayLines(opened: Awaited<ReturnType<typeof openConsole>>) {
    const { con, copies, copy } = opened
    const { x, y, height } = con.bounds
    con.handleMouse(mouse(x, y + 1, "down"))
    con.handleMouse(mouse(x, y + height - 1, "up"))
    copy()
    const lines = copies.pop()!.split("\n")
    lines.slice(1).forEach((line) => expect(line.startsWith("  ")).toBe(true))
    return lines.map((line, index) => (index === 0 ? line : line.slice(2)))
  }

  test("formats like console.log and escapes control characters except newlines and tabs", async () => {
    const opened = await openConsole({}, 80, 64)
    console.log("a\x1b[31mb\r\n\nc\t\td\x00\x7f\x9b")

    const lines = await displayLines(opened)
    expect(lines[0]).toMatch(/^\[\d\d:\d\d:\d\d\] \[LOG\] a\\x1b\[31mb$/)
    expect(lines.slice(1)).toEqual(["", "c    d\\x00\\x7f\\x9b"])

    opened.con.clear()
    for (const method of ["info", "warn", "error", "debug"] as const) {
      console[method]("%s=%d %j %%", "x", 5, { a: 1 }, { a: { b: { c: { d: 1 } } } })
    }
    const rows = (await opened.frameRows()).slice(1, 5)
    expect(rows.map((row) => row.match(/\[[A-Z]+\] .*/)![0].trimEnd())).toEqual(
      ["INFO", "WARN", "ERROR", "DEBUG"].map((level) => `[${level}] x=5 {"a":1} % { a: { b: { c: [Object] } } }`),
    )
  })

  test("wraps by display cells at grapheme boundaries without dropping text at every width", async () => {
    const graphemes = (text: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)]
    const error = new Error("boom")
    error.stack = "at boom"
    const samples: unknown[] = [
      "hello world",
      "表示幅のテスト",
      "e\u0301".repeat(6),
      "👩‍🚀 crew 👩‍🚀",
      "short\nsecond line is longer",
      error,
    ]
    const opened = await openConsole({}, 12, 64)
    // Each entry's display lines on a console wide enough not to wrap: one per line of its formatted text.
    const unwrapped = new Map<unknown, string>()
    opened.con.resize(200, 64)
    for (const arg of samples) {
      opened.con.clear()
      console.log(arg)
      unwrapped.set(arg, (await displayLines(opened)).join("").slice(17))
    }
    for (let width = 1; width <= 12; width++) {
      opened.con.resize(width, 64)
      for (const arg of samples) {
        opened.con.clear()
        console.log(arg)
        const lines = await displayLines(opened)

        expect(lines.join("")).toMatch(/^\[\d\d:\d\d:\d\d\] \[LOG\] /)
        expect(lines.join("").slice(17)).toBe(unwrapped.get(arg)!)
        expect(lines.every((line) => line.length > 0)).toBe(true)
        for (const [index, line] of lines.entries()) {
          const budget = Math.max(1, width - 1 - (index > 0 ? 2 : 0))
          if (graphemes(line).length > 1) expect(stringWidth(line)).toBeLessThanOrEqual(budget)
        }
      }
    }
  })
})
