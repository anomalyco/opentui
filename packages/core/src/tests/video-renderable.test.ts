import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"

import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { loadVideoDecoder, registerVideoDecoder } from "../zig.js"
import { BoxRenderable } from "../renderables/Box.js"
import { ScrollBoxRenderable } from "../renderables/ScrollBox.js"
import { VideoRenderable, type VideoMetadata } from "../renderables/Video.js"
import { createTestRenderer, type TestRenderer, type TestRendererSetup } from "../testing/test-renderer.js"

const FIXTURE = fileURLToPath(new URL("./fixtures/video/testsrc-160x90-24fps-2s.mp4", import.meta.url))
// Without an audio track, playback never opens an audio device.
const SILENT = fileURLToPath(new URL("./fixtures/video/testsrc-160x90-24fps-2s-video-only.mp4", import.meta.url))
const SWITCH = fileURLToPath(new URL("./fixtures/video/resolution-switch-160x90-to-6000x5000.mp4", import.meta.url))
const MISSING = fileURLToPath(new URL("./fixtures/video/missing.mp4", import.meta.url))

function findHostVideoDecoder(): string {
  if (process.env.OPENTUI_VIDEO_LIB_PATH) return resolve(process.env.OPENTUI_VIDEO_LIB_PATH)
  const { platform, arch } = process
  const musl = platform === "linux" && process.env.OPENTUI_LIBC === "musl"
  const file =
    platform === "darwin"
      ? "libopentui-video.dylib"
      : platform === "win32"
        ? "opentui-video.dll"
        : "libopentui-video.so"
  const variant = `${platform}-${arch}${musl ? "-musl" : ""}`
  const zigArch = arch === "x64" ? "x86_64" : "aarch64"
  const zigOs = platform === "darwin" ? "macos" : platform === "win32" ? "windows" : "linux"
  const zigDir = `${zigArch}-${zigOs}${musl ? "-musl" : ""}`
  // Walk up to packages/ so both src/tests and .node-test/src/tests find the built plugin.
  let dir = resolve(FIXTURE, "..")
  for (let i = 0; i < 8; i++) {
    for (const candidate of [
      resolve(dir, "native", "lib", zigDir, file),
      resolve(dir, "video", "node_modules", "@opentui", `video-${variant}`, file),
    ]) {
      if (existsSync(candidate)) return candidate
    }
    dir = resolve(dir, "..")
  }
  throw new Error(`Could not locate ${file}; build packages/native first or set OPENTUI_VIDEO_LIB_PATH`)
}

let hostVideoDecoder = ""

