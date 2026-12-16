import { test, expect, afterEach, spyOn } from "bun:test"
import { Writable } from "stream"
import { setImmediate } from "node:timers/promises"
import { constants } from "node:os"
import {
  createCliRenderer as createRenderer,
  CliRenderer,
  CliRenderEvents,
  type CliRendererConfig,
} from "../renderer.js"
import { NativeSession } from "../NativeSession.js"
import { BoxRenderable } from "../renderables/Box.js"
import { CodeRenderable } from "../renderables/Code.js"
import { ImageRenderable } from "../renderables/Image.js"
import { MarkdownRenderable } from "../renderables/Markdown.js"
import { TextRenderable } from "../renderables/Text.js"
import { TextareaRenderable } from "../renderables/Textarea.js"
import { TextTableRenderable } from "../renderables/TextTable.js"
import { fg, link, t } from "../lib/styled-text.js"
import { RGBA } from "../lib/RGBA.js"
import { Selection } from "../lib/selection.js"
import { SyntaxStyle } from "../syntax-style.js"
import { forceRenderStatus, holdOutputIdle, serviceReadyFrames, settleUntil } from "../testing/harness.js"
import { ManualClock } from "../testing/manual-clock.js"
import { createTestStdin, RecordingWriteStream } from "../testing/test-streams.js"
import { NativeSessionRenderStatus } from "../zig.js"

const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==",
    "base64",
  ),
)

type CollectingStdout = RecordingWriteStream & NodeJS.WriteStream

function createCollectingStdout(columns = 80, rows = 24): CollectingStdout {
  return new RecordingWriteStream(columns, rows) as CollectingStdout
}

const outputRenderers = new WeakMap<NodeJS.WritableStream, CliRenderer>()
const renderers = new Set<CliRenderer>()

async function createCliRenderer(options: CliRendererConfig): Promise<CliRenderer> {
  const renderer = await createRenderer(options)
  renderers.add(renderer)
  if (options.stdout) outputRenderers.set(options.stdout, renderer)
  await renderer.nativeScene?.driver.idle()
  return renderer
}

async function flushWritable(stdout: NodeJS.WritableStream): Promise<void> {
  await outputRenderers.get(stdout)?.nativeScene?.driver.idle()
  return new Promise<void>((resolve, reject) => {
    stdout.write(Buffer.alloc(0), (error) => (error ? reject(error) : resolve()))
  })
}

function countPixelResolutionQueries(stdout: CollectingStdout): number {
  return (
    stdout
      .bytes()
      .toString("binary")
      .match(/\x1b\[14t/g)?.length ?? 0
  )
}

function createPlainStdout(): NodeJS.WriteStream {
  return new Writable({
    write(_c, _e, cb) {
      cb()
    },
  }) as NodeJS.WriteStream
}

function createRetryRenderer(stdoutBacked = false): { renderer: CliRenderer; clock: ManualClock } {
  const clock = new ManualClock()
  const renderer = new CliRenderer(
    createTestStdin(),
    stdoutBacked ? createCollectingStdout() : createPlainStdout(),
    80,
    24,
    {
      consoleMode: "disabled",
      bufferedOutput: stdoutBacked ? undefined : "memory",
      clock,
    },
  )
  clock.runAll()
  destroyFns.push(() => renderer.destroy())
  renderers.add(renderer)
  return { renderer, clock }
}

/** The next native split commit returns `status` without output; later commits run normally. Returns batch sizes. */
function rejectNextSplit(renderer: CliRenderer, status: NativeSessionRenderStatus): number[] {
  const driver = renderer.nativeScene.driver
  const renderSplit = driver.renderSplit
  const batches: number[] = []
  driver.renderSplit = (...args) => {
    batches.push(args[1].length)
    if (batches.length > 1) return renderSplit.apply(driver, args)
    // A returned status consumes the native draft even when the test bypasses encoding.
    renderer.nativeScene.cancelFrame()
    return { status }
  }
  destroyFns.unshift(() => {
    driver.renderSplit = renderSplit
  })
  return batches
}

async function finishRender(renderer: CliRenderer): Promise<void> {
  for (let turn = 0; turn < 64; turn++) {
    await setImmediate()
    if (renderer.getSchedulerState().isRendering) await (renderer as any).loop(true)
    if (!(renderer as any).cancelReadyFrame) return
  }
  throw new Error("Renderer did not finish ready work within 64 host turns")
}

let destroyFns: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const fn of destroyFns) {
    try {
      await fn()
    } catch (e) {
      console.error("cleanup error:", e)
    }
  }
  destroyFns = []
  for (const renderer of renderers) {
    renderer.destroy()
    await renderer.closed
  }
  renderers.clear()
})

// ---- Byte-routing behavior ----

test("non-process stdout: rendered bytes flow to the custom Writable", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
  })
  destroyFns.push(() => renderer.destroy())

  await flushWritable(stdout)

  const received = stdout.bytes()
  expect(received.length).toBeGreaterThan(0)
  // ANSI escape sequences contain ESC (0x1b).
  expect(received.includes(0x1b)).toBe(true)
})

test("late Ghostty capability detection emits OSC 8 for compact Markdown links", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(100, 8)
  const renderer = await createCliRenderer({ stdin, stdout, useMouse: true })
  destroyFns.push(() => renderer.destroy())

  const syntaxStyle = SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
  destroyFns.push(() => syntaxStyle.destroy())

  renderer.root.add(
    new MarkdownRenderable(renderer, {
      content: "| Link |\n| --- |\n| [OpenTUI](https://github.com/anomalyco/opentui) |\n| https://example.com/path |",
      syntaxStyle,
      tableOptions: { style: "columns", widthMode: "content" },
    }),
  )
  await renderer.idle()
  await flushWritable(stdout)

  const initialFrame = new TextDecoder().decode(renderer.currentRenderBuffer.getRealCharBytes(true))
  expect(initialFrame).toContain("OpenTUI (https://github.com/anomalyco/opentui)")
  expect(initialFrame.match(/https:\/\/example\.com\/path/g)).toHaveLength(1)
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b]8;id=")

  stdout.clear()
  stdin.emit("data", Buffer.from("\x1bP>|ghostty 1.1.3\x1b\\"))
  await renderer.idle()
  await flushWritable(stdout)

  const finalFrame = new TextDecoder().decode(renderer.currentRenderBuffer.getRealCharBytes(true))
  const output = stdout.bytes().toString("binary")
  expect(renderer.capabilities?.hyperlinks).toBe(true)
  expect(finalFrame).toContain("OpenTUI")
  expect(finalFrame).not.toContain("github.com/anomalyco/opentui")
  expect(finalFrame.match(/https:\/\/example\.com\/path/g)).toHaveLength(1)
  expect(output).toContain(";https://github.com/anomalyco/opentui\x1b\\")
  expect(output).toContain(";https://example.com/path\x1b\\")
  expect(output).toContain("\x1b]8;;\x1b\\")
})

// OSC 8 carries a target as is, so a control character in it could end the sequence and run another one, here an
// OSC 52 clipboard write. Such a target gets no hyperlink and its text still draws (a Markdown destination with a
// control character is no link at all, as CommonMark says, so its source shows); UTF-8 targets keep theirs.
const injected = "https://example.com/a\x1b]52;c;cHduZWQ=\x07"
const [euro, city] = ["https://example.com/€", "https://pl.wikipedia.org/wiki/Łódź"]
for (const [name, markdown, shown, kept] of [
  [
    "Markdown link",
    `[docs](${injected}) [euro](${euro}) [city](${city})`,
    "[docs](https://example.com/a",
    [euro, city],
  ],
  ["bare URL", `see ${injected} or ${euro}`, "see https://example.com/a", [euro]],
  ["link()", null, "docs euro city", [euro, city]],
] as const) {
  test(`${name} targets with control characters get no OSC 8`, async () => {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(100, 4)
    const renderer = await createCliRenderer({ stdin, stdout })
    const syntaxStyle = SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
    destroyFns.push(() => syntaxStyle.destroy())
    renderer.root.add(
      markdown === null
        ? new TextRenderable(renderer, {
            content: t`${link(injected)("docs")} ${link(euro)("euro")} ${link(city)("city")}`,
          })
        : new MarkdownRenderable(renderer, { content: markdown, syntaxStyle }),
    )
    stdin.emit("data", Buffer.from("\x1bP>|ghostty 1.1.3\x1b\\"))
    const opening = (url: string) => `;${Buffer.from(url).toString("binary")}\x1b\\`
    // Markdown links appear once the highlight worker answers.
    for (let turn = 0; turn < 100 && !stdout.bytes().toString("binary").includes(opening(euro)); turn++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      renderer.requestRender()
      await renderer.idle()
    }
    await flushWritable(stdout)

    const output = stdout.bytes().toString("binary")
    expect(renderer.capabilities?.hyperlinks).toBe(true)
    expect(new TextDecoder().decode(renderer.currentRenderBuffer.getRealCharBytes(true))).toContain(shown)
    expect(output).not.toContain("\x1b]52;")
    for (const url of kept) expect(output).toContain(opening(url))
  })
}

test("unidentified truecolor terminals preserve the visible Markdown link fallback", async () => {
  const previousTerm = process.env.TERM
  const previousColorTerm = process.env.COLORTERM
  process.env.TERM = "xterm-256color"
  process.env.COLORTERM = "truecolor"

  try {
    const stdout = createCollectingStdout(80, 6)
    const renderer = await createCliRenderer({
      stdin: createTestStdin(),
      stdout,
      remote: false,
      forwardEnvKeys: ["TERM", "COLORTERM"],
    })
    destroyFns.push(() => renderer.destroy())

    const syntaxStyle = SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
    destroyFns.push(() => syntaxStyle.destroy())
    renderer.root.add(
      new MarkdownRenderable(renderer, {
        content: "| Link |\n|---|\n| [OpenTUI](https://example.com/docs) |",
        syntaxStyle,
        tableOptions: { style: "columns", widthMode: "content" },
      }),
    )

    await renderer.idle()
    await flushWritable(stdout)

    expect(renderer.capabilities?.rgb).toBe(true)
    expect(renderer.capabilities?.hyperlinks).toBe(false)
    expect(new TextDecoder().decode(renderer.currentRenderBuffer.getRealCharBytes(true))).toContain(
      "OpenTUI (https://example.com/docs)",
    )
    expect(stdout.bytes().toString("binary")).not.toContain("\x1b]8;id=")
  } finally {
    if (previousTerm === undefined) delete process.env.TERM
    else process.env.TERM = previousTerm
    if (previousColorTerm === undefined) delete process.env.COLORTERM
    else process.env.COLORTERM = previousColorTerm
  }
})

test("VS Code receives a wrapped Markdown URL as an OSC 8 hyperlink", async () => {
  const previousTerm = process.env.TERM
  const previousTermProgram = process.env.TERM_PROGRAM
  process.env.TERM = "xterm-256color"
  process.env.TERM_PROGRAM = "vscode"
  const url = "https://example.com/catalog/moparts,2004,dodge,ram+1500,4.7l+v8,1432463,brake+pad"

  try {
    const stdout = createCollectingStdout(32, 8)
    const renderer = await createCliRenderer({
      stdin: createTestStdin(),
      stdout,
      remote: false,
      forwardEnvKeys: ["TERM", "TERM_PROGRAM"],
    })
    destroyFns.push(() => renderer.destroy())

    const syntaxStyle = SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
    destroyFns.push(() => syntaxStyle.destroy())
    renderer.root.add(new MarkdownRenderable(renderer, { content: `See ${url} now.`, syntaxStyle }))

    const frame = () => new TextDecoder().decode(renderer.currentRenderBuffer.getRealCharBytes(true))
    for (let attempt = 0; attempt < 100 && !frame().replace(/\s/g, "").includes(url); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      await renderer.idle()
    }
    await flushWritable(stdout)

    expect(renderer.capabilities?.hyperlinks).toBe(true)
    expect(frame().replace(/\s/g, "")).toContain(url)
    expect(frame()).not.toContain(url)
    expect(stdout.bytes().toString("binary")).toContain(`;${url}\x1b\\`)
  } finally {
    if (previousTerm === undefined) delete process.env.TERM
    else process.env.TERM = previousTerm
    if (previousTermProgram === undefined) delete process.env.TERM_PROGRAM
    else process.env.TERM_PROGRAM = previousTermProgram
  }
})

