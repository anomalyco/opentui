import { createServer, type Server } from "node:http"
import { readFile } from "node:fs/promises"

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { OptimizedBuffer } from "../buffer.js"
import { ImageLoadError, NativeImage, NativeImagePool, type ExtractOptions } from "../image.js"
import { createCliRenderer } from "../renderer.js"
import { ImageRenderable, resolveImageRenderProtocol, type ImageFit } from "../renderables/Image.js"
import { TextRenderable } from "../renderables/Text.js"
import { RGBA } from "../lib/RGBA.js"
import { createTestRenderer, type TestRenderer, type TestRendererSetup } from "../testing/test-renderer.js"
import { createTestStdin, TestWriteStream } from "../testing/test-streams.js"
import { createTerminalCapabilities } from "../testing/terminal-capabilities.js"
import type { RenderContext, TerminalCapabilities } from "../types.js"

const FIXTURES = new URL("./fixtures/images/", import.meta.url)

async function readBase64Fixture(name: string): Promise<Uint8Array> {
  return Uint8Array.from(
    Buffer.from(
      (await readFile(new URL(`../../../native/src/tests/fixtures/${name}`, import.meta.url), "utf8")).trim(),
      "base64",
    ),
  )
}

function corruptFirstPngIdat(png: Uint8Array): Uint8Array {
  const result = png.slice()
  let offset = 8
  while (offset + 12 <= result.length) {
    const length = new DataView(result.buffer, result.byteOffset + offset, 4).getUint32(0)
    const type = new TextDecoder().decode(result.subarray(offset + 4, offset + 8))
    if (type === "IDAT") {
      result[offset + 8] ^= 0xff
      let crc = 0xffffffff
      for (const byte of result.subarray(offset + 4, offset + 8 + length)) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
      }
      new DataView(result.buffer).setUint32(offset + 8 + length, (crc ^ 0xffffffff) >>> 0)
      return result
    }
    offset += length + 12
  }
  throw new Error("fixture has no IDAT chunk")
}

class ImageOutputStream extends TestWriteStream {
  readonly writes: Buffer[] = []

  override _write(chunk: any, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.writes.push(Buffer.from(chunk))
    callback()
  }

  take(): Buffer {
    const output = Buffer.concat(this.writes)
    this.writes.length = 0
    return output
  }
}

function flushWritable(stdout: NodeJS.WritableStream): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    stdout.write(Buffer.alloc(0), (error) => (error ? reject(error) : resolve()))
  })
}

async function within<T>(promise: Promise<T>, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), 2_000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) return
  const closed = new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  server.closeAllConnections()
  await closed
}