describe("VideoRenderable", () => {
  beforeAll(() => {
    hostVideoDecoder = findHostVideoDecoder()
    loadVideoDecoder(hostVideoDecoder)
  })
  let setup: TestRendererSetup
  let renderer: TestRenderer

  // Renders until the condition holds; playback follows the wall clock, so the first paint follows play() at once.
  async function renderUntil(condition: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 500 && !condition(); attempt++) {
      await setup.renderOnce()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(condition()).toBe(true)
  }

  // A playing video polls its state on the renderer's animation clock.
  const ticking = () => (renderer as any).animationTickers.size > 0

  beforeEach(async () => {
    setup = await createTestRenderer({ width: 20, height: 6 })
    renderer = setup.renderer
  })

  afterEach(() => {
    renderer.destroy()
  })

  test("reports unavailable with package hint when no decoder is registered", async () => {
    registerVideoDecoder(null)
    try {
      expect(() => registerVideoDecoder(0)).toThrow(RangeError)
      expect(() => registerVideoDecoder(0n)).toThrow(RangeError)
      const errors: Error[] = []
      const video = new VideoRenderable(renderer, { source: SILENT, onError: (error) => errors.push(error) })
      renderer.root.add(video)
      await renderUntil(() => errors.length > 0)
      expect(video.ready).toBe(false)
      expect(errors[0]?.message).toContain("unavailable")
      expect(errors[0]?.message).toContain("@opentui/video")
    } finally {
      loadVideoDecoder(hostVideoDecoder)
    }
  })

  test("replays owned vtable snapshot after caller overwrites buffer and rejects unvalidated init", () => {
    const testFile = fileURLToPath(import.meta.url)
    const ext = extname(testFile)
    const workspaceRoot = resolve(
      testFile,
      testFile.includes(`${sep}.node-test${sep}`) ? "../../../../../.." : "../../../../..",
    )
    const zigUrl = JSON.stringify(new URL(`../zig${ext}`, import.meta.url).href)
    const ffiUrl = JSON.stringify(new URL(`../platform/ffi${ext}`, import.meta.url).href)
    const assetsUrl = JSON.stringify(
      new URL(`../platform/runtime-assets.${process.versions.bun ? "bun" : "node"}${ext}`, import.meta.url).href,
    )
    const nodeArgs = process.versions.bun
      ? []
      : [
          "--permission",
          `--allow-fs-read=${workspaceRoot}`,
          `--allow-fs-read=${resolve(hostVideoDecoder, "..")}`,
          "--allow-ffi",
          "--experimental-ffi",
          "--input-type=module",
        ]
    const script = `
      const zig = await import(${zigUrl})
      const ffi = await import(${ffiUrl})
      const assets = await import(${assetsUrl})
      const corePath = await assets.resolveNativeLibraryPath()
      const plugin = ffi.dlopen(${JSON.stringify(hostVideoDecoder)}, { ot_video_decoder_vtable_get: { args: [], returns: "ptr" } })
      const raw = plugin.symbols.ot_video_decoder_vtable_get()
      const temp = new BigUint64Array(11)
      const owner = temp.buffer
      const view = new Uint8Array(owner)
      view.set(new Uint8Array(ffi.toArrayBuffer(raw, 0, 88)))
      zig.registerVideoDecoder(ffi.ptr(view))
      // Overwrite original header before switching render library; replay must use the owned copy.
      temp[0] = 0n
      zig.setRenderLibPath(corePath)
      zig.resolveRenderLib()
      console.log("replayed-ok")
      process.exit(0)`
    const run = spawnSync(process.execPath, [...nodeArgs, "-e", script], {
      env: { ...process.env, OPENTUI_VIDEO_LIB_PATH: "" },
      timeout: 10_000,
    })
    if (run.status !== 0) throw new Error(`replay child failed: ${run.stderr.toString()}`)
    expect(run.stdout.toString().trim()).toBe("replayed-ok")

    const failScript = `
      const zig = await import(${zigUrl})
      const ffi = await import(${ffiUrl})
      const buf = new BigUint64Array(11)
      void buf.buffer
      try { zig.registerVideoDecoder(ffi.ptr(new Uint8Array(buf.buffer))); console.log("unexpected-ok") }
      catch (e) { console.log("rejected:" + e.message) }
      process.exit(0)`
    const failRun = spawnSync(process.execPath, [...nodeArgs, "-e", failScript], {
      env: { ...process.env, OPENTUI_LIB_PATH: "/nonexistent/libopentui.so", OPENTUI_VIDEO_LIB_PATH: "" },
      timeout: 10_000,
    })
    expect(failRun.status).toBe(0)
    expect(failRun.stdout.toString().trim().startsWith("rejected:Failed to initialize OpenTUI render library")).toBe(
      true,
    )
  })

  test("opens metadata and paints the first frame natively while paused", async () => {
    let ready: VideoMetadata | undefined
    const video = new VideoRenderable(renderer, {
      source: FIXTURE,
      width: 20,
      height: 6,
      onReady: (metadata) => (ready = metadata),
    })
    renderer.root.add(video)
    expect(video.ready).toBe(true)
    expect(ready).toBeUndefined()
    await Promise.resolve()
    expect(ready).toEqual({ width: 160, height: 90, fps: 24, duration: expect.any(Number), hasAudio: true })
    expect(video.duration).toBeGreaterThan(1.9)
    expect(video.paused).toBe(true)
    expect(ticking()).toBe(false)
    await setup.renderOnce()
    expect(setup.captureCharFrame().trim().length).toBeGreaterThan(0)
    video.destroy()
    renderer.root.add(new VideoRenderable(renderer, { source: SILENT, width: 20, height: 6, buffered: true }))
    await setup.renderOnce()
    expect(setup.captureCharFrame().trim().length).toBeGreaterThan(0)
  })

  test("play ticks the animation clock and pause holds the position", async () => {
    const video = new VideoRenderable(renderer, { source: SILENT, width: 20, height: 6 })
    renderer.root.add(video)
    let played = 0
    video.onPlay = () => played++
    video.play()
    expect(played).toBe(1)
    expect(video.playing).toBe(true)
    expect(ticking()).toBe(true)
    // Adaptive quality only lowers Kitty decode sizes; full size is tier 0.
    expect(video.qualityTier).toBe(0)
    await renderUntil(() => video.currentTime > 0.1)
    video.pause()
    expect(video.playing).toBe(false)
    expect(ticking()).toBe(false)
    const position = video.currentTime
    await new Promise((resolve) => setTimeout(resolve, 40))
    await setup.renderOnce()
    expect(video.currentTime).toBe(position)
  })

  test("seek reports the target and reaching the end fires onEnd", async () => {
    const seeks: number[] = []
    let ended = 0
    const video = new VideoRenderable(renderer, {
      source: SILENT,
      width: 20,
      height: 6,
      onSeek: (time) => seeks.push(time),
      onEnd: () => ended++,
    })
    renderer.root.add(video)
    video.seek(1)
    expect(seeks).toEqual([1])
    expect(video.currentTime).toBe(1)
    video.play()
    video.seek(video.duration)
    await renderUntil(() => ended > 0)
    expect(ended).toBe(1)
    expect(video.ended).toBe(true)
    expect(video.playing).toBe(false)
    expect(ticking()).toBe(false)
  })

  test("seeking past either end clamps without wrapping a looping video", async () => {
    const video = new VideoRenderable(renderer, { source: SILENT, width: 20, height: 6, loop: true })
    renderer.root.add(video)
    video.seek(1)
    video.seekBy(video.duration)
    expect(video.currentTime).toBe(video.duration)
    await setup.renderOnce()
    expect(video.currentTime).toBe(video.duration)
    video.seekBy(-video.duration * 2)
    expect(video.currentTime).toBe(0)
    expect(() => video.seek(-Infinity)).toThrow(RangeError)
  })

  test("open failures report the native detail", async () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, { source: MISSING, onError: (error) => errors.push(error) })
    expect(video.ready).toBe(false)
    await Promise.resolve()
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain("ot_video_open")
    expect(errors[0].message).toContain(": ")
    expect(errors[0].message.length).toBeGreaterThan("ot_video_open failed: VideoFailed".length)
  })

  test("an empty source and a failed setup leave no source open", async () => {
    const errors: string[] = []
    const video = new VideoRenderable(renderer, { source: "", onError: (error) => errors.push(error.message) })
    expect([video.ready, video.playing, video.currentTime]).toEqual([false, false, 0])
    await Promise.resolve()
    expect(errors).toEqual([])
    const lib = renderer.nativeScene.videoNode(video).lib
    const setLoop = spyOn(lib, "videoSetLoop").mockImplementation(() => {
      throw new Error("loop failed")
    })
    try {
      video.source = SILENT
    } finally {
      setLoop.mockRestore()
    }
    expect([video.ready, video.playing, video.currentTime]).toEqual([false, false, 0])
    await Promise.resolve()
    expect(errors).toEqual(["loop failed"])
  })

  test("play retries a failed open and reports its failure again", async () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, {
      source: MISSING,
      muted: true,
      onError: (error) => errors.push(error),
    })
    renderer.root.add(video)
    await Promise.resolve()
    expect(errors).toHaveLength(1)
    // An audio change waits for the next open instead of retrying a failed one.
    video.audio = false
    await Promise.resolve()
    // play() after a failed open opens again and reports the failure instead of staying silent.
    video.play()
    await Promise.resolve()
    expect(errors).toHaveLength(2)
    expect(video.playing).toBe(false)
    expect(video.ready).toBe(false)
  })

  test("replacing the source keeps playback intent and destroy releases the player", async () => {
    const events: string[] = []
    const video = new VideoRenderable(renderer, { source: SILENT, autoplay: true, onReady: () => events.push("ready") })
    renderer.root.add(video)
    expect([video.playing, ticking()]).toEqual([true, false])
    video.autoplay = false
    video.source = undefined
    // Closing drops the report of the open it replaced.
    await Promise.resolve()
    expect(events).toEqual([])
    expect([video.ready, video.playing, ticking()]).toEqual([false, true, false])
    video.source = SILENT
    expect([video.playing, ticking()]).toEqual([true, false])
    await setup.renderOnce()
    expect(ticking()).toBe(true)
    video.destroy()
    expect(ticking()).toBe(false)
    await setup.renderOnce()
  })

  test("autoplay applies to the next source and play before a source carries over", () => {
    const video = new VideoRenderable(renderer, { width: 20, height: 6 })
    renderer.root.add(video)
    expect(video.autoplay).toBe(false)
    video.play()
    expect(video.playing).toBe(true)
    expect(ticking()).toBe(false)
    video.source = SILENT
    expect(video.playing).toBe(true)
    video.pause()
    video.autoplay = true
    video.source = undefined
    video.source = SILENT
    expect(video.playing).toBe(true)
  })

  test("maxFps defaults to 30, validates its range, and survives source changes", () => {
    expect(() => new VideoRenderable(renderer, { maxFps: 0 })).toThrow(RangeError)
    const video = new VideoRenderable(renderer, { source: SILENT, maxFps: 12 })
    expect(video.maxFps).toBe(12)
    expect(() => (video.maxFps = 121)).toThrow(RangeError)
    expect(() => (video.maxFps = 2.5)).toThrow(RangeError)
    expect(video.maxFps).toBe(12)
    video.maxFps = undefined
    expect(video.maxFps).toBe(30)
    video.maxFps = 120
    video.source = FIXTURE
    expect(video.maxFps).toBe(120)
  })

  test("playback reports its end and failures, drawn or not", async () => {
    for (const kind of ["scrolled out", "hidden", "failed", "failed at the end"]) {
      const failed = kind.startsWith("failed")
      const events: string[] = []
      const video = new VideoRenderable(renderer, {
        source: failed ? SWITCH : SILENT,
        width: 20,
        height: 6,
        visible: kind !== "hidden",
        onEnd: () => events.push("end"),
        onError: (error) => events.push(error.message),
      })
      const scroll = new ScrollBoxRenderable(renderer, { width: 20, height: 6 })
      // From 16 children on, a ScrollBox culls the ones outside its viewport.
      if (failed) scroll.add(video)
      for (let row = 0; row < 19; row++) scroll.add(new BoxRenderable(renderer, { height: 1 }))
      if (!failed) scroll.add(video)
      renderer.root.add(scroll)
      video.play()
      video.seek(kind === "failed" ? 0.95 : kind === "failed at the end" ? video.duration : video.duration - 0.03)
      await renderUntil(() => events.length > 0)
      expect(events).toEqual([failed ? "video frame 6000x5000 exceeds the image limits" : "end"])
      expect(video.playing).toBe(false)
      expect(ticking()).toBe(false)
      scroll.destroyRecursively()
    }
  })

  test("a native state failure during update reports through onError", async () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, {
      width: 20,
      height: 6,
      autoplay: true,
      onError: (e) => errors.push(e),
    })
    renderer.root.add(video)
    const lib = renderer.nativeScene.videoNode(video).lib
    // The start, then a tick during playback, each report a failed read once.
    for (const count of [1, 2]) {
      const read = spyOn(lib, "videoGetState").mockImplementation(() => {
        throw new Error("state unavailable")
      })
      try {
        if (count === 1) video.source = SILENT
        await renderUntil(() => errors.length >= count)
        await setup.renderOnce()
      } finally {
        read.mockRestore()
      }
      expect([errors.length, ticking()]).toEqual([count, false])
      video.play()
    }
    expect(errors.map((e) => e.message)).toEqual(["state unavailable", "state unavailable"])
  })

  test("play and pause report a native state failure through onError", () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, { source: SILENT, onError: (error) => errors.push(error) })
    renderer.root.add(video)
    const lib = renderer.nativeScene.videoNode(video).lib
    const read = spyOn(lib, "videoGetState").mockImplementation(() => {
      throw new Error("state unavailable")
    })
    try {
      video.play()
      video.pause()
    } finally {
      read.mockRestore()
    }
    expect(errors.map((error) => error.message)).toEqual(["state unavailable", "state unavailable"])
  })

  test("autoplay set after the source starts it", async () => {
    const video = new VideoRenderable(renderer, { width: 20, height: 6 })
    renderer.root.add(video)
    video.source = SILENT
    expect([video.playing, video.audio]).toEqual([false, true])
    video.autoplay = true
    expect([video.playing, ticking()]).toEqual([true, false])
    await Promise.resolve()
    expect(ticking()).toBe(true)
    video.pause()
    expect(video.playing).toBe(false)
  })

  test("playback options set before a source apply when it opens", () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, { audio: false, onError: (error) => errors.push(error) })
    const lib = renderer.nativeScene.videoNode(video).lib
    const setters = [
      ["loop", true, "videoSetLoop", true],
      ["muted", true, "videoSetMuted", true],
      ["volume", 0.5, "videoSetVolume", 0.5],
      ["avSyncOffsetMs", 250, "videoSetAvSyncOffset", 250_000n],
      ["maxFps", 12, "videoSetMaxFps", 12],
    ] as const
    const spies = setters.map(([, , method]) => spyOn(lib, method))
    const open = spyOn((lib as any).opentui.symbols, "ot_video_open")
    try {
      for (const [option, value] of setters) (video as any)[option] = value
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
      video.source = SILENT
      setters.forEach(([option, value, , applied], index) => {
        expect((video as any)[option]).toBe(value)
        expect(spies[index]).toHaveBeenCalledTimes(1)
        expect(spies[index].mock.calls[0][2]).toBe(applied)
      })
      // Audio is chosen at open, so a change reopens the source with playback running; the same value does not.
      video.play()
      video.audio = undefined
      video.audio = null
      expect(open.mock.calls.map((call: unknown[]) => call[4])).toEqual([1, 0])
      expect(video.playing).toBe(true)
    } finally {
      for (const spy of [...spies, open]) spy.mockRestore()
    }
    expect(errors).toEqual([])
  })

  test("rejected volume and sync offsets keep the previous value", () => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, { source: SILENT, onError: (error) => errors.push(error) })
    for (const [option, rejected, accepted] of [
      ["avSyncOffsetMs", 60_001, 60_000],
      ["avSyncOffsetMs", -60_001, -60_000],
      ["volume", Number.MAX_VALUE, 3],
    ] as const) {
      expect(() => ((video as any)[option] = rejected)).toThrow(RangeError)
      expect(() => new VideoRenderable(renderer, { [option]: rejected })).toThrow(RangeError)
      ;(video as any)[option] = accepted
      expect((video as any)[option]).toBe(accepted)
    }
    video.source = undefined
    video.source = SILENT
    expect(errors).toEqual([])
    expect(video.ready).toBe(true)
  })

  // Each row sets a crop on an open 160x90 source; an accepted crop reaches native and changes the
  // painted frame unless it is the whole source. A rejected one reports and keeps the previous crop.
  test.each([
    ["full", { left: 0, top: 0, width: 160, height: 90 }, ""],
    ["corner", { left: 80, top: 45, width: 80, height: 45 }, ""],
    ["1x1", { left: 159, top: 89, width: 1, height: 1 }, ""],
    ["odd sizes", { left: 3, top: 5, width: 37, height: 21 }, ""],
    ["out of bounds", { left: 150, top: 0, width: 11, height: 1 }, "outside the 160x90 source"],
    ["out of bounds below", { left: 0, top: 80, width: 10, height: 20 }, "outside the 160x90 source"],
    ["zero size", { left: 0, top: 0, width: 0, height: 4 }, "positive u32 width"],
    ["fractional", { left: 0.5, top: 0, width: 4, height: 4 }, "u32 left"],
  ])("crop %s", async (name, crop, error) => {
    const errors: Error[] = []
    const video = new VideoRenderable(renderer, {
      source: SILENT,
      width: 20,
      height: 6,
      onError: (e) => errors.push(e),
    })
    renderer.on("render:error", (event: { error: Error }) => errors.push(event.error))
    renderer.root.add(video)
    await setup.renderOnce()
    const whole = setup.captureSpans()
    const spy = spyOn(renderer.nativeScene.videoNode(video).lib, "sceneSetCrop")
    try {
      video.crop = crop
      await Promise.resolve()
      await setup.renderOnce()
      expect(errors.map((e) => e.message.includes(error))).toEqual(error ? [true] : [])
      if (error) expect(video.crop).toBeUndefined()
      else expect(video.crop).toEqual(crop)
      expect(spy.mock.calls.map((call) => call[2])).toEqual(error ? [] : [crop])
      expect(isDeepStrictEqual(setup.captureSpans(), whole)).toBe(!!error || name === "full")
      // An equal crop is no change; a nullish one shows the whole source again.
      video.crop = { ...crop }
      video.crop = null
      expect(spy).toHaveBeenCalledTimes(error ? 0 : 2)
      expect(video.crop).toBeUndefined()
      await setup.renderOnce()
      expect(isDeepStrictEqual(setup.captureSpans(), whole)).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  test("a crop is checked when a source opens and applies while playing", async () => {
    const errors: Error[] = []
    const crop = { left: 0, top: 0, width: 161, height: 1 }
    const video = new VideoRenderable(renderer, { crop, width: 20, height: 6, onError: (e) => errors.push(e) })
    renderer.root.add(video)
    expect(video.crop).toEqual(crop)
    expect(new VideoRenderable(renderer, { source: SILENT, crop }).crop).toBeUndefined()
    video.source = SILENT
    await Promise.resolve()
    // The open reports the crop that does not fit; it stays set and the node shows the whole frame.
    expect(errors.map((e) => e.message.includes("outside the 160x90 source"))).toEqual([true])
    expect(video.crop).toEqual(crop)
    video.play()
    video.crop = { left: 10, top: 10, width: 20, height: 20 }
    await setup.renderOnce()
    expect(video.playing).toBe(true)
    expect(errors).toHaveLength(1)
    // The open checks the crop set in the same turn, and a crop rejected before the source still reports.
    const next = new VideoRenderable(renderer, { crop: { left: 0, top: 0, width: 200, height: 100 } })
    next.onError = (e) => errors.push(e)
    next.source = SILENT
    next.crop = { left: 0, top: 0, width: 80, height: 45 }
    const late = new VideoRenderable(renderer, { onError: (e) => errors.push(e) })
    late.crop = { left: 0, top: 0, width: 0, height: 45 }
    late.source = SILENT
    await Promise.resolve()
    expect(errors.map((e) => e.message.includes("positive u32 width")).slice(1)).toEqual([true])
  })

  test("pausing before a deferred autoplay report drops its onPlay", async () => {
    const events: string[] = []
    const video = new VideoRenderable(renderer, {
      source: SILENT,
      autoplay: true,
      onPlay: () => events.push("play"),
      onPause: () => events.push("pause"),
      onReady: () => events.push("ready"),
    })
    video.pause()
    await Promise.resolve()
    expect(events).toEqual(["pause", "ready"])
    expect(video.playing).toBe(false)
  })

  test("a looping video wraps at the end without ending", async () => {
    let ended = 0
    const video = new VideoRenderable(renderer, {
      source: SILENT,
      width: 20,
      height: 6,
      loop: true,
      onEnd: () => ended++,
    })
    renderer.root.add(video)
    video.seek(video.duration - 0.05)
    video.play()
    await renderUntil(() => video.currentTime < 1)
    expect(ended).toBe(0)
    expect(video.playing).toBe(true)
  })

  test("maxFps caps how many frames native presents", async () => {
    const video = new VideoRenderable(renderer, { source: SILENT, width: 20, height: 6, maxFps: 1 })
    renderer.root.add(video)
    const native = renderer.nativeScene.videoNode(video)
    const frames = new Set<bigint>()
    video.play()
    await renderUntil(() => {
      frames.add(native.lib.videoGetState(native.context, native.node).framePtsUs)
      return video.currentTime >= 1.2
    })
    // 1 fps over 1.2 s shows at most 2 or 3 source frames; 24 fps would show about 29.
    expect(frames.size).toBeLessThanOrEqual(3)
    // A new rate retimes the clock: 5 updates take 5 s at 1 fps.
    let updates = 0
    video.onTimeUpdate = () => updates++
    video.maxFps = 30
    await renderUntil(() => updates >= 5)
  })

  test("onPlay reports autoplay and playback requested before the source", async () => {
    let plays = 0
    // play() while the autoplay waits for its microtask reports once.
    new VideoRenderable(renderer, { source: SILENT, autoplay: true, onPlay: () => plays++ }).play()
    const video = new VideoRenderable(renderer, { onPlay: () => plays++ })
    video.play()
    video.source = SILENT
    await Promise.resolve()
    expect(plays).toBe(2)
  })
})