test("auto images use detected Kitty graphics and delete cleared placements", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  stdout.clear()

  stdin.emit("data", Buffer.from("\x1b_Gi=31337;OK\x1b\\"))
  const image = new ImageRenderable(renderer, {
    source: PNG_1X1,
    protocol: "auto",
    position: "absolute",
    width: 2,
    height: 1,
  })
  renderer.root.add(image)
  await image.loadPromise
  renderer.requestRender()
  await renderer.idle()
  await flushWritable(stdout)

  expect(renderer.capabilities?.kitty_graphics).toBe(true)
  expect(stdout.bytes().toString("binary")).toContain("\x1b_G")

  stdout.clear()
  image.source = undefined
  await renderer.idle()
  await flushWritable(stdout)
  expect(stdout.bytes().toString("binary")).toContain("a=d")
})

test("auto images use detected Sixel when pixel resolution is available", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  stdout.clear()

  stdin.emit("data", Buffer.from("\x1b[?1;4c\x1b[4;80;80t"))
  const image = new ImageRenderable(renderer, {
    source: PNG_1X1,
    protocol: "auto",
    position: "absolute",
    width: 2,
    height: 1,
  })
  renderer.root.add(image)
  await image.loadPromise
  renderer.requestRender()
  await renderer.idle()
  await flushWritable(stdout)

  expect(renderer.capabilities?.sixel).toBe(true)
  expect(renderer.resolution).toEqual({ width: 80, height: 80 })
  expect(stdout.bytes().toString("binary")).toContain("\x1bP0;1;0q")
})

test("oversized pixel resolution replies leave images on block fallback", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  const image = new ImageRenderable(renderer, {
    source: PNG_1X1,
    protocol: "sixel",
    position: "absolute",
    width: 8,
    height: 4,
    fit: "fill",
  })
  renderer.root.add(image)
  await image.loadPromise

  stdin.emit("data", Buffer.from("\x1b[4;4294967295;4294967295t"))
  await renderer.idle()
  await flushWritable(stdout)

  expect(renderer.resolution).toBeNull()
  expect(image.effectiveProtocol).toBe("blocks")
  expect(stdout.bytes().toString("utf8")).toContain("█")
})

test("Sixel placements beyond native image limits use block fallback", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  const image = new ImageRenderable(renderer, {
    source: PNG_1X1,
    protocol: "sixel",
    position: "absolute",
    width: 8,
    height: 4,
    fit: "fill",
  })
  renderer.root.add(image)
  await image.loadPromise

  stdin.emit("data", Buffer.from("\x1b[4;20000;20000t"))
  await renderer.idle()
  await flushWritable(stdout)

  expect(renderer.resolution).toEqual({ width: 20000, height: 20000 })
  expect(stdout.bytes().toString("binary")).not.toContain("\x1bP0;1;0q")
  expect(stdout.bytes().toString("utf8")).toContain("█")
})

test("resized images wait for the new pixel resolution before using Sixel", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  const image = new ImageRenderable(renderer, {
    source: PNG_1X1,
    protocol: "sixel",
    position: "absolute",
    width: 2,
    height: 1,
    fit: "fill",
  })
  renderer.root.add(image)
  await image.loadPromise
  renderer.requestRender()
  await renderer.idle()
  await flushWritable(stdout)
  expect(image.effectiveProtocol).toBe("sixel")
  expect(stdout.bytes().toString("binary")).toContain('0;1;0q"1;1;20;20')

  stdout.clear()
  renderer.resize(16, 4)
  await renderer.idle()
  await flushWritable(stdout)

  const pendingOutput = stdout.bytes().toString("binary")
  expect(pendingOutput).toContain("\x1b[14t")
  expect(pendingOutput).not.toContain('0;1;0q"1;1;10;20')
  expect(renderer.resolution).toBeNull()
  expect(image.effectiveProtocol).toBe("blocks")
  expect(pendingOutput).not.toContain("\x1bP0;1;0q")
  expect(stdout.bytes().toString("utf8")).toContain("█")

  stdout.clear()
  stdin.emit("data", Buffer.from("\x1b[4;80;160t"))
  await renderer.idle()
  await flushWritable(stdout)

  expect(renderer.resolution).toEqual({ width: 160, height: 80 })
  expect(image.effectiveProtocol).toBe("sixel")
  expect(stdout.bytes().toString("binary")).toContain('0;1;0q"1;1;20;20')
})

test("split-footer Kitty scrollback does not rasterize images to terminal pixel dimensions", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 60)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 12,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[4;4320;7680t\x1b_Gi=31337;OK\x1b\\\x1b[48;1R"))
  await renderer.idle()
  await flushWritable(stdout)
  stdout.clear()

  const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
  const image = new ImageRenderable(surface.renderContext, {
    source: PNG_1X1,
    protocol: "auto",
    width: 80,
    height: 48,
    fit: "fill",
  })
  surface.root.add(image)
  await image.loadPromise
  surface.render()
  surface.commitRows(0, surface.height)
  surface.destroy()

  stdout.write("after-image\n")
  await renderer.idle()
  await flushWritable(stdout)

  const output = stdout.bytes().toString("binary")
  expect(output).toContain("\x1b_Ga=t")
  expect(output).toContain("a=t,f=100")
  expect(output).toContain("c=80,r=48")
  expect(output).toContain("after-image")
})

test.each([
  { name: "Kitty", response: "\x1b_Gi=31337;OK\x1b\\", placement: "\x1b_Ga=p" },
  { name: "Sixel", response: "\x1b[?1;4c", placement: "\x1bP0;1;0q" },
])("split-footer preserves $name images after resize replay resets", async ({ response, placement }) => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())
  stdin.emit("data", Buffer.from(response + "\x1b[4;480;800t\x1b[21;1R"))
  await renderer.idle()

  for (const size of [undefined, { width: 90, height: 28 }, { width: 20, height: 8 }]) {
    if (size) {
      renderer.resize(size.width, size.height)
      stdin.emit("data", Buffer.from(`\x1b[4;${size.height * 20};${size.width * 10}t`))
      renderer.resetSplitFooterForReplay({ clearSavedLines: true })
      await renderer.idle()
    }
    await flushWritable(stdout)
    stdout.clear()

    const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
    try {
      const image = new ImageRenderable(surface.renderContext, {
        source: PNG_1X1,
        width: 2,
        height: 5,
        fit: "fill",
      })
      surface.root.add(image)
      await image.loadPromise
      surface.render()
      surface.commitRows(0, surface.height, { trailingNewline: true })
    } finally {
      surface.destroy()
    }
    await renderer.idle()
    await flushWritable(stdout)

    const output = stdout.bytes().toString("utf8")
    expect(output).toContain(placement)
    expect(output).toContain("\x1b[4A\r")
    expect(output).not.toContain("\u2588")
  }
})

test("split-footer queues native image scrollback until the startup cursor reply", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 6)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  stdout.clear()

  const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
  const image = new ImageRenderable(surface.renderContext, {
    source: PNG_1X1,
    protocol: "kitty",
    width: 1,
    height: 1,
  })
  surface.root.add(image)
  await image.loadPromise
  surface.render()
  surface.commitRows(0, surface.height)
  surface.destroy()
  await renderer.idle()
  await flushWritable(stdout)

  expect(stdout.bytes()).toHaveLength(0)

  stdin.emit("data", Buffer.from("\x1b[3;1R"))
  await renderer.idle()
  await flushWritable(stdout)

  expect(stdout.bytes().toString("binary")).toContain("\x1b_Ga=t")
  expect(stdout.bytes().toString("utf8")).not.toContain("█")
})

test("split-footer scrollback uses blocks for mixed protocols and overlapping images", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 6)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[?1;4c\x1b[4;6;8t\x1b_Gi=31337;OK\x1b\\\x1b[3;1R"))
  await renderer.idle()
  await flushWritable(stdout)
  stdout.clear()

  const commitImages = async (images: Array<{ protocol: "kitty" | "sixel"; left?: number }>) => {
    const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
    const renderables = images.map(
      ({ protocol, left }) =>
        new ImageRenderable(surface.renderContext, {
          source: PNG_1X1,
          protocol,
          position: "absolute",
          left,
          width: 1,
          height: 1,
        }),
    )
    for (const image of renderables) surface.root.add(image)
    await Promise.all(renderables.map((image) => image.loadPromise))
    surface.render()
    surface.commitRows(0, surface.height)
    surface.destroy()
    await renderer.idle()
    await flushWritable(stdout)
  }

  await commitImages([
    { protocol: "kitty", left: 0 },
    { protocol: "sixel", left: 1 },
  ])

  let output = stdout.bytes().toString("binary")
  expect(output).not.toContain("\x1b_G")
  expect(output).not.toContain("\x1bP0;1;0q")
  expect(stdout.bytes().toString("utf8")).toContain("█")

  stdout.clear()
  await commitImages([{ protocol: "kitty" }, { protocol: "kitty" }])

  output = stdout.bytes().toString("binary")
  expect(output).not.toContain("\x1b_G")
  expect(output).not.toContain("\x1bP0;1;0q")
  expect(stdout.bytes().toString("utf8")).toContain("█")
})

test("ScrollbackSurface rejects stale image geometry after a height-only resize", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 12)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[?1;4c\x1b[4;80;80t\x1b[9;1R"))
  await renderer.idle()

  const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
  const image = new ImageRenderable(surface.renderContext, {
    source: PNG_1X1,
    protocol: "auto",
    width: 1,
    height: 1,
    fit: "fill",
  })
  surface.root.add(image)
  await image.loadPromise
  surface.render()

  renderer.resize(8, 6)
  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  expect(() => surface.commitRows(0, surface.height)).toThrow(
    "ScrollbackSurface.commitRows requires render() after renderer geometry changes",
  )

  surface.render()
  surface.commitRows(0, surface.height)
  surface.destroy()
  await renderer.idle()
  await flushWritable(stdout)

  expect(stdout.bytes().toString("binary")).toContain('0;1;0q"1;1;10;13')
})

test("ScrollbackSurface rejects stale image geometry after pixel resolution arrives", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 6)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[?1;4c\x1b[3;1R"))
  await renderer.idle()

  const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
  const image = new ImageRenderable(surface.renderContext, {
    source: PNG_1X1,
    protocol: "auto",
    width: 1,
    height: 1,
    fit: "fill",
  })
  surface.root.add(image)
  await image.loadPromise
  surface.render()

  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  expect(() => surface.commitRows(0, surface.height)).toThrow(
    "ScrollbackSurface.commitRows requires render() after renderer geometry changes",
  )

  surface.render()
  surface.commitRows(0, surface.height)
  surface.destroy()
  await renderer.idle()
  await flushWritable(stdout)

  expect(stdout.bytes().toString("binary")).toContain('0;1;0q"1;1;10;13')
})

test("tall scrollback surfaces composite translucent Sixel images over snapshot backgrounds", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 6)
  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    footerHeight: 3,
    externalOutputMode: "capture-stdout",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdin.emit("data", Buffer.from("\x1b[?1;4c\x1b[4;6;8t\x1b[3;1R"))
  await renderer.idle()
  await flushWritable(stdout)
  stdout.clear()

  const surface = renderer.createScrollbackSurface({ startOnNewLine: true })
  const background = new BoxRenderable(surface.renderContext, {
    width: 1,
    height: 5,
    backgroundColor: "#0000ff",
  })
  const image = new ImageRenderable(surface.renderContext, {
    source: PNG_1X1,
    protocol: "auto",
    position: "absolute",
    left: 0,
    top: 4,
    width: 1,
    height: 1,
    fit: "fill",
    opacity: 0.5,
  })
  background.add(image)
  surface.root.add(background)
  await image.loadPromise
  surface.render()
  surface.commitRows(0, surface.height)
  surface.destroy()
  await renderer.idle()
  await flushWritable(stdout)

  expect(stdout.bytes().toString("binary")).toContain("#0;2;50;0;50")
})

