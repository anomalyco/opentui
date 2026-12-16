import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dir, "..")
const core = resolve(root, "../core")
const skipBuild = process.argv.includes("--skip-build")
const temp = mkdtempSync(join(tmpdir(), "opentui-video-dist-"))
const abi = process.platform === "linux" && process.env.OPENTUI_LIBC === "musl" ? "-musl" : ""
const suffix = `${process.platform}-${process.arch}${abi}`
const coreNativeName = `@opentui/core-${suffix}`
const videoNativeName = `@opentui/video-${suffix}`
const fixture = resolve(core, "src/tests/fixtures/video/testsrc-160x90-24fps-2s-video-only.mp4")

function run(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 120_000 })
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${result.stderr || result.stdout}`)
  return result.stdout
}

function pack(directory: string): string {
  const dest = join(temp, `${directory.split(/[\\/]/).slice(-2).join("-")}.tgz`)
  run("bun", ["pm", "pack", "--filename", dest, "--quiet"], directory)
  return `file:${dest}`
}

try {
  if (!skipBuild) run("bun", ["run", "build"], root)
  const coreNative = join(core, "node_modules", coreNativeName)
  const videoNative = join(root, "node_modules", videoNativeName)
  for (const dir of [join(root, "dist"), videoNative, join(core, "dist"), coreNative]) {
    if (!existsSync(join(dir, "package.json"))) throw new Error(`Missing built package at ${dir}`)
  }
  const corePkg = JSON.parse(readFileSync(join(core, "dist/package.json"), "utf8")) as {
    version: string
    peerDependencies?: Record<string, string>
  }
  const videoPkg = JSON.parse(readFileSync(join(root, "dist/package.json"), "utf8")) as {
    peerDependencies?: Record<string, string>
  }
  if (videoPkg.peerDependencies?.["@opentui/core"] !== corePkg.version) {
    throw new Error("Packed @opentui/video and @opentui/core versions disagree")
  }
  for (const file of ["LICENSE", "LICENSE-FFMPEG", "FFMPEG-SOURCE.md", "LICENSE-ZLIB"]) {
    if (!existsSync(join(videoNative, file))) throw new Error(`Missing ${file} in ${videoNativeName}`)
  }
  if (!existsSync(join(root, "dist/LICENSE"))) throw new Error("Missing MIT LICENSE in @opentui/video")

  const coreNativeTgz = pack(coreNative)
  const videoNativeTgz = pack(videoNative)
  writeFileSync(
    join(temp, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        "@opentui/core": pack(join(core, "dist")),
        "@opentui/video": pack(join(root, "dist")),
        [coreNativeName]: coreNativeTgz,
        [videoNativeName]: videoNativeTgz,
        ...(corePkg.peerDependencies?.["web-tree-sitter"]
          ? { "web-tree-sitter": corePkg.peerDependencies["web-tree-sitter"] }
          : {}),
      },
      overrides: { [coreNativeName]: coreNativeTgz, [videoNativeName]: videoNativeTgz },
    }),
  )
  writeFileSync(
    join(temp, "consumer.mjs"),
    `import { VideoRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { enableVideo } from "@opentui/video"
await enableVideo()
const { renderer } = await createTestRenderer({ width: 20, height: 6 })
const video = new VideoRenderable(renderer, { source: ${JSON.stringify(fixture)} })
if (!video.ready || video.videoMetadata?.width !== 160) throw new Error("Packed video decode failed")
renderer.destroy()
console.log("packed-video-ok")
process.exit(0)
`,
  )
  run("bun", ["install", "--ignore-scripts"], temp)
  const bunOut = run("bun", ["consumer.mjs"], temp).trim()
  if (bunOut !== "packed-video-ok") throw new Error(`Unexpected Bun output: ${bunOut}`)
  if (
    spawnSync("node", ["-e", "process.exit(Number(process.versions.node.split('.')[0]) >= 26 ? 0 : 1)"]).status === 0
  ) {
    const nodeOut = run("node", ["--experimental-ffi", "--no-warnings", "consumer.mjs"], temp).trim()
    if (nodeOut !== "packed-video-ok") throw new Error(`Unexpected Node output: ${nodeOut}`)
  }
  console.log("Packed @opentui/video smoke test passed")
} finally {
  rmSync(temp, { recursive: true, force: true })
}
