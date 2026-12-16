import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "bun:test"
import { VideoRenderable, loadVideoDecoder } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { enableVideo, resolveVideoLibraryPath } from "../src/index.js"

const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)))
const SILENT = resolve(ROOT, "packages/core/src/tests/fixtures/video/testsrc-160x90-24fps-2s-video-only.mp4")

describe("@opentui/video", () => {
  test("reports unavailable before enableVideo and plays real MP4 after enableVideo", async () => {
    const child = spawnSync(
      process.execPath,
      [
        "-e",
        `const { VideoRenderable } = await import("@opentui/core")
         const { createTestRenderer } = await import("@opentui/core/testing")
         const { renderer } = await createTestRenderer({ width: 20, height: 6 })
         let message = ""
         const video = new VideoRenderable(renderer, { source: ${JSON.stringify(SILENT)}, onError: (e) => { message = e.message } })
         await new Promise((r) => setTimeout(r, 10))
         console.log(JSON.stringify({ ready: video.ready, message }))
         renderer.destroy()
         process.exit(0)`,
      ],
      { cwd: resolve(ROOT, "packages/video"), env: { ...process.env, OPENTUI_VIDEO_LIB_PATH: "" }, timeout: 10_000 },
    )
    if (child.status !== 0) throw new Error(`child failed (${child.status}): ${child.stderr.toString()}`)
    const before = JSON.parse(child.stdout.toString().trim().split("\n").pop()!) as { ready: boolean; message: string }
    expect(before.ready).toBe(false)
    expect(before.message).toContain("unavailable")
    expect(before.message).toContain("@opentui/video")

    const libPath = await resolveVideoLibraryPath()
    expect(existsSync(libPath)).toBe(true)
    await enableVideo()
    await enableVideo()

    const { renderer } = await createTestRenderer({ width: 20, height: 6 })
    try {
      const video = new VideoRenderable(renderer, { source: SILENT, width: 20, height: 6 })
      expect(video.ready).toBe(true)
      expect(video.videoMetadata?.width).toBe(160)
      expect(video.videoMetadata?.height).toBe(90)
    } finally {
      renderer.destroy()
    }
  })

  test("rejects missing, non-library, env-var, and OTUI_ASSET_ROOT errors", async () => {
    const missing = resolve(ROOT, "packages/video/missing-libopentui-video.so")
    expect(() => loadVideoDecoder("")).toThrow("empty")
    expect(() => loadVideoDecoder(missing)).toThrow("does not exist")
    expect(() => loadVideoDecoder(fileURLToPath(import.meta.url))).toThrow()

    const prevEnv = process.env.OPENTUI_VIDEO_LIB_PATH
    const prevRoot = process.env.OTUI_ASSET_ROOT
    const prevLibc = process.env.OPENTUI_LIBC
    try {
      process.env.OPENTUI_LIBC = "bogus"
      expect(await resolveVideoLibraryPath(missing)).toBe(missing)
      delete process.env.OPENTUI_LIBC

      process.env.OPENTUI_VIDEO_LIB_PATH = missing
      delete process.env.OTUI_ASSET_ROOT
      await expect(enableVideo()).rejects.toThrow("OPENTUI_VIDEO_LIB_PATH")

      delete process.env.OPENTUI_VIDEO_LIB_PATH
      process.env.OTUI_ASSET_ROOT = "relative/path"
      await expect(resolveVideoLibraryPath()).rejects.toThrow("absolute directory")

      process.env.OTUI_ASSET_ROOT = resolve(ROOT, "packages/video/tests")
      await expect(resolveVideoLibraryPath()).rejects.toThrow("Missing OpenTUI asset")
    } finally {
      if (prevEnv === undefined) delete process.env.OPENTUI_VIDEO_LIB_PATH
      else process.env.OPENTUI_VIDEO_LIB_PATH = prevEnv
      if (prevRoot === undefined) delete process.env.OTUI_ASSET_ROOT
      else process.env.OTUI_ASSET_ROOT = prevRoot
      if (prevLibc === undefined) delete process.env.OPENTUI_LIBC
      else process.env.OPENTUI_LIBC = prevLibc
    }
  })
})