for (const testCase of [
  {
    name: "Kitty",
    capabilities: "\x1b[4;6;8t\x1b_Gi=31337;OK\x1b\\\x1b[3;1R",
    placement: "\x1b_Ga=p",
  },
  {
    name: "Sixel",
    capabilities: "\x1b[?1;4c\x1b[4;6;8t\x1b[3;1R",
    placement: "\x1bP0;1;0q",
  },
]) {
  test(`pinned split-footer appends repaint unchanged live ${testCase.name} images`, async () => {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(8, 6)
    const renderer = await createCliRenderer({
      stdin,
      stdout,
      screenMode: "split-footer",
      footerHeight: 3,
      externalOutputMode: "capture-stdout",
      consoleMode: "disabled",
    })
    destroyFns.push(() => renderer.destroy())

    stdin.emit("data", Buffer.from(testCase.capabilities))
    const image = new ImageRenderable(renderer, {
      source: PNG_1X1,
      protocol: "auto",
      position: "absolute",
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      fit: "fill",
    })
    renderer.root.add(image)
    await image.loadPromise
    renderer.requestRender()
    await renderer.idle()
    await flushWritable(stdout)
    stdout.clear()

    const appended = `pin${testCase.name[0]}`
    stdout.write(`${appended}\n`)
    renderer.requestRender()
    await renderer.idle()
    await flushWritable(stdout)

    const output = stdout.bytes().toString("binary")
    const appendIndex = output.indexOf(appended)
    const placementIndex = output.indexOf(testCase.placement)
    expect(output).toContain(appended)
    expect(placementIndex).toBeGreaterThan(appendIndex)
  })
}

test("split-footer custom stdout: native bytes bypass stdout capture", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdout.clear()

  renderer.setTerminalTitle("split-footer custom stdout")
  await flushWritable(stdout)

  // Renderer-owned ANSI goes straight to the sink. Through the stdout-capture queue it would reach scrollback as text,
  // with the OSC removed.
  expect(stdout.bytes().toString("binary")).toContain("\x1b]0;split-footer custom stdout\x07")
})

test("custom stdout resetTerminalBgColor routes through configured stdout", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  stdout.clear()
  renderer.resetTerminalBgColor()

  await flushWritable(stdout)

  expect(stdout.bytes().toString("binary")).toContain("\x1b]111\x07")
})

test("resize ignores an outstanding pixel resolution reply", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()

  renderer.resize(16, 4)
  renderer.resize(24, 4)
  await flushWritable(stdout)
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")

  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  expect(renderer.resolution).toBeNull()
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)

  stdout.clear()
  stdin.emit("data", Buffer.from("\x1b[4;80;240t"))
  await renderer.idle()

  expect(renderer.resolution).toEqual({ width: 240, height: 80 })
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")
})

test("resize while suspended refreshes pixel resolution after resume", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()
  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  await renderer.idle()
  expect(renderer.resolution).toEqual({ width: 80, height: 80 })

  await renderer.suspend()
  stdout.clear()
  renderer.resize(16, 4)
  renderer.resize(24, 4)
  await flushWritable(stdout)
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")
  stdout.clear()

  await renderer.resume()
  await flushWritable(stdout)
  expect(renderer.resolution).toBeNull()
  expect(countPixelResolutionQueries(stdout)).toBe(1)

  stdin.emit("data", Buffer.from("\x1b[4;80;240t"))
  await renderer.idle()
  expect(renderer.resolution).toEqual({ width: 240, height: 80 })
})

test("resume rejects a delayed pre-suspend pixel resolution reply", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()

  await renderer.suspend()
  renderer.resize(16, 4)
  await renderer.resume()
  await flushWritable(stdout)
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")

  stdout.clear()
  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  expect(renderer.resolution).toBeNull()
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)

  stdout.clear()
  stdin.emit("data", Buffer.from("\x1b[4;80;160t"))
  await renderer.idle()

  expect(renderer.resolution).toEqual({ width: 160, height: 80 })
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")
})

test("resume preserves an outstanding pixel resolution query without requerying", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()

  await renderer.suspend()
  await renderer.resume()
  await flushWritable(stdout)
  expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")

  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  await renderer.idle()
  expect(renderer.resolution).toEqual({ width: 80, height: 80 })
})

test("resume preserves an incomplete pixel resolution response buffered while suspended", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  const keypresses: string[] = []
  renderer.keyInput.on("keypress", (event) => keypresses.push(event.raw))
  destroyFns.push(() => renderer.destroy())
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()

  await renderer.suspend()
  renderer.resize(16, 4)
  stdin.push(Buffer.from("\x1b[4;80"))
  await renderer.resume()
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(0)

  stdin.emit("data", Buffer.from(";80t"))
  expect(renderer.resolution).toBeNull()
  await flushWritable(stdout)
  expect(keypresses).toEqual([])
  expect(countPixelResolutionQueries(stdout)).toBe(1)

  stdin.emit("data", Buffer.from("\x1b[4;80;160t"))
  await renderer.idle()
  expect(renderer.resolution).toEqual({ width: 160, height: 80 })
})

test("resume does not join a pre-suspend escape to post-resume input", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(8, 4)
  const renderer = await createCliRenderer({ stdin, stdout })
  const keypresses: Array<{ name: string; raw: string; meta: boolean }> = []
  renderer.keyInput.on("keypress", (event) => {
    keypresses.push({ name: event.name, raw: event.raw, meta: event.meta })
  })
  destroyFns.push(() => renderer.destroy())

  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(1)
  stdout.clear()

  stdin.emit("data", Buffer.from("\x1b"))
  await renderer.suspend()
  await renderer.resume()
  stdin.emit("data", Buffer.from("a"))

  expect(keypresses).toEqual([{ name: "a", raw: "a", meta: false }])
  expect(renderer.resolution).toBeNull()
  await flushWritable(stdout)
  expect(countPixelResolutionQueries(stdout)).toBe(0)

  stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
  await renderer.idle()
  expect(keypresses).toEqual([{ name: "a", raw: "a", meta: false }])
  expect(renderer.resolution).toEqual({ width: 80, height: 80 })
})

test("resume does not join a partial pixel response to post-resume input", async () => {
  const response = Buffer.from("\x1b[4;80;80t")

  for (let split = 2; split < response.length; split++) {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(8, 4)
    const renderer = await createCliRenderer({ stdin, stdout })
    const keypresses: Array<{ name: string; raw: string; meta: boolean }> = []
    renderer.keyInput.on("keypress", (event) => {
      keypresses.push({ name: event.name, raw: event.raw, meta: event.meta })
    })

    try {
      await flushWritable(stdout)
      expect(countPixelResolutionQueries(stdout)).toBe(1)
      stdout.clear()

      stdin.emit("data", response.subarray(0, split))
      await renderer.suspend()
      await renderer.resume()
      stdin.emit("data", Buffer.from("a"))

      expect({ split, keypresses }).toEqual({
        split,
        keypresses: [{ name: "a", raw: "a", meta: false }],
      })
      expect(renderer.resolution).toBeNull()
      await flushWritable(stdout)
      expect(countPixelResolutionQueries(stdout)).toBe(0)

      stdin.emit("data", response)
      await renderer.idle()
      expect(keypresses).toEqual([{ name: "a", raw: "a", meta: false }])
      expect(renderer.resolution).toEqual({ width: 80, height: 80 })
    } finally {
      renderer.destroy()
      await renderer.closed
    }
  }
})

test("resume preserves chunked escape input after a suspended pixel prefix", async () => {
  for (const chunks of [["\x1b[A"], ["\x1b[", "A"]]) {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(8, 4)
    const renderer = await createCliRenderer({ stdin, stdout })
    const keypresses: Array<{ name: string; raw: string }> = []
    renderer.keyInput.on("keypress", (event) => {
      keypresses.push({ name: event.name, raw: event.raw })
    })

    try {
      await flushWritable(stdout)
      stdin.emit("data", Buffer.from("\x1b"))
      await renderer.suspend()
      await renderer.resume()
      for (const chunk of chunks) stdin.emit("data", Buffer.from(chunk))

      expect({ chunks, keypresses }).toEqual({
        chunks,
        keypresses: [{ name: "up", raw: "\x1b[A" }],
      })

      stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
      await renderer.idle()
      expect(renderer.resolution).toEqual({ width: 80, height: 80 })
    } finally {
      renderer.destroy()
      await renderer.closed
    }
  }
})

test("resume separates suspended escape input from a pixel resolution response", async () => {
  for (const timing of ["before-resume", "after-resume", "after-suspended-escape"] as const) {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(8, 4)
    const renderer = await createCliRenderer({ stdin, stdout })
    const keypresses: string[] = []
    renderer.keyInput.on("keypress", (event) => keypresses.push(event.raw))

    try {
      await flushWritable(stdout)
      expect(countPixelResolutionQueries(stdout)).toBe(1)
      stdout.clear()

      stdin.emit("data", Buffer.from("\x1b"))
      await renderer.suspend()
      if (timing === "before-resume") stdin.push(Buffer.from("\x1b[4;80;80t"))
      if (timing === "after-suspended-escape") stdin.push(Buffer.from("\x1b"))
      await renderer.resume()
      if (timing === "after-resume") stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
      if (timing === "after-suspended-escape") {
        await new Promise<void>((resolve) => setTimeout(resolve, 25))
        stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
      }
      await renderer.idle()

      expect({
        timing,
        keypresses,
        resolution: renderer.resolution,
        queryCount: countPixelResolutionQueries(stdout),
      }).toEqual({
        timing,
        keypresses: [],
        resolution: { width: 80, height: 80 },
        queryCount: 0,
      })
    } finally {
      renderer.destroy()
      await renderer.closed
    }
  }
})

test("resume preserves every pixel resolution response split across suspension", async () => {
  const staleResponse = Buffer.from("\x1b[4;80;80t")

  for (let split = 1; split < staleResponse.length; split++) {
    const stdin = createTestStdin()
    const stdout = createCollectingStdout(8, 4)
    const renderer = await createCliRenderer({ stdin, stdout })
    const keypresses: string[] = []
    renderer.keyInput.on("keypress", (event) => keypresses.push(event.raw))

    try {
      await flushWritable(stdout)
      expect(countPixelResolutionQueries(stdout)).toBe(1)
      stdout.clear()

      stdin.emit("data", staleResponse.subarray(0, split))
      await renderer.suspend()
      renderer.resize(16, 4)
      await new Promise<void>((resolve) => setTimeout(resolve, 25))
      stdin.push(staleResponse.subarray(split))
      await renderer.resume()
      await flushWritable(stdout)

      expect(keypresses).toEqual([])
      expect(renderer.resolution).toBeNull()
      expect({
        split,
        queryCount: countPixelResolutionQueries(stdout),
      }).toEqual({ split, queryCount: 1 })

      stdout.clear()
      stdin.emit("data", Buffer.from("\x1b[4;80;160t"))
      await renderer.idle()
      expect(renderer.resolution).toEqual({ width: 160, height: 80 })
      expect(stdout.bytes().toString("binary")).not.toContain("\x1b[14t")
    } finally {
      renderer.destroy()
      await renderer.closed
    }
  }
})