describe("ImageRenderable image loading", () => {
  let setup: TestRendererSetup
  let renderer: TestRenderer

  beforeEach(async () => {
    setup = await createTestRenderer({})
    renderer = setup.renderer
  })

  afterEach(() => {
    renderer.destroy()
  })

  test("loads encoded bytes and retains the image", async () => {
    const loaded: string[] = []
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      onLoad: (image) => loaded.push(image.info().format),
    })
    await renderable.loadPromise
    const image = renderable.image!
    try {
      // The scene binds the decoded handle itself: no second native copy in the renderer's Context.
      const { renderLib, context } = renderer.nativeScene.resourceContext
      expect(image._getContextHandle(renderLib, context)).toBe(image.ptr)
      expect(renderable.loading).toBe(false)
      expect(renderable.loadError).toBeNull()
      expect(image.info().format).toBe("png")
      expect(loaded).toEqual(["png"])
    } finally {
      renderable.destroy()
    }
    expect(() => image.info()).toThrow("disposed")
  })

  test("retains native image sources synchronously and loads them asynchronously", async () => {
    const source = NativeImage.fromRgba(Uint8Array.of(12, 34, 56, 255), 1, 1)
    let loaded = false
    const renderable = new ImageRenderable(renderer, {
      source,
      onLoad: () => {
        loaded = true
      },
    })

    expect(loaded).toBe(false)
    expect(() => source.takeRaw()).toThrow("native buffers retain the image")
    source.dispose()
    await renderable.loadPromise
    try {
      expect(loaded).toBe(true)
      expect([...renderable.image!.raw().data]).toEqual([12, 34, 56, 255])
    } finally {
      renderable.destroy()
    }
  })

  test("releases retained native sources on replacement and destruction", async () => {
    const first = NativeImage.fromRgba(Uint8Array.of(1, 2, 3, 255), 1, 1)
    const second = NativeImage.fromRgba(Uint8Array.of(4, 5, 6, 255), 1, 1)
    const renderable = new ImageRenderable(renderer, { source: first })
    await renderable.loadPromise

    renderable.source = second
    await renderable.loadPromise
    const firstRaw = first.takeRaw()
    firstRaw.dispose()
    renderable.destroy()
    const secondRaw = second.takeRaw()
    secondRaw.dispose()
    expect(() => Object.assign(renderable, { fit: "cover", protocol: "blocks", source: undefined })).not.toThrow()
  })

  test("reports disposed native image sources asynchronously", async () => {
    const source = NativeImage.fromRgba(Uint8Array.of(1, 2, 3, 255), 1, 1)
    source.dispose()
    const errors: unknown[] = []
    const renderable = new ImageRenderable(renderer, { source, onError: (error) => errors.push(error) })

    expect(errors).toHaveLength(0)
    await renderable.loadPromise
    try {
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(Error)
      expect(renderable.image).toBeNull()
    } finally {
      renderable.destroy()
    }
  })

  test("captures image cells with their fallback glyphs", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      protocol: "blocks",
      position: "absolute",
      width: 1,
      height: 1,
    })
    renderer.root.add(renderable)
    await renderable.loadPromise
    await setup.renderOnce()

    try {
      expect(setup.captureCharFrame().trim()).toBe("█")
      expect(setup.captureSpans().lines[0].spans[0].text).toBe("█")
    } finally {
      renderable.destroy()
    }
  })

  test("defaults to aspect-preserving fit", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
    })
    await renderable.loadPromise
    try {
      expect(renderable.fit).toBe("fit")
      expect(renderable.getFittedSize(60, 40, 2)).toEqual({ width: 60, height: 30 })
    } finally {
      renderable.destroy()
    }
  })

  test("calculates fit, cover, and fill using terminal cell aspect", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      fit: "cover",
    })
    await renderable.loadPromise
    try {
      expect(renderable.getFittedSize(60, 40, 2)).toEqual({ width: 80, height: 40 })
      renderable.fit = "fill"
      expect(renderable.getFittedSize(60, 40, 2)).toEqual({ width: 60, height: 40 })
    } finally {
      renderable.destroy()
    }
  })

  test("renders the centered source crop for cover", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("orientation.jpg", FIXTURES)),
      fit: "cover",
      protocol: "blocks",
      position: "absolute",
      width: 2,
      height: 2,
    })
    renderer.root.add(renderable)
    await renderable.loadPromise
    await setup.renderOnce()

    const imageSpans = setup.captureSpans().lines[0].spans.filter((span) => span.text === "▀")
    expect(imageSpans).toHaveLength(2)
    const reds = imageSpans.map((span) => span.fg.toInts()[0])
    expect(reds[0]).toBeGreaterThan(64)
    expect(reds[1]).toBeLessThan(192)
    expect(reds[0]).toBeLessThan(reds[1])
  })

  // A crop paints like the extracted region, with fit applied to it, in native and host paint. A crop
  // that is not valid for the image reports through onError and the node paints the whole image.
  class HostImage extends ImageRenderable {
    protected renderSelf(buffer: OptimizedBuffer): void {
      super.renderSelf(buffer)
    }
  }
  test.each<[string, ExtractOptions, ImageFit, string]>([
    ["full", { left: 0, top: 0, width: 4, height: 3 }, "fill", ""],
    ["corner", { left: 3, top: 1, width: 1, height: 2 }, "fill", ""],
    ["1x1", { left: 2, top: 0, width: 1, height: 1 }, "fill", ""],
    ["odd sizes", { left: 1, top: 1, width: 3, height: 2 }, "fill", ""],
    ["fit over", { left: 0, top: 0, width: 1, height: 3 }, "fit", ""],
    ["cover over wide", { left: 1, top: 1, width: 3, height: 2 }, "cover", ""],
    ["cover over tall", { left: 2, top: 1, width: 1, height: 2 }, "cover", ""],
    ["out of bounds", { left: 2, top: 0, width: 3, height: 1 }, "fit", "outside the 4x3 source"],
    ["zero size", { left: 0, top: 0, width: 0, height: 1 }, "fill", "positive u32 width"],
    ["zero height", { left: 0, top: 0, width: 1, height: 0 }, "fill", "positive u32 width"],
  ])("crop %s paints like the extracted region", async (_, crop, fit, error) => {
    const red = Uint8Array.from({ length: 48 }, (_, index) => (index % 4 === 0 ? 20 + 5 * index : 255))
    const image = NativeImage.fromRgba(red, 4, 3)
    const paint = async (Image: typeof ImageRenderable, source: NativeImage, crop?: ExtractOptions) => {
      const errors: unknown[] = []
      const node = new Image(renderer, { source, crop, fit, protocol: "blocks", width: 4, height: 2 })
      node.onError = (error) => errors.push(error)
      const failed = (event: { error: Error }) => errors.push(event.error)
      renderer.on("render:error", failed)
      renderer.root.add(node)
      await node.loadPromise
      await setup.renderOnce()
      const spans = setup.captureSpans()
      renderer.off("render:error", failed)
      node.destroy()
      return { spans, errors: errors.map((reported) => (reported as Error).message.includes(error)), crop: node.crop }
    }
    try {
      const region = error ? image : image.extract(crop)
      const expected = await paint(ImageRenderable, region)
      for (const Image of [ImageRenderable, HostImage]) {
        expect(await paint(Image, image, crop)).toEqual({
          spans: expected.spans,
          errors: error ? [true] : [],
          crop: error.includes("u32") ? undefined : crop,
        })
      }
      if (region !== image) region.dispose()
    } finally {
      image.dispose()
    }
  })

  test("a crop change applies to the loaded image and a rejected one keeps the previous crop", async () => {
    const errors: unknown[] = []
    const source = NativeImage.fromRgba(new Uint8Array(4 * 4 * 4), 4, 4)
    const renderable = new ImageRenderable(renderer, { source, onError: (error) => errors.push(error) })
    // The renderable retains the source; this reference must still be disposed.
    source.dispose()
    await renderable.loadPromise
    renderable.crop = { left: 2, top: 0, width: 2, height: 1 }
    expect(renderable.getFittedSize(4, 4, 1)).toEqual({ width: 4, height: 2 })
    renderable.crop = { left: 3, top: 0, width: 2, height: 1 }
    await Promise.resolve()
    expect(errors).toHaveLength(1)
    expect(renderable.crop).toEqual({ left: 2, top: 0, width: 2, height: 1 })
    // A change of top or height alone is a change.
    renderable.crop = { left: 2, top: 1, width: 2, height: 1 }
    renderable.crop = { left: 2, top: 1, width: 2, height: 2 }
    expect(renderable.crop).toEqual({ left: 2, top: 1, width: 2, height: 2 })
    renderable.crop = null
    expect(renderable.getFittedSize(4, 4, 1)).toEqual({ width: 4, height: 4 })
    // A crop set while a larger source loads is checked against that source.
    const larger = NativeImage.fromRgba(new Uint8Array(8 * 6 * 4), 8, 6)
    renderable.source = larger
    larger.dispose()
    renderable.crop = { left: 4, top: 3, width: 4, height: 3 }
    await renderable.loadPromise
    expect(renderable.crop).toEqual({ left: 4, top: 3, width: 4, height: 3 })
    expect(errors).toHaveLength(1)
    renderable.destroy()
  })

  test("clears a buffered image from rendered output when its source is cleared", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      buffered: true,
      protocol: "blocks",
      position: "absolute",
      width: 2,
      height: 1,
    })
    renderer.root.add(renderable)
    await renderable.loadPromise
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("█")

    renderable.source = undefined
    await setup.renderOnce()

    expect(setup.captureCharFrame()).not.toContain("█")
  })

  test("clears the previous buffered image placement before rerendering", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      buffered: true,
      protocol: "blocks",
      fit: "fill",
      position: "absolute",
      width: 4,
      height: 4,
    })
    renderer.root.add(renderable)
    await renderable.loadPromise
    await setup.renderOnce()
    expect(setup.captureCharFrame().split("\n", 1)[0].slice(0, 4)).toBe("████")

    renderable.fit = "fit"
    await setup.renderOnce()

    const lines = setup.captureCharFrame().split("\n")
    expect(lines[0].slice(0, 4)).toBe("    ")
    expect(lines[1].slice(0, 4)).toBe("████")
    expect(lines[3].slice(0, 4)).toBe("    ")
  })

  test("draws buffered image hooks around the image in its own buffer", async () => {
    const white = RGBA.fromInts(255, 255, 255)
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      buffered: true,
      protocol: "blocks",
      fit: "fill",
      position: "absolute",
      left: 1,
      width: 4,
      height: 2,
      renderBefore(buffer) {
        buffer.drawText("B", 0, 1, white)
      },
      renderAfter(buffer) {
        buffer.drawText("XY", 0, 0, white)
      },
    })
    renderer.root.add(renderable)
    await renderable.loadPromise
    await setup.renderOnce()

    const lines = setup.captureCharFrame().split("\n")
    expect(lines[0].slice(0, 5)).toBe(" XY██")
    expect(lines[1].slice(0, 5)).toBe(" ████")
  })

  test("preserves lower content beneath a zero-opacity image", async () => {
    const text = new TextRenderable(renderer, {
      content: "OK",
      position: "absolute",
      width: 2,
      height: 1,
    })
    const image = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      protocol: "blocks",
      opacity: 0,
      position: "absolute",
      width: 2,
      height: 1,
    })
    renderer.root.add(text)
    renderer.root.add(image)
    await image.loadPromise
    await setup.renderOnce()

    expect(setup.captureCharFrame().split("\n", 1)[0].slice(0, 2)).toBe("OK")
  })

  test("exposes requested and effective image protocols", async () => {
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      protocol: "blocks",
    })
    await renderable.loadPromise
    try {
      expect(renderable.protocol).toBe("blocks")
      expect(renderable.effectiveProtocol).toBe("blocks")
      renderable.protocol = "kitty"
      expect(renderable.effectiveProtocol).toBe("kitty")
      renderable.protocol = "auto"
      expect(renderable.effectiveProtocol).toBe("blocks")
    } finally {
      renderable.destroy()
    }
  })

  test("resolves automatic and configured image protocols", () => {
    expect(resolveImageRenderProtocol("sixel", null, false)).toBe("blocks")
    expect(resolveImageRenderProtocol("auto", createTerminalCapabilities({ image_protocol: "sixel" }), false)).toBe(
      "blocks",
    )
    expect(resolveImageRenderProtocol("auto", createTerminalCapabilities({ kitty_graphics: true }), false)).toBe(
      "kitty",
    )
    expect(resolveImageRenderProtocol("auto", createTerminalCapabilities({ sixel: true }), true)).toBe("sixel")

    // In tmux, Kitty becomes blocks and every other choice is the one outside tmux.
    const protocols = ["auto", "kitty", "sixel", "blocks"] as const
    for (const requested of protocols) {
      for (const image_protocol of protocols) {
        const outside = createTerminalCapabilities({ image_protocol, kitty_graphics: true })
        const choice = resolveImageRenderProtocol(requested, outside, true)
        const inTmux = resolveImageRenderProtocol(requested, { ...outside, multiplexer: "tmux" }, true)
        expect(inTmux).toBe(choice === "kitty" ? "blocks" : choice)
      }
    }

    // In auto, xterm.js chooses what it would choose without Kitty graphics.
    const terminal = { name: "xterm.js", from_xtversion: true }
    for (const sixel of [false, true]) {
      const choose = (kitty_graphics: boolean) =>
        resolveImageRenderProtocol("auto", createTerminalCapabilities({ kitty_graphics, sixel, terminal }), true)
      expect(choose(true)).toBe(choose(false))
    }
  })

  test("renders Kitty and Sixel bytes through custom output", async () => {
    const stdin = createTestStdin()
    const stdout = new ImageOutputStream(8, 4) as ImageOutputStream & NodeJS.WriteStream
    const outputRenderer = await createCliRenderer({ stdin, stdout, consoleMode: "disabled" })
    try {
      await flushWritable(stdout)
      stdout.take()

      stdin.emit("data", Buffer.from("\x1b_Gi=31337;OK\x1b\\"))
      const image = new ImageRenderable(outputRenderer, {
        source: await readFile(new URL("rgba.png", FIXTURES)),
        protocol: "auto",
        position: "absolute",
        width: 2,
        height: 1,
      })
      outputRenderer.root.add(image)
      await image.loadPromise
      outputRenderer.requestRender()
      await outputRenderer.idle()
      await flushWritable(stdout)
      expect(stdout.take().toString("binary")).toContain("\x1b_G")

      image.protocol = "sixel"
      stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
      await outputRenderer.idle()
      await flushWritable(stdout)
      expect(stdout.take().toString("binary")).toContain("\x1bP0;1;0q")
    } finally {
      outputRenderer.destroy()
    }
  })

  for (const protocol of ["kitty", "sixel"] as const) {
    test(`reused pool storage refreshes ${protocol} output on a demand-driven renderer`, async () => {
      const stdin = createTestStdin()
      const stdout = new ImageOutputStream(8, 4) as ImageOutputStream & NodeJS.WriteStream
      const outputRenderer = await createCliRenderer({ stdin, stdout, consoleMode: "disabled" })
      const pool = new NativeImagePool({ width: 1, height: 1 })
      const pixels = new Uint8Array(4)
      try {
        stdin.emit("data", Buffer.from("\x1b[4;80;80t"))
        const renderable = new ImageRenderable(outputRenderer, {
          protocol,
          fit: "fill",
          position: "absolute",
          width: 1,
          height: 1,
        })
        outputRenderer.root.add(renderable)
        await outputRenderer.idle()
        await flushWritable(stdout)
        stdout.take()

        for (let index = 0; index < pool.capacity + 1; index++) {
          pixels[0] = 255 - index * 25
          pixels[1] = index * 25
          pixels[2] = index * 13
          pixels[3] = 255
          const frame = pool.publishRgba(pixels)
          expect(frame).not.toBeNull()
          if (protocol === "kitty") frame!.ensureEncodedPng()
          renderable.source = frame!
          frame!.dispose()
          await renderable.loadPromise
          // source publication must schedule its own render, without requestRender().
          await outputRenderer.idle()
          await flushWritable(stdout)
          const output = stdout.take().toString("binary")
          if (protocol === "kitty") {
            const payload = output.match(/\x1b_Ga=t,f=100,[^;]*;([^\x1b]+)/)?.[1]
            expect(payload).toBeDefined()
            const decoded = NativeImage.decode(Buffer.from(payload!, "base64"))
            try {
              expect(decoded.raw().data).toEqual(pixels)
            } finally {
              decoded.dispose()
            }
          } else {
            expect(output).toContain("\x1bP0;1;0q")
            const color = [...pixels.subarray(0, 3)].map((channel) => Math.round((channel * 100) / 255)).join(";")
            expect(output).toContain(`;2;${color}`)
          }
        }
      } finally {
        outputRenderer.destroy()
        pool.dispose()
      }
    })
  }

  test("canceled native source loads and destruction release pool slots", async () => {
    const pool = new NativeImagePool({ width: 1, height: 1, capacity: 2 })
    const onLoad = mock(() => {})
    const renderable = new ImageRenderable(renderer, { onLoad })
    const pixels = Uint8Array.of(1, 2, 3, 255)
    const frames: Array<NativeImage | null> = []
    try {
      for (let index = 0; index < pool.capacity + 1; index++) {
        const frame = pool.publishRgba(pixels)!
        expect(frame).not.toBeNull()
        renderable.source = frame
        frame.dispose()
      }
      renderable.destroy()
      await renderable.loadPromise
      expect(onLoad).not.toHaveBeenCalled()
      for (let index = 0; index < pool.capacity; index++) frames.push(pool.publishRgba(pixels))
      expect(frames).not.toContain(null)
    } finally {
      for (const frame of frames) frame?.dispose()
      renderable.destroy()
      pool.dispose()
    }
  })

  test("passes an ICC PNG with corrupt pixel data through to Kitty unchanged", async () => {
    const stdin = createTestStdin()
    const stdout = new ImageOutputStream(8, 4) as ImageOutputStream & NodeJS.WriteStream
    const outputRenderer = await createCliRenderer({ stdin, stdout, consoleMode: "disabled" })
    try {
      await flushWritable(stdout)
      stdout.take()
      stdin.emit("data", Buffer.from("\x1b_Gi=31337;OK\x1b\\"))

      const png = corruptFirstPngIdat(await readBase64Fixture("display-p3.png.base64"))
      const renderable = new ImageRenderable(outputRenderer, {
        source: png,
        protocol: "auto",
        position: "absolute",
        width: 3,
        height: 1,
      })
      outputRenderer.root.add(renderable)
      await renderable.loadPromise
      outputRenderer.requestRender()
      await outputRenderer.idle()
      await flushWritable(stdout)

      const output = stdout.take().toString("binary")
      expect(renderable.loadError).toBeNull()
      expect(output).toContain("a=t,f=100")
      expect(output).toContain(Buffer.from(png).toString("base64"))
      renderable.destroy()
    } finally {
      outputRenderer.destroy()
    }
  })

  test("accepts legacy capability and render context shapes", () => {
    const { image_protocol: _, ...legacyCapabilities } = createTerminalCapabilities({ kitty_graphics: true })
    const capabilities: TerminalCapabilities = legacyCapabilities
    const omitted = new Set<PropertyKey>(["terminalWidth", "terminalHeight", "resolution"])
    const legacyContext: Omit<RenderContext, "terminalWidth" | "terminalHeight" | "resolution"> = new Proxy(renderer, {
      get: (target, property, receiver) =>
        omitted.has(property) ? undefined : Reflect.get(target, property, receiver),
    })
    const renderable = new ImageRenderable(legacyContext, {})

    expect(resolveImageRenderProtocol("auto", capabilities, false)).toBe("kitty")
    expect((legacyContext as RenderContext).resolution).toBeUndefined()
    expect(renderable.cellAspectRatio).toBe(2)
    renderable.destroy()
  })

  test("reports decode failures without installing an image", async () => {
    const onError = mock(() => {})
    const renderable = new ImageRenderable(renderer, {
      source: Uint8Array.of(1, 2, 3),
      onError,
    })
    await renderable.loadPromise
    try {
      expect(renderable.loading).toBe(false)
      expect(renderable.image).toBeNull()
      expect(renderable.loadError).toBeDefined()
      expect(onError).toHaveBeenCalledTimes(1)
    } finally {
      renderable.destroy()
    }
  })

  test("reports Response stream failures after reading begins", async () => {
    const cause = new Error("stream failed")
    const errors: unknown[] = []
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Uint8Array.of(1, 2, 3))
          controller.error(cause)
        },
      }),
    )
    const renderable = new ImageRenderable(renderer, {
      source: response,
      onError: (error) => errors.push(error),
    })

    await renderable.loadPromise
    try {
      expect(renderable.loading).toBe(false)
      expect(renderable.image).toBeNull()
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(ImageLoadError)
      expect((errors[0] as ImageLoadError).code).toBe("network")
      expect((errors[0] as ImageLoadError).cause).toBe(cause)
      expect(response.body?.locked).toBe(false)
    } finally {
      renderable.destroy()
    }
  })

  test("propagates callback exceptions through loadPromise after settling state", async () => {
    const loaded = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      onLoad: () => {
        throw new Error("onLoad failed")
      },
    })
    try {
      await expect(loaded.loadPromise!).rejects.toThrow("onLoad failed")
      expect(loaded.loading).toBe(false)
      expect(loaded.image).not.toBeNull()
    } finally {
      loaded.destroy()
    }

    const failed = new ImageRenderable(renderer, {
      source: Uint8Array.of(1, 2, 3),
      onError: () => {
        throw new Error("onError failed")
      },
    })
    try {
      await expect(failed.loadPromise!).rejects.toThrow("onError failed")
      expect(failed.loading).toBe(false)
      expect(failed.loadError).toBeDefined()
    } finally {
      failed.destroy()
    }
  })

  test("replaces images atomically and disposes the previous image", async () => {
    const renderable = new ImageRenderable(renderer, { source: await readFile(new URL("rgba.png", FIXTURES)) })
    await renderable.loadPromise
    const previous = renderable.image
    renderable.source = await readFile(new URL("transparent.gif", FIXTURES))
    expect(renderable.image).toBe(previous)
    await renderable.loadPromise
    try {
      expect(renderable.image?.info().format).toBe("gif")
      expect(() => previous?.raw()).toThrow("disposed")
    } finally {
      renderable.destroy()
    }
  })

  test("keeps the previous image when a replacement fails", async () => {
    const onError = mock(() => {})
    const renderable = new ImageRenderable(renderer, {
      source: await readFile(new URL("rgba.png", FIXTURES)),
      onError,
    })
    await renderable.loadPromise
    const previous = renderable.image
    renderable.source = Uint8Array.of(1, 2, 3)
    await renderable.loadPromise
    try {
      expect(renderable.image).toBe(previous)
      expect(previous?.raw().data.byteLength).toBeGreaterThan(0)
      expect(onError).toHaveBeenCalledTimes(1)
    } finally {
      renderable.destroy()
    }
  })

  test("clearing the source aborts loading and disposes the retained image", async () => {
    const png = await readFile(new URL("rgba.png", FIXTURES))
    const requestStarted = Promise.withResolvers<void>()
    const requestAborted = Promise.withResolvers<void>()
    const socketClosed = Promise.withResolvers<void>()
    let requestWasAborted = false
    let socketWasClosed = false
    const server = createServer((request) => {
      request.once("aborted", () => {
        requestWasAborted = true
        requestAborted.resolve()
      })
      request.socket.once("close", () => {
        socketWasClosed = true
        socketClosed.resolve()
      })
      requestStarted.resolve()
    })
    let renderable: ImageRenderable | undefined
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("missing test server address")
      renderable = new ImageRenderable(renderer, { source: png })
      await renderable.loadPromise
      const previous = renderable.image

      renderable.source = `http://127.0.0.1:${address.port}/pending`
      const pendingLoad = renderable.loadPromise
      if (!pendingLoad) throw new Error("missing pending image load")
      await within(requestStarted.promise, "server did not receive the pending image request")
      renderable.source = undefined
      await within(
        Promise.all([pendingLoad, requestAborted.promise, socketClosed.promise]),
        "image request was not aborted",
      )

      expect(renderable.image).toBeNull()
      expect(renderable.loading).toBe(false)
      expect(() => previous?.raw()).toThrow("disposed")
      expect(requestWasAborted).toBe(true)
      expect(socketWasClosed).toBe(true)
    } finally {
      renderable?.destroy()
      await closeServer(server)
    }
  })

  test("a newer source aborts the older request and replaces its image", async () => {
    const gif = await readFile(new URL("transparent.gif", FIXTURES))
    const requestStarted = Promise.withResolvers<void>()
    const requestAborted = Promise.withResolvers<void>()
    const socketClosed = Promise.withResolvers<void>()
    let requestWasAborted = false
    let socketWasClosed = false
    const server = createServer((request, response) => {
      if (request.url === "/slow") {
        request.once("aborted", () => {
          requestWasAborted = true
          requestAborted.resolve()
        })
        request.socket.once("close", () => {
          socketWasClosed = true
          socketClosed.resolve()
        })
        requestStarted.resolve()
      } else {
        response.setHeader("Connection", "close")
        response.end(gif)
      }
    })
    const onError = mock(() => {})
    let renderable: ImageRenderable | undefined
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("missing test server address")
      const base = `http://127.0.0.1:${address.port}`
      renderable = new ImageRenderable(renderer, { source: `${base}/slow`, onError })
      const olderLoad = renderable.loadPromise
      if (!olderLoad) throw new Error("missing older image load")
      await within(requestStarted.promise, "server did not receive the older image request")

      renderable.source = `${base}/fast`
      const newerLoad = renderable.loadPromise
      if (!newerLoad) throw new Error("missing newer image load")
      await within(
        Promise.all([olderLoad, newerLoad, requestAborted.promise, socketClosed.promise]),
        "older image request was not aborted",
      )

      expect(renderable.image?.info().format).toBe("gif")
      expect(onError).not.toHaveBeenCalled()
      expect(requestWasAborted).toBe(true)
      expect(socketWasClosed).toBe(true)
    } finally {
      renderable?.destroy()
      await closeServer(server)
    }
  })

  test("destroy aborts an in-flight load and prevents callbacks", async () => {
    const requestStarted = Promise.withResolvers<void>()
    const requestAborted = Promise.withResolvers<void>()
    const socketClosed = Promise.withResolvers<void>()
    let requestWasAborted = false
    let socketWasClosed = false
    const server = createServer((request) => {
      request.once("aborted", () => {
        requestWasAborted = true
        requestAborted.resolve()
      })
      request.socket.once("close", () => {
        socketWasClosed = true
        socketClosed.resolve()
      })
      requestStarted.resolve()
    })
    const onLoad = mock(() => {})
    const onError = mock(() => {})
    let renderable: ImageRenderable | undefined
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("missing test server address")
      renderable = new ImageRenderable(renderer, {
        source: `http://127.0.0.1:${address.port}/pending`,
        onLoad,
        onError,
      })
      const pendingLoad = renderable.loadPromise
      if (!pendingLoad) throw new Error("missing pending image load")
      await within(requestStarted.promise, "server did not receive the pending image request")

      renderable.destroy()
      await within(
        Promise.all([pendingLoad, requestAborted.promise, socketClosed.promise]),
        "image request was not aborted",
      )

      expect(renderable.image).toBeNull()
      expect(onLoad).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
      expect(requestWasAborted).toBe(true)
      expect(socketWasClosed).toBe(true)
    } finally {
      renderable?.destroy()
      await closeServer(server)
    }
  })
})