type RetryCheck = Partial<
  Record<"calls" | "frames" | "idleCalls" | "errors", number> & Record<"scheduled" | "running", boolean>
>
type RetryStep =
  | "loop"
  | "start"
  | "pause"
  | "stop"
  | "suspend"
  | "destroy"
  | "request"
  | "intermediate"
  | "release"
  | "hold"
  | "finish"
  | number
  | RetryCheck

interface RetryCase {
  name: string
  statuses: string
  memory?: boolean
  steps: readonly RetryStep[]
  end: RetryCheck
}

const RENDER_STATUS = {
  S: NativeSessionRenderStatus.Skipped,
  P: NativeSessionRenderStatus.Presented,
  F: NativeSessionRenderStatus.Failed,
} as const

/**
 * Drives a renderer whose native commits return `statuses` in order (the last one repeats) while every Session
 * `idle()` wait is held until "release". A number advances the clock; an object checks the observed state.
 */
async function runRetryScenario({ statuses, memory = false, steps, end }: RetryCase): Promise<void> {
  const { renderer, clock } = createRetryRenderer(!memory)
  if (steps.includes("suspend")) await renderer.setupTerminal()
  const idle = holdOutputIdle(renderer)
  const errors = spyOn(console, "error").mockImplementation(() => {})
  let calls = 0
  let failures = 0
  let frames = 0
  const restore = forceRenderStatus(renderer, () => {
    const status = RENDER_STATUS[statuses[Math.min(calls++, statuses.length - 1)] as keyof typeof RENDER_STATUS]
    if (status === NativeSessionRenderStatus.Failed) failures++
    return status
  })
  destroyFns.unshift(() => {
    restore()
    idle.restore()
    errors.mockRestore()
  })
  renderer.on(CliRenderEvents.FRAME, () => frames++)

  for (const step of [...steps, end]) {
    if (typeof step === "number") clock.advance(step)
    else if (typeof step === "object") {
      const observed: Required<RetryCheck> = {
        calls,
        frames,
        idleCalls: idle.calls(),
        errors: errors.mock.calls.length,
        scheduled: renderer.getSchedulerState().hasScheduledRender,
        running: renderer.isRunning,
      }
      const keys = Object.keys(step) as (keyof RetryCheck)[]
      expect(Object.fromEntries(keys.map((key) => [key, observed[key]]))).toEqual(step)
    } else if (step === "loop") await (renderer as any).loop()
    else if (step === "start") renderer.start()
    else if (step === "request") renderer.requestRender()
    else if (step === "intermediate") renderer.intermediateRender()
    else if (step === "release") await idle.release()
    else if (step === "hold") idle.hold()
    else if (step === "finish") await finishRender(renderer)
    else await renderer[step]()
  }
  // Each native failure logs once; skips and retries log nothing.
  expect(errors.mock.calls.length).toBe(failures)
}

test.each<RetryCase>([
  {
    name: "retries one skipped frame after Session idle",
    statuses: "SP",
    steps: ["loop", { calls: 1, frames: 0, idleCalls: 1 }, "release", { scheduled: true }, 17, "finish"],
    end: { calls: 2, frames: 1, scheduled: false },
  },
  {
    name: "retries immediately when output pressure outlasts the frame interval",
    statuses: "SP",
    steps: ["loop", 100, "release", 0, "finish"],
    end: { calls: 2 },
  },
  {
    name: "coalesces requests while waiting for Session idle",
    statuses: "SP",
    steps: ["loop", "request", "request", "request", { calls: 1 }, "release", 17, "finish"],
    end: { calls: 2, frames: 1 },
  },
  {
    name: "starts running while a skipped frame waits for Session idle",
    statuses: "SP",
    steps: ["loop", "start", { running: true }, 100, { calls: 1 }, "release", 0, "finish"],
    end: { calls: 2, running: true },
  },
  {
    name: "waits for each repeated skip",
    statuses: "SSP",
    steps: ["loop", "release", "hold", 17, "finish", { calls: 2, idleCalls: 2 }, "release", 17, "finish"],
    end: { calls: 3 },
  },
  {
    name: "does not wait for Session idle or retry after a native failure",
    statuses: "F",
    steps: ["loop", 1000],
    end: { calls: 1, idleCalls: 0, scheduled: false },
  },
  {
    name: "recovers from native failure on a later render request",
    statuses: "FP",
    memory: true,
    steps: ["loop", 1000, { calls: 1, frames: 0, errors: 1, scheduled: false }, "intermediate", "finish"],
    end: { calls: 2, frames: 1 },
  },
  {
    name: "keeps running after a native failure and renders a later request",
    statuses: "FP",
    memory: true,
    steps: ["start", "finish", { calls: 1, running: true }, "request", 17, "finish"],
    end: { calls: 2 },
  },
  {
    name: "resumes running after Session idle",
    statuses: "SP",
    steps: ["start", "finish", { calls: 1 }, "release", 17, "finish"],
    end: { calls: 2, running: true },
  },
  ...(["pause", "stop", "suspend", "destroy"] as const).map(
    (control): RetryCase => ({
      name: `${control}() cancels an output-idle retry`,
      statuses: "S",
      steps: ["loop", control, "release", 17, "finish"],
      end: { calls: 1 },
    }),
  ),
  ...(["pause", "stop"] as const).flatMap((control): RetryCase[] => [
    {
      name: `retries a one-shot request after ${control}() once Session idle resolves`,
      statuses: "SP",
      steps: [control, "request", 17, "finish", { calls: 1 }, "release", 17, "finish"],
      end: { calls: 2 },
    },
    {
      name: `replaces a cancelled output-idle retry with a fresh request after ${control}()`,
      statuses: "SP",
      steps: ["start", "finish", { calls: 1 }, control, "request", "release", 17, "finish"],
      end: { calls: 2, running: false },
    },
  ]),
])("Session-backed renderer $name", runRetryScenario)

test.each(["pause", "stop"] as const)(
  "an older output-idle wait cannot cancel a newer %s() one-shot",
  async (control) => {
    const { renderer, clock } = createRetryRenderer(true)
    const idle = holdOutputIdle(renderer)
    const callback = Promise.withResolvers<void>()
    let calls = 0
    let callbacks = 0
    const restore = forceRenderStatus(renderer, () =>
      calls++ < 2 ? NativeSessionRenderStatus.Skipped : NativeSessionRenderStatus.Presented,
    )
    destroyFns.unshift(restore, idle.restore)
    renderer[control]()
    renderer.setFrameCallback(async () => {
      if (++callbacks === 2) await callback.promise
    })
    renderer.intermediateRender()
    await finishRender(renderer)
    expect(calls).toBe(1)
    renderer.intermediateRender()
    expect(callbacks).toBe(2)
    await idle.release()
    clock.advance(17)
    idle.hold()
    callback.resolve()
    await finishRender(renderer)
    expect(calls).toBe(2)
    await idle.release()
    clock.advance(17)
    await finishRender(renderer)
    expect(calls).toBe(3)
    expect(renderer.getStats().nativeFrameCount).toBe(1)
  },
)

test("cancelling a skipped frame with an immediate rerender request resolves idle", async () => {
  const { renderer } = createRetryRenderer(true)
  const idle = holdOutputIdle(renderer)
  renderer.setFrameCallback(async () => {
    renderer.requestRender()
  })
  destroyFns.unshift(
    forceRenderStatus(renderer, () => NativeSessionRenderStatus.Skipped),
    idle.restore,
  )

  await (renderer as any).loop()
  renderer.pause()
  const idlePromise = renderer.idle()

  await idle.release()
  await idlePromise
  expect(renderer.getSchedulerState().hasScheduledRender).toBe(false)
})

test("omitting stdin/stdout uses process streams", async () => {
  const renderer = await createCliRenderer({
    bufferedOutput: "memory",
  })
  expect(renderer.stdin).toBe(process.stdin)
  destroyFns.push(() => renderer.destroy())
})

test("custom stdout defaults to remote env behavior", async () => {
  const previous = process.env.OPENTUI_FORCE_WCWIDTH
  process.env.OPENTUI_FORCE_WCWIDTH = "1"

  try {
    const defaultRemoteRenderer = await createCliRenderer({
      stdin: createTestStdin(),
      stdout: createCollectingStdout(80, 24),
    })
    destroyFns.push(() => defaultRemoteRenderer.destroy())

    expect(defaultRemoteRenderer.widthMethod).toBe("unicode")

    const localRenderer = await createCliRenderer({
      stdin: createTestStdin(),
      stdout: createCollectingStdout(80, 24),
      remote: false,
    })
    destroyFns.push(() => localRenderer.destroy())

    expect(localRenderer.widthMethod).toBe("wcwidth")
  } finally {
    if (previous === undefined) {
      delete process.env.OPENTUI_FORCE_WCWIDTH
    } else {
      process.env.OPENTUI_FORCE_WCWIDTH = previous
    }
  }
})

test("Ghostty width profile reaches renderer-owned buffers", async () => {
  const previousTermProgram = process.env.TERM_PROGRAM
  const previousTermProgramVersion = process.env.TERM_PROGRAM_VERSION
  process.env.TERM_PROGRAM = "ghostty"
  process.env.TERM_PROGRAM_VERSION = "1.3.1"

  try {
    const renderer = new CliRenderer(createTestStdin(), createCollectingStdout(80, 24), 80, 24, {
      remote: false,
      forwardEnvKeys: ["TERM_PROGRAM", "TERM_PROGRAM_VERSION"],
    })
    destroyFns.push(() => renderer.destroy())
    renderers.add(renderer)

    await renderer.setupTerminal()
    expect(renderer.widthMethod).toBe("unicode-wide")
    expect(renderer.currentRenderBuffer.widthMethod).toBe("unicode-wide")
    expect(renderer.nextRenderBuffer.widthMethod).toBe("unicode-wide")
    const encoded = renderer.nextRenderBuffer.encodeUnicode("OpenCode search configuration പരിശോധിക്കൽ")
    expect(encoded).not.toBeNull()
    try {
      expect(encoded!.data.reduce((width, cell) => width + cell.width, 0)).toBe(40)
    } finally {
      if (encoded) renderer.nextRenderBuffer.freeUnicode(encoded)
    }

    await renderer.nativeScene!.driver.idle()
    renderer.resize(81, 24)
    expect(renderer.currentRenderBuffer.widthMethod).toBe("unicode-wide")
    expect(renderer.nextRenderBuffer.widthMethod).toBe("unicode-wide")
  } finally {
    if (previousTermProgram === undefined) delete process.env.TERM_PROGRAM
    else process.env.TERM_PROGRAM = previousTermProgram
    if (previousTermProgramVersion === undefined) delete process.env.TERM_PROGRAM_VERSION
    else process.env.TERM_PROGRAM_VERSION = previousTermProgramVersion
  }
})

test("text made before a width-changing reply measures like text made after it", async () => {
  const rows = [
    {
      environment: { TERM: "xterm-256color" },
      reply: "\x1b[?2027;0$y",
      from: "unicode",
      to: "wcwidth",
      before: 2,
      cells: 4,
    },
    {
      environment: { TERM: "screen-256color", SSH_CONNECTION: "1 2 3 4" },
      reply: "\x1bP>|tmux 3.8\x1b\\",
      from: "wcwidth",
      to: "unicode",
      before: 4,
      cells: 2,
    },
  ] as const
  for (const row of rows) {
    const stdin = createTestStdin()
    const renderer = await createCliRenderer({
      stdin,
      stdout: createCollectingStdout(80, 60),
      environment: row.environment,
    })
    destroyFns.push(() => renderer.destroy())
    const make = (content?: string) => {
      const textarea = new TextareaRenderable(renderer, { width: 10, height: 2 })
      renderer.root.add(textarea)
      if (content) textarea.insertText(content)
      return textarea
    }
    const typed = make("\u{1f44d}\u{1f3fd}")
    const empty = make()
    // A selection and a mark over "A" stay on it; the selection's line follows a wide one.
    const selected = make("\u{1f44d}\u{1f3fd}\nABCD")
    selected.setSelection(row.before + 1, row.before + 2)
    const marked = make("\u{1f44d}\u{1f3fd}ABCD")
    const mark = marked.extmarks.create({ start: row.before, end: row.before + 1 })
    const placeholder = () => {
      const textarea = new TextareaRenderable(renderer, {
        width: 3,
        height: 3,
        wrapMode: "char",
        placeholder: "\u{1f44d}\u{1f3fd}x",
      })
      renderer.root.add(textarea)
      return textarea
    }
    const hint = placeholder()
    // Text paints native scene text, Code a shared text buffer.
    const shrink = new BoxRenderable(renderer, { alignItems: "flex-start" })
    renderer.root.add(shrink)
    const text = new TextRenderable(renderer, { content: "\u{1f44d}\u{1f3fd}x", width: "auto" })
    const syntaxStyle = SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
    const code = new CodeRenderable(renderer, { content: "\u{1f44d}\u{1f3fd}x", syntaxStyle, width: "auto" })
    // Styled runs stay on their characters.
    const styled = new TextRenderable(renderer, {
      content: t`${fg("#ff0000")("\u{1f44d}\u{1f3fd}")}${fg("#00ff00")("AB")}${fg("#0000ff")("CD")}`,
      width: "auto",
    })
    // Finished drags over "AB" in Text and Code: a colour change restyles them on screen, on the same text.
    const recolored = [
      new TextRenderable(renderer, { content: "\u{1f44d}\u{1f3fd}ABCD", width: "auto", selectionBg: "#0000ff" }),
      new CodeRenderable(renderer, {
        content: "\u{1f44d}\u{1f3fd}ABCD",
        syntaxStyle,
        width: "auto",
        selectionBg: "#0000ff",
      }),
    ]
    for (const widget of [text, code, styled, ...recolored]) shrink.add(widget)
    // A press between the emoji's code points under wcwidth, without a drag, selects nothing.
    const pressed = make("\u{1f44d}\u{1f3fd}ABCD")
    await renderer.idle()
    for (const widget of recolored) {
      const selection = new Selection(
        widget,
        { x: widget.x + row.before, y: widget.y },
        { x: widget.x + row.before, y: widget.y },
      )
      selection.isStart = true
      widget.onSelectionChanged(selection)
      selection.isStart = false
      selection.focus = { x: widget.x + row.before + 1, y: widget.y }
      selection.isDragging = false
      widget.onSelectionChanged(selection)
    }
    renderer.startSelection(pressed, pressed.x + 2, pressed.y)
    const selections = () => [
      selected.getSelectedText(),
      ...recolored.map((widget) => widget.getSelectedText()),
      pressed.getSelectedText(),
      renderer.getSelection()?.getSelectedText() ?? "",
    ]
    // The text of a widget's row painted with a colour, as a foreground or a background.
    const painted = (widget: { y: number }, color: string, layer: "fg" | "bg") =>
      renderer.currentRenderBuffer
        .getSpanLines()
        [widget.y].spans.filter((span) => span[layer].equals(RGBA.fromHex(color)))
        .map((span) => span.text)
        .join("")
    // Tables draw their cells outside the scene: they re-measure them in place, styled runs and selections included.
    const tables = new BoxRenderable(renderer, { alignItems: "flex-start" })
    renderer.root.add(tables)
    const cell = (...chunks: [string, string?][]) => [
      [
        chunks.map(([text, color]) => ({
          __isChunk: true as const,
          text,
          fg: color ? RGBA.fromHex(color) : undefined,
        })),
      ],
    ]
    const table = (content = cell(["\u{1f44d}\u{1f3fd}x"])) => {
      const value = new TextTableRenderable(renderer, {
        content,
        border: false,
        outerBorder: false,
        columnWidthMode: "content",
      })
      tables.add(value)
      return value
    }
    const early = table()
    // Updated while the reply is handled; its lifecycle pass saved and decorated; one adopted with defineProperty.
    const [updated, saved, adopted, cleared] = [table(), table(), table(), table()]
    renderer.once(CliRenderEvents.CAPABILITIES, () => {
      updated.content = cell(["\u{1f44d}\u{1f3fd}y"])
    })
    const calls = { saved: 0, adopted: 0 }
    const previous = saved.onLifecyclePass
    saved.onLifecyclePass = function () {
      calls.saved++
      previous?.call(this)
    }
    // Defined on the mounted table, it runs only once refreshHooks() adopts it.
    await renderer.idle()
    Object.defineProperty(adopted, "onLifecyclePass", {
      value: () => calls.adopted++,
      writable: true,
      configurable: true,
    })
    adopted.requestRender()
    await renderer.idle()
    expect(calls.adopted).toBe(0)
    adopted.refreshHooks()
    // A caller's hook set and cleared again leaves the table's own pass in place.
    cleared.onLifecyclePass = () => {}
    cleared.onLifecyclePass = null
    const colored = table(cell(["\u{1f44d}\u{1f3fd}", "#ff0000"], ["AB", "#00ff00"], ["CD", "#0000ff"]))
    // A finished drag over "AB", and a press on "A" held across the reply.
    // The held table's second cell starts where its first ends: narrowing moves the press's old column into it.
    const dragged = table(cell(["\u{1f44d}\u{1f3fd}ABCD"]))
    const firstSeen: unknown[] = []
    dragged.onLifecyclePass = () => {
      if (renderer.widthMethod === row.to && firstSeen.length === 0) firstSeen.push(dragged.getSelection())
    }
    const restyled = table(cell(["\u{1f44d}\u{1f3fd}", "#ff0000"], ["AB", "#00ff00"], ["CD", "#0000ff"]))
    // Restyled while the reply is handled, before the table follows the new method.
    const restyledInReply = table(cell(["\u{1f44d}\u{1f3fd}", "#ff0000"], ["AB", "#00ff00"], ["CD", "#0000ff"]))
    renderer.once(CliRenderEvents.CAPABILITIES, () => {
      restyledInReply.content = cell(["\u{1f44d}\u{1f3fd}", "#0000ff"], ["AB", "#ff0000"], ["CD", "#00ff00"])
    })
    const held = table([[cell(["q\u{1f44d}\u{1f3fd}A"])[0][0], cell(["BC"])[0][0]]])
    // Pressed on "A" on the second line of its cell.
    const tall = table(cell(["x\nq\u{1f44d}\u{1f3fd}A"]))
    // Pressed on "A" and dragged into its second cell before the reply.
    const leaving = table([[cell(["q\u{1f44d}\u{1f3fd}A"])[0][0], cell(["BC"])[0][0]]])
    await renderer.idle()
    const left = new Selection(
      leaving,
      { x: leaving.x + 1 + row.before, y: leaving.y },
      { x: leaving.x + 1 + row.before, y: leaving.y },
    )
    left.isStart = true
    leaving.onSelectionChanged(left)
    const tallPress = new Selection(
      tall,
      { x: tall.x + 1 + row.before, y: tall.y + 1 },
      { x: tall.x + 1 + row.before, y: tall.y + 1 },
    )
    tallPress.isStart = true
    tall.onSelectionChanged(tallPress)
    left.isStart = false
    left.focus = { x: leaving.x + 2 + row.before, y: leaving.y }
    leaving.onSelectionChanged(left)
    const press = new Selection(
      held,
      { x: held.x + 1 + row.before, y: held.y },
      { x: held.x + 1 + row.before, y: held.y },
    )
    press.isStart = true
    held.onSelectionChanged(press)
    for (const target of [dragged, restyled, restyledInReply]) {
      const drag = new Selection(
        target,
        { x: target.x + row.before, y: target.y },
        { x: target.x + row.before, y: target.y },
      )
      drag.isStart = true
      target.onSelectionChanged(drag)
      drag.isStart = false
      drag.focus = { x: target.x + row.before + 1, y: target.y }
      drag.isDragging = false
      target.onSelectionChanged(drag)
    }
    expect([previous, dragged.getSelectedText(), restyled.getSelectedText(), held.getSelectedText()]).toEqual([
      null,
      "AB",
      "AB",
      "",
    ])
    expect(renderer.widthMethod).toBe(row.from)
    expect(selections()).toEqual(["A", "AB", "AB", "", ""])
    stdin.emit("data", Buffer.from(row.reply))
    await settleUntil(() => renderer.widthMethod === row.to)
    empty.insertText("\u{1f44d}\u{1f3fd}")
    const late = make("\u{1f44d}\u{1f3fd}")
    const lateHint = placeholder()
    await renderer.idle()
    expect([typed.cursorOffset, empty.cursorOffset, late.cursorOffset]).toEqual([row.cells, row.cells, row.cells])
    expect([text.lineInfo.lineWidthCols[0], code.lineInfo.lineWidthCols[0]]).toEqual([row.cells + 1, row.cells + 1])
    expect([text.width, code.width]).toEqual([row.cells + 1, row.cells + 1])
    const lateTable = table()
    const lateColored = table(cell(["\u{1f44d}\u{1f3fd}", "#ff0000"], ["AB", "#00ff00"], ["CD", "#0000ff"]))
    await renderer.idle()
    expect([early, updated, saved, adopted, cleared, lateTable].map((value) => value.width)).toEqual(
      Array(6).fill(row.cells + 1),
    )
    const colors = ["#ff0000", "#00ff00", "#0000ff"]
    expect(colors.map((color) => painted(colored, color, "fg"))).toEqual(
      colors.map((color) => painted(lateColored, color, "fg")),
    )
    expect(colors.map((color) => painted(colored, color, "fg")).slice(1)).toEqual(["AB", "CD"])
    expect([calls.saved > 0, calls.adopted > 0]).toEqual([true, true])
    // The table's own pass ran before the caller's: the first call with the new method saw the moved selection.
    expect(firstSeen).toEqual([dragged.getSelection()])
    expect(firstSeen[0]).not.toBeNull()
    // Restyled with the same text after the reply: the finished selection stays, and the rest shows the new colours.
    restyled.content = cell(["\u{1f44d}\u{1f3fd}", "#0000ff"], ["AB", "#ff0000"], ["CD", "#00ff00"])
    await renderer.idle()
    expect([
      restyled.getSelectedText(),
      painted(restyled, "#0000ff", "fg"),
      painted(restyled, "#00ff00", "fg"),
    ]).toEqual(["AB", "\u{1f44d}\u{1f3fd}", "CD"])
    expect([restyledInReply.getSelectedText(), painted(restyledInReply, "#00ff00", "fg")]).toEqual(["AB", "CD"])
    // Replaced with other text, the cell drops the range rather than select what took its place.
    restyled.content = cell(["\u{1f44d}\u{1f3fd}", "#0000ff"], ["XY", "#ff0000"], ["CD", "#00ff00"])
    await renderer.idle()
    expect(restyled.getSelectedText()).toBe("")
    adopted.onLifecyclePass = null
    const adoptedCalls = calls.adopted
    adopted.requestRender()
    await renderer.idle()
    expect(calls.adopted).toBe(adoptedCalls)
    // The held press drags to "q", back over its old column, to "q", into the second cell and to "q" again: at each
    // step it selects what a press on the same "A" made after the reply does.
    const lateHeld = table([[cell(["q\u{1f44d}\u{1f3fd}A"])[0][0], cell(["BC"])[0][0]]])
    await renderer.idle()
    expect(lateHeld.width).toBe(held.width)
    const latePress = new Selection(
      lateHeld,
      { x: lateHeld.x + 1 + row.cells, y: lateHeld.y },
      { x: lateHeld.x + 1 + row.cells, y: lateHeld.y },
    )
    latePress.isStart = true
    lateHeld.onSelectionChanged(latePress)
    const steps = [0, 1 + row.before, 0, 2 + row.cells, 0]
    const drags = (target: TextTableRenderable, selection: Selection) =>
      steps.map((dx) => {
        selection.isStart = false
        selection.focus = { x: target.x + dx, y: target.y }
        target.onSelectionChanged(selection)
        return target.getSelectedText()
      })
    const heldSteps = drags(held, press)
    expect(heldSteps).toEqual(drags(lateHeld, latePress))
    // The press that left its cell before the reply comes back to it, as a later press that left it does.
    latePress.isStart = true
    latePress.focus = latePress.anchor
    lateHeld.onSelectionChanged(latePress)
    latePress.isStart = false
    latePress.focus = { x: lateHeld.x + 2 + row.cells, y: lateHeld.y }
    lateHeld.onSelectionChanged(latePress)
    expect(drags(leaving, left)).toEqual(drags(lateHeld, latePress))
    tallPress.isStart = false
    tallPress.focus = { x: tall.x, y: tall.y + 1 }
    tall.onSelectionChanged(tallPress)
    expect(tall.getSelectedText()).toBe("q\u{1f44d}\u{1f3fd}A")
    // A new press after the gesture starts from its own cell: from "q" to "A".
    const again = new Selection(held, { x: held.x, y: held.y }, { x: held.x, y: held.y })
    again.isStart = true
    held.onSelectionChanged(again)
    again.isStart = false
    again.focus = { x: held.x + 1 + row.cells, y: held.y }
    held.onSelectionChanged(again)
    expect(held.getSelectedText()).toBe("q\u{1f44d}\u{1f3fd}A")
    expect([dragged.getSelectedText(), heldSteps[0]]).toEqual(["AB", "q\u{1f44d}\u{1f3fd}A"])
    expect(["#ff0000", "#00ff00", "#0000ff"].map((color) => painted(styled, color, "fg"))).toEqual([
      "\u{1f44d}\u{1f3fd}",
      "AB",
      "CD",
    ])
    for (const widget of recolored) widget.selectionBg = "#00ff00"
    await renderer.idle()
    expect(recolored.map((widget) => painted(widget, "#00ff00", "bg"))).toEqual(["AB", "AB"])
    for (const widget of recolored) widget.selectionFg = "#ff00ff"
    await renderer.idle()
    expect(recolored.map((widget) => painted(widget, "#ff00ff", "fg"))).toEqual(["AB", "AB"])
    expect(selections()).toEqual(["A", "AB", "AB", "", ""])
    pressed.insertText("X")
    expect(pressed.plainText).toContain("\u{1f44d}\u{1f3fd}")
    expect(hint.lineInfo.lineWidthCols).toEqual(lateHint.lineInfo.lineWidthCols)
    expect(selected.getSelectedText()).toBe("A")
    selected.editorView.deleteSelectedText()
    expect(selected.plainText).toBe("\u{1f44d}\u{1f3fd}\nBCD")
    expect(marked.extmarks.get(mark)).toMatchObject({ start: row.cells, end: row.cells + 1 })
  }
})

// ---- Shutdown bytes reach the remote Writable (F1 regression test) ----

test("destroy emits shutdown ANSI sequence through the custom Writable", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
  })

  await flushWritable(stdout)
  stdout.clear()

  renderer.destroy()

  await renderer.closed

  const shutdownBytes = stdout.bytes().toString("binary")

  // Shutdown must reach the custom sink before the Session releases output.
  expect(shutdownBytes.length).toBeGreaterThan(0)
  expect(shutdownBytes).toContain("\x1b[?25h") // showCursor
})

test("destroy preserves accepted controls before terminal shutdown while a write is held", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)
  const renderer = await createCliRenderer({ stdin, stdout })
  destroyFns.push(() => stdout.release())
  stdout.clear()

  stdout.hold()
  renderer.setTerminalTitle("held-control-1")
  renderer.setTerminalTitle("held-control-2")
  await settleUntil(() => stdout.pendingWrite)
  renderer.destroy()

  expect(renderer.nativeScene.driver.disposed).toBe(false)
  stdout.release()
  await renderer.closed
  const output = stdout.bytes().toString("binary")
  expect(output).toContain("\x1b]0;held-control-1\x07")
  expect(output.indexOf("held-control-2")).toBeGreaterThan(output.indexOf("held-control-1"))
  expect(output).toContain("\x1b[?25h")
  expect(output.lastIndexOf("\x1b[?25h")).toBeGreaterThan(output.indexOf("held-control-2"))
})

// ---- Backpressure ----

test("Session idle waits until the Writable callback settles", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
  })
  destroyFns.push(() => {
    stdout.release()
    renderer.destroy()
    return renderer.closed
  })

  const driver = renderer.nativeScene.driver
  stdout.hold()
  renderer.setTerminalTitle("slow-write")
  let settled = false
  const idle = driver.idle().then(() => {
    settled = true
  })
  await settleUntil(() => stdout.pendingWrite)
  expect(settled).toBe(false)
  stdout.release()
  await idle
  expect(settled).toBe(true)
})

test("raw output pressure delays a running renderer until the Session drains", async () => {
  const stdout = new RecordingWriteStream(40, 4)
  const clock = new ManualClock()
  const driver = new NativeSession(stdout, {
    output: { chunkSize: 64, spanCapacity: 8, maxBytes: 512n, controlCapacity: 0 },
  })
  const renderer = new CliRenderer(createTestStdin(), stdout as unknown as NodeJS.WriteStream, 40, 4, {
    nativeSession: driver,
    clock,
    remote: true,
    screenMode: "main-screen",
    consoleMode: "disabled",
    exitSignals: [],
  })
  renderers.add(renderer)
  const errors = spyOn(console, "error").mockImplementation(() => {})
  destroyFns.push(() => {
    errors.mockRestore()
    stdout.release()
  })
  let frames = 0
  renderer.on(CliRenderEvents.FRAME, () => frames++)

  // Raw output leaves less free capacity than the frame needs, but the frame fits an empty queue.
  stdout.hold()
  expect(driver.write(new Uint8Array(400).fill(0x41))).toBe(true)
  await settleUntil(() => stdout.pendingWrite)
  renderer.root.add(new TextRenderable(renderer, { content: `${"x".repeat(40)}\n${"y".repeat(40)}` }))
  renderer.start()
  clock.advance(40)
  await finishRender(renderer)
  expect(frames).toBe(0)

  stdout.release()
  for (let frame = 0; frame < 4; frame++) {
    await serviceReadyFrames(renderer)
    clock.advance(40)
  }
  await serviceReadyFrames(renderer)
  expect(frames).toBeGreaterThanOrEqual(3)
  expect(renderer.isRunning).toBe(true)
  expect(renderer.getSchedulerState().hasScheduledRender).toBe(true)
  expect(errors).not.toHaveBeenCalled()
})

test("split-footer custom stdout publishes captured commits after in-flight controls", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = new CliRenderer(stdin, stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => {
    stdout.release()
    renderer.destroy()
    return renderer.closed
  })

  const driver = renderer.nativeScene.driver
  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await renderer.idle()
  stdout.clear()
  stdout.hold()
  renderer.setTerminalTitle("held-control")
  await settleUntil(() => stdout.pendingWrite)

  const buffered = stdout.writableLength
  stdout.write("captured\n")
  expect(stdout.writableLength).toBe(buffered)
  const rendering = (renderer as any).loop()

  stdout.release()
  await rendering
  await renderer.idle()
  await driver.idle()
  const output = stdout.bytes().toString("binary")
  expect(output).toContain("held-control")
  expect(output.indexOf("captured")).toBeGreaterThan(output.indexOf("held-control"))
})

test("split-footer coalesces render requests while waiting for Session idle", async () => {
  const clock = new ManualClock()
  const stdout = createCollectingStdout(80, 24)
  const renderer = new CliRenderer(createTestStdin(), stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
    clock,
  })
  clock.runAll()
  destroyFns.push(() => renderer.destroy())
  renderers.add(renderer)

  const idle = holdOutputIdle(renderer)
  destroyFns.unshift(idle.restore)
  const batches = rejectNextSplit(renderer, NativeSessionRenderStatus.Skipped)

  stdout.write("first\n")
  clock.advance(17)
  await finishRender(renderer)
  expect(batches).toHaveLength(1)

  stdout.write("second\n")
  renderer.requestRender()
  clock.advance(100)
  await finishRender(renderer)

  expect(batches).toHaveLength(1)
  expect(idle.calls()).toBe(1)
  expect(stdout.text()).not.toMatch(/first|second/)

  await idle.release()
  clock.advance(0)
  await finishRender(renderer)

  expect(batches).toHaveLength(2)
  expect(
    stdout
      .bytes()
      .toString()
      .match(/first|second/g),
  ).toEqual(["first", "second"])
})

test.each(
  (["Skipped", "Failed"] as const).flatMap((status) =>
    [1, 2].flatMap((lines) => [false, true].map((memory) => ({ status, lines, memory }))),
  ),
)(
  "split-footer retains captured commits when native returns $status ($lines lines, memory $memory)",
  async ({ status, lines, memory }) => {
    const clock = new ManualClock()
    const stdout = memory ? createPlainStdout() : createCollectingStdout(80, 24)
    const renderer = new CliRenderer(createTestStdin(), stdout, 80, 24, {
      screenMode: "split-footer",
      consoleMode: "disabled",
      bufferedOutput: memory ? "memory" : undefined,
      clock,
    })
    clock.runAll()
    renderers.add(renderer)
    const errors = spyOn(console, "error").mockImplementation(() => {})
    destroyFns.unshift(() => errors.mockRestore())
    const batches = rejectNextSplit(renderer, NativeSessionRenderStatus[status])
    const captured = Array.from({ length: lines }, (_, line) => `captured-${line}`)

    stdout.write(captured.map((line) => `${line}\n`).join(""))
    await (renderer as any).loop()
    // The whole batch stays queued, and nothing reaches the terminal.
    expect(batches).toEqual([lines])
    if (!memory) expect((stdout as CollectingStdout).bytes()).toHaveLength(0)

    // A skip retries after Session idle; a failure waits for a later render request.
    await renderer.nativeScene.driver.idle()
    await serviceReadyFrames(renderer)
    clock.advance(1000)
    await finishRender(renderer)
    if (status === "Failed") {
      expect(batches).toEqual([lines])
      expect(renderer.getSchedulerState().hasScheduledRender).toBe(false)
      await (renderer as any).loop()
    }
    await renderer.nativeScene.driver.idle()
    // The retry sends the whole batch once; a later frame sends none of it again.
    expect(batches).toEqual([lines, lines])
    renderer.requestRender()
    clock.advance(1000)
    await finishRender(renderer)
    await renderer.nativeScene.driver.idle()
    expect(batches.filter((size) => size > 0)).toEqual([lines, lines])
    if (!memory) expect((stdout as CollectingStdout).text().match(/captured-\d/g)).toEqual(captured)
    expect(errors).toHaveBeenCalledTimes(status === "Failed" ? 1 : 0)
  },
)

test("capture-to-passthrough flushes queued split-footer commits after held Session output", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = new CliRenderer(stdin, stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => {
    stdout.release()
    renderer.destroy()
    return renderer.closed
  })

  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await renderer.idle()
  stdout.hold()
  renderer.setTerminalTitle("held-before-mode-switch")
  await settleUntil(() => stdout.pendingWrite)

  const buffered = stdout.writableLength
  stdout.write("captured-before-mode-switch\n")
  expect(stdout.writableLength).toBe(buffered)

  renderer.externalOutputMode = "passthrough"
  stdout.release()
  await renderer.idle()
  await renderer.nativeScene.driver.idle()

  expect(stdout.bytes().toString("binary")).toContain("captured-before-mode-switch")
  expect(renderer.externalOutputMode).toBe("passthrough")
})

test("destroy resolves idle waiters when an output-idle render was scheduled", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = new CliRenderer(stdin, stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => {
    stdout.release()
    renderer.destroy()
    return renderer.closed
  })

  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await renderer.idle()
  stdout.hold()
  renderer.setTerminalTitle("held-before-idle")
  await settleUntil(() => stdout.pendingWrite)

  rejectNextSplit(renderer, NativeSessionRenderStatus.Skipped)
  stdout.write("captured-before-idle-destroy\n")
  await (renderer as any).loop()
  // The skipped frame waits for output idle to retry.
  expect(renderer.getSchedulerState().hasScheduledRender).toBe(true)

  let idleResolved = false
  const idlePromise = renderer.idle().then(() => {
    idleResolved = true
  })

  renderer.destroy()
  stdout.release()
  await idlePromise
  expect(idleResolved).toBe(true)

  await renderer.closed
  expect(stdout.bytes().toString("binary")).toContain("captured-before-idle-destroy")
})

test("suspend resolves idle waiters when an output-idle render was scheduled", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = new CliRenderer(stdin, stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => {
    stdout.release()
    renderer.destroy()
    return renderer.closed
  })

  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await renderer.idle()
  await renderer.nativeScene.driver.idle()
  stdout.hold()
  renderer.setTerminalTitle("held-before-suspend")
  await settleUntil(() => stdout.pendingWrite)

  rejectNextSplit(renderer, NativeSessionRenderStatus.Skipped)
  stdout.write("captured-before-suspend\n")
  await (renderer as any).loop()
  // The skipped frame waits for output idle to retry.
  expect(renderer.getSchedulerState().hasScheduledRender).toBe(true)

  let idleResolved = false
  const idlePromise = renderer.idle().then(() => {
    idleResolved = true
  })

  const suspension = renderer.suspend()
  stdout.release()
  await suspension
  await idlePromise
  expect(idleResolved).toBe(true)
  const output = stdout.bytes().toString("binary")
  expect(output.lastIndexOf("\x1b[?25h")).toBeGreaterThan(output.indexOf("captured-before-suspend"))
})

type StdoutStep =
  | string
  | ArrayBufferView
  | [string, string]
  | ((renderer: CliRenderer, stdout: CollectingStdout) => unknown)
const splitBytes = (text: string, at: number, ...between: StdoutStep[]): StdoutStep[] => {
  const bytes = Buffer.from(text)
  return [bytes.subarray(0, at), ...between, bytes.subarray(at)]
}
const lead = Buffer.from([0xc3])
const passthrough = (renderer: CliRenderer) => (renderer.externalOutputMode = "passthrough")
const destroy = (renderer: CliRenderer) => renderer.destroy()
const capture = (renderer: CliRenderer) => (renderer.externalOutputMode = "capture-stdout")
const passthroughInFrame = (renderer: CliRenderer, stdout: CollectingStdout) =>
  renderer.requestAnimationFrame(() => {
    passthrough(renderer)
    stdout.write(Buffer.from([0xa9]))
  })
const savedWriteWhileOff = (renderer: CliRenderer, stdout: CollectingStdout) => {
  const write = stdout.write
  passthrough(renderer)
  write.call(stdout, lead)
  capture(renderer)
}
const outputFailure = async (renderer: CliRenderer, stdout: CollectingStdout) => {
  stdout.emit("error", new Error("terminal gone"))
  await expect(renderer.closed).rejects.toThrow("terminal gone")
}
const suspendInSplit = async (renderer: CliRenderer, stdout: CollectingStdout) => {
  const suspending = renderer.suspend()
  stdout.write(Buffer.from("caf\u00e9").subarray(0, 4))
  await suspending
  stdout.write(Buffer.from([0xa9]))
  await renderer.resume()
}
const pendingModeInSplit = async (renderer: CliRenderer, stdout: CollectingStdout) => {
  await renderer.suspend()
  const resuming = renderer.resume()
  renderer.footerHeight = 5
  stdout.write(lead)
  passthrough(renderer)
  stdout.write(Buffer.from([0xa9]))
  await resuming
}
const processExit = (renderer: CliRenderer) => {
  let flushed = 0
  renderer.on(CliRenderEvents.EXTERNAL_OUTPUT, () => flushed++)
  renderer.nativeScene.driver.restoreOnExit()
  renderer.destroy()
  renderer.nativeScene.driver.dispose()
  expect(flushed).toBe(0)
}
const listenerWrites = (renderer: CliRenderer, stdout: CollectingStdout) =>
  renderer.once(CliRenderEvents.EXTERNAL_OUTPUT, () => stdout.write("B"))
const sessionClose = async (renderer: CliRenderer) => {
  const closing = renderer.nativeScene.driver.close()
  renderer.destroy()
  await Promise.allSettled([closing, renderer.closed])
}

test.each<[string, StdoutStep[], string]>([
  ["Uint8Array view", [new TextEncoder().encode("\u00e9-view-tail\n").subarray(1, 7)], "\ufffd-view"],
  [
    "other views",
    [new Uint16Array([0x6968]), new Int8Array([-61]), new DataView(Buffer.from("x\u00e9").buffer, 2, 1)],
    "hi\u00e9",
  ],
  ["base64", [[Buffer.from("hello-b64\n").toString("base64"), "BASE64"]], "hello-b64"],
  ["latin1", [["\u00e9", "latin1"], "x"], "\ufffdx"],
  ["2-byte split across a frame", splitBytes("caf\u00e9", 4, (renderer) => renderer.idle()), "caf\u00e9"],
  ["3-byte split", splitBytes("\u4e00", 1), "\u4e00"],
  ["4-byte split", splitBytes("\u{10437}", 1), "\u{10437}"],
  ["a combining mark in a later write", ["xe", "\u0301y\n"], "xe\u0301y"],
  ["VS16 in a later write", ["\u2764", "\ufe0f\n"], "\u2764\ufe0f"],
  ["a combining mark after the last column", ["x".repeat(79) + "e", "\u0301\n"], `${"x".repeat(79)}e\u0301`],
  ["capture set again before a combining mark", ["e", capture, "\u0301\n"], "e\u0301"],
  ["a CR between a row and its LF", ["OK", "\r", "\n"], "OK"],
  ["a listener write during a frame", [listenerWrites, "A"], "AB"],
  ["a listener write during destroy", [listenerWrites, "A", destroy], "AB|"],
  ["empty writes inside a split", splitBytes("\u00e9", 1, "", null as never, ["", ""], ["", "bogus"]), "\u00e9"],
  ["string inside a split", splitBytes("\u00e9", 1, "x"), "\ufffdx\ufffd"],
  ["capture set again inside a split", splitBytes("\u00e9", 1, capture), "\u00e9"],
  ["split across a deferred passthrough", splitBytes("caf\u00e9", 4, passthrough), "caf\u00e9"],
  ["passthrough set in a frame inside a split", [lead, passthroughInFrame], "\u00e9"],
  [
    "split across a cancelled passthrough",
    splitBytes("caf\u00e9", 4, passthrough, capture, (renderer) => renderer.idle()),
    "caf\u00e9",
  ],
  ["saved write while capture is off", [savedWriteWhileOff, Buffer.from([0xa9]), "b"], "\ufffdb"],
  ["passthrough after a lead byte", [lead, passthrough], "\ufffd"],
  ["lead byte after deferred passthrough", ["a", passthrough, lead], "a\ufffd"],
  ["suspend after a lead byte", ["a", lead, (renderer) => renderer.suspend(), destroy], "a\ufffd|"],
  ["replay reset after a lead byte", ["a", lead, (renderer) => renderer.resetSplitFooterForReplay(), "b"], "a\ufffd|b"],
  ["destroy after a lead byte", ["a", lead, destroy], "a\ufffd|"],
  ["split across suspend during a deferred passthrough", ["a", passthrough, suspendInSplit], "a|caf\u00e9"],
  ["passthrough during a pending native mode", [pendingModeInSplit], "|\u00e9"],
  ["exit after a lead byte", [lead, processExit], ""],
  ["destroy after the session closes", ["a\n", lead, sessionClose], ""],
  ["output failure after a lead byte", ["a", lead, outputFailure], ""],
  ["SGR", ["\x1b[31mred\x1b[0m [1m]\x1b[m\x1b[38;2;1;2;3mx\x1b[2@\x1b[?25h\x1b[ q\x1b[3~~\n"], "red [1m]x~"],
  ["SGR across a newline", ["\x1b[1mbold\nnext\x1b[22m\n"], "bold\r\nnext"],
  ["strings", ["\x1b]8;;u\x1b\\l\x1b]0;a b\x07\x1bPq#0\x1b\\\x1b_Ga=q\x1b\\\x1b^p\x07\x1bXs\x07!\n"], "l!"],
  ["a BEL title after a full row", ["x".repeat(80), "\x1b]0;t\x07", "y\n"], `${"x".repeat(80)}\r\ny`],
  ["a BEL string between ZWJ parts", ["\u{1f468}\x1b]8;;u\x07\u200d\u{1f4bb}\n"], "\u{1f468}\u200d\u{1f4bb}"],
  ["ESC sequences", ["a\x1b7b\x1b(Bc\x1b8\x1b=\x1b(0\x1b F\x1b~\n"], "abc"],
  ["split sequences", ["a\x1b", "[3", "1m", "b\x1b]8;", ";u", "rl\x1b", "\\c\x1b(", "Bd\x1b(B", "e\n"], "abcde"],
  ["malformed sequences", ["a\x1b[31\nb\x1b[1\u00e9\x1b]0;t\nc\x1b\n", "[d\n"], "a\r\nb\u00e9\r\nc\r\n[d"],
  ["a lone ESC before a replay reset", ["a\x1b", (renderer) => renderer.resetSplitFooterForReplay(), "[1mb"], "a|[1mb"],
  ["an unterminated CSI at the end of the stream", ["a\x1b[3", destroy], "a|"],
])("split-footer capture-stdout decodes %s like the terminal", async (_name, steps, expected) => {
  const stdout = createCollectingStdout(80, 24)
  const renderer = new CliRenderer(createTestStdin(), stdout, 80, 24, {
    screenMode: "split-footer",
    consoleMode: "disabled",
  })
  destroyFns.push(() => renderer.destroy())

  await renderer.setupTerminal()
  renderer.stdin.emit("data", Buffer.from("\x1b[1;1R"))
  await renderer.idle()
  stdout.clear()

  for (const step of steps) {
    if (typeof step === "function") await step(renderer, stdout)
    else if (Array.isArray(step)) stdout.write(step[0], step[1] as BufferEncoding)
    else stdout.write(step)
  }
  await renderer.idle().catch(() => {})
  await renderer.nativeScene.driver.idle().catch(() => {})

  const shown = stdout
    .text()
    .replace(/\x1b\[[0-3]?J/g, "|")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?>]*[ -/]*[@-~]/g, "")
    .trim()
  expect(shown).toBe(expected)
})

// ---- Dimension fallback ----

test.each([
  { name: "stdout.columns wins over config.width", columns: [120, 30], config: [40, 10], expected: [120, 30] },
  { name: "config.width used when stdout lacks columns", columns: null, config: [100, 50], expected: [100, 50] },
  {
    name: "config.width used when stdout reports zero columns",
    columns: [0, 0],
    config: [100, 50],
    expected: [100, 50],
  },
  { name: "defaults 80x24 when no stdout columns and no config", columns: null, config: null, expected: [80, 24] },
  {
    name: "defaults 80x24 when stdout reports zero columns and no config",
    columns: [0, 0],
    config: null,
    expected: [80, 24],
  },
])("dimensions: $name", async ({ columns, config, expected }) => {
  const renderer = await createCliRenderer({
    stdin: createTestStdin(),
    stdout: columns ? createCollectingStdout(columns[0], columns[1]) : createPlainStdout(),
    ...(config && { width: config[0], height: config[1] }),
    bufferedOutput: "memory",
  })
  destroyFns.push(() => renderer.destroy())
  expect([renderer.width, renderer.height]).toEqual(expected)
})

// ---- Duck-typed stream capabilities ----

test("stdin without setRawMode: start/suspend/resume/destroy all succeed", async () => {
  const stdin = createTestStdin() // Readable has no setRawMode
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
    bufferedOutput: "memory",
  })

  await renderer.suspend()
  await renderer.resume()
  expect(() => renderer.destroy()).not.toThrow()
  await renderer.closed
})

// ---- Public resize API ----

test("resize(w, h) updates dimensions and fires RESIZE event", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
    bufferedOutput: "memory",
  })
  destroyFns.push(() => renderer.destroy())

  let eventFired = false
  let eventW = 0
  let eventH = 0
  renderer.on(CliRenderEvents.RESIZE, (w: number, h: number) => {
    eventFired = true
    eventW = w
    eventH = h
  })

  renderer.resize(120, 40)

  expect(eventFired).toBe(true)
  expect(eventW).toBe(120)
  expect(eventH).toBe(40)
  expect(renderer.width).toBe(120)
  expect(renderer.height).toBe(40)
})

test("resize() and setSelectionColors() after destroy are no-ops", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
    bufferedOutput: "memory",
  })

  renderer.destroy()
  expect(() => renderer.resize(100, 50)).not.toThrow()
  await renderer.closed
  expect(() => renderer.setSelectionColors("#ff0000", undefined)).not.toThrow()
})

// ---- Session teardown ----

test("Session teardown after successful setup releases listeners without closing borrowed streams", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
  })
  expect(() => renderer.destroy()).not.toThrow()
  await renderer.closed
  expect(renderer.nativeScene.driver.disposed).toBe(true)
  expect(stdin.listenerCount("data")).toBe(0)
  for (const event of ["error", "close", "finish", "drain"]) expect(stdout.listenerCount(event)).toBe(0)
  expect(stdout.destroyed).toBe(false)
  expect(stdout.writableEnded).toBe(false)
})

// ---- Destroy resilience ----

// A cooked tty echoes mouse reports, so raw mode covers the bytes that turn mouse tracking off on destroy and suspend,
// and on on resume. Each entry is a raw-mode switch, noting whether the sink already holds the mouse off (or on) bytes
// and whether the Session has finished its close; a switch on a timer that fires before the bytes fails the held rows.
const rawModeActions: Record<string, (renderer: CliRenderer) => Promise<unknown>> = {
  destroy: (renderer) => (renderer.destroy(), renderer.closed),
  "destroy behind held output": (renderer) => (renderer.destroy(), renderer.closed),
  suspend: (renderer) => renderer.suspend(),
  "suspend behind held output": (renderer) => renderer.suspend(),
  "failing suspend": (renderer) => (
    spyOn(renderer.nativeScene.driver, "suspend").mockRejectedValue(0), renderer.suspend()
  ),
  "destroy during suspend": (renderer) => (renderer.suspend().catch(() => {}), renderer.destroy(), renderer.closed),
  // Until the suspension settles the exit-signal handler destroys; with no handler the signal would kill the process.
  // SIGUSR2 is in no default list, so renderers that other files leave behind don't listen.
  "signal during suspend": async (renderer) => (
    renderer.suspend().catch(() => {}), process.emit("SIGUSR2") && renderer.closed
  ),
  // The footer change applies as the transition clears, and its resize listener resumes in that turn.
  "footer resize during a suspension": async (renderer) => {
    renderer.screenMode = "split-footer"
    void renderer.suspend()
    renderer.footerHeight = 5
    await new Promise((resolve) => renderer.once(CliRenderEvents.RESIZE, () => resolve(renderer.resume())))
  },
  resume: (renderer) => renderer.resume(),
  "failing resume": (renderer) => renderer.resume().catch(() => {}),
  "resume after destroy": (renderer) => (renderer.destroy(), renderer.closed.then(() => renderer.resume())),
  // The first Ctrl+C destroys; the second reaches the exit handler after destroy().
  "two Ctrl+C presses": (renderer) => (renderer.stdin.push("\x03\x03"), renderer.closed),
}
test.each<{ action: string; sync: string[]; settled: string[] }>([
  { action: "destroy", sync: [], settled: ["off after mouse bytes after close"] },
  { action: "destroy behind held output", sync: [], settled: ["off after mouse bytes after close"] },
  { action: "suspend", sync: [], settled: ["off after mouse bytes"] },
  { action: "suspend behind held output", sync: [], settled: ["off after mouse bytes"] },
  { action: "failing suspend", sync: [], settled: ["off"] },
  { action: "destroy during suspend", sync: [], settled: ["off after mouse bytes after close"] },
  { action: "signal during suspend", sync: [], settled: ["off after mouse bytes after close"] },
  { action: "footer resize during a suspension", sync: [], settled: ["off after mouse bytes", "on"] },
  { action: "resume", sync: ["on"], settled: ["on"] },
  { action: "failing resume", sync: [], settled: [] },
  { action: "resume after destroy", sync: [], settled: ["off after close"] },
  { action: "two Ctrl+C presses", sync: [], settled: ["off after mouse bytes after close"] },
])("$action switches raw mode on the far side of the mouse mode bytes", async ({ action, sync, settled }) => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)
  const rawMode: string[] = []
  let failRawMode = false
  let driver: NativeSession | undefined
  stdin.setRawMode = (enabled) => {
    if (enabled && failRawMode) throw new Error("EIO")
    const mouseBytes = stdout.text().includes(enabled ? "\x1b[?1000h" : "\x1b[?1000l")
    const closed = driver?.disposed === true
    rawMode.push(`${enabled ? "on" : "off"}${mouseBytes ? " after mouse bytes" : ""}${closed ? " after close" : ""}`)
    return stdin
  }
  const listeners = process.listenerCount("SIGUSR2") + process.listenerCount("SIGTSTP")
  const renderer = await createCliRenderer({ stdin, stdout, exitSignals: ["SIGUSR2"] })
  driver = renderer.nativeScene.driver
  try {
    if (action.includes("resume")) await renderer.suspend()
    stdout.clear()
    rawMode.length = 0
    failRawMode = action === "failing resume"
    if (action.endsWith("held output")) {
      stdout.hold()
      renderer.root.add(new TextRenderable(renderer, { content: "x" }))
      await settleUntil(() => stdout.pendingWrite)
    }
    const done = rawModeActions[action]!(renderer).catch((error: Error) => error.message)
    const log = [...rawMode]
    stdout.release()
    await done
    await renderer.idle()
    const suspended = renderer.controlState === "explicit_suspended"
    const exitListeners = process.listenerCount("SIGUSR2") + process.listenerCount("SIGTSTP") - listeners
    expect({ sync: log, settled: rawMode, suspended, exitListeners }).toEqual({
      sync,
      settled,
      suspended: action.includes("suspend") || ["failing resume", "resume after destroy"].includes(action),
      // A settled suspension leaves signals to the next program; a resumed renderer takes them back.
      exitListeners: Number(action === "resume" || action.startsWith("footer")),
    })
  } finally {
    renderer.destroy()
    await renderer.closed
  }
})

test("constructor cleans up listeners when input setup fails", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)
  const calls: boolean[] = []
  const processEvents = ["warning", "uncaughtException", "unhandledRejection", "beforeExit"] as const
  const listenerCounts = new Map(processEvents.map((event) => [event, process.listenerCount(event)]))

  stdin.setRawMode = (enabled) => {
    calls.push(enabled)
    if (enabled) {
      throw new Error("raw mode setup failed")
    }
    return stdin
  }

  await expect(
    createCliRenderer({
      stdin,
      stdout,
      exitSignals: [],
    }),
  ).rejects.toThrow("raw mode setup failed")

  expect(calls).toEqual([true, false])
  expect(stdin.listenerCount("data")).toBe(0)
  for (const event of processEvents) {
    expect(process.listenerCount(event)).toBe(listenerCounts.get(event) ?? 0)
  }
})

test("destroy releases resources when the Session output pump throws", async () => {
  const stdin = createTestStdin()
  const stdout = createCollectingStdout(80, 24)

  const renderer = await createCliRenderer({
    stdin,
    stdout,
  })

  const driver = renderer.nativeScene.driver
  const failure = new Error("simulated output pump failure")
  const pump = spyOn(driver.renderLib, "sessionPump").mockImplementation(() => {
    throw failure
  })
  const errors = spyOn(console, "error").mockImplementation(() => {})
  try {
    expect(() => renderer.destroy()).not.toThrow()
    await expect(renderer.closed).rejects.toThrow(failure)
    expect(pump).toHaveBeenCalled()
    expect(driver.disposed).toBe(true)
    expect(renderer.root.isDestroyed).toBe(true)
    expect(stdin.listenerCount("data")).toBe(0)
    for (const event of ["error", "close", "finish", "drain"]) expect(stdout.listenerCount(event)).toBe(0)
  } finally {
    pump.mockRestore()
    errors.mockRestore()
    renderers.delete(renderer)
  }
})

// Leaving raw mode logs every failure but EIO, which a hung-up terminal gives. Node: "setRawMode EIO", Bun: "... errno: 5".
test("leaving raw mode logs every failure but EIO", async () => {
  const stdin = createTestStdin()
  const renderer = await createCliRenderer({ stdin, stdout: createCollectingStdout() })
  const { setRawMode } = stdin
  const errors = spyOn(console, "error").mockImplementation(() => {})
  try {
    for (const [code, errno] of Object.entries(constants.errno)) {
      for (const error of [
        Object.assign(new Error(`setRawMode ${code}`), { code }),
        new Error(`setRawMode failed with errno: ${errno}`),
      ]) {
        stdin.setRawMode = () => {
          throw error
        }
        errors.mockClear()
        ;(renderer as any).leaveRawMode()
        expect([code, errors.mock.calls]).toEqual([code, code === "EIO" ? [] : [["Error disabling raw mode:", error]]])
      }
    }
  } finally {
    stdin.setRawMode = setRawMode
    errors.mockRestore()
  }
})
