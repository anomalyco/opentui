import { statSync } from "node:fs"
import { isAbsolute, join, resolve } from "node:path"

export interface VideoAssetDescriptor {
  readonly key: string
  readonly packageName: string
  readonly fileName: string
}

const VIDEO_FILE_NAMES = {
  darwin: "libopentui-video.dylib",
  linux: "libopentui-video.so",
  win32: "opentui-video.dll",
} as const

export function normalizeVideoPath(value: string): string {
  if (value.startsWith("/$bunfs/") || /^B:[\\/]~BUN[\\/]/i.test(value)) {
    return value.replace(/\.\.[/\\]/g, "")
  }
  return resolve(value)
}

export function resolveExplicitVideoPath(explicitPath?: string): { path: string; fromEnv: boolean } | undefined {
  if (explicitPath !== undefined) {
    if (!explicitPath) throw new Error("OpenTUI video decoder library path must not be empty")
    return { path: normalizeVideoPath(explicitPath), fromEnv: false }
  }
  if (process.env.OPENTUI_VIDEO_LIB_PATH) {
    return { path: normalizeVideoPath(process.env.OPENTUI_VIDEO_LIB_PATH), fromEnv: true }
  }
  return undefined
}

export function getVideoAssetDescriptor(): VideoAssetDescriptor {
  const { platform, arch } = process
  if (!Object.hasOwn(VIDEO_FILE_NAMES, platform) || (arch !== "arm64" && arch !== "x64")) {
    throw new Error(`OpenTUI video decoder is not supported on the current platform: ${platform}-${arch}`)
  }
  const libc = process.env.OPENTUI_LIBC
  if (platform === "linux" && libc !== undefined && libc !== "" && libc !== "glibc" && libc !== "musl") {
    throw new Error(`On Linux, OPENTUI_LIBC must be unset, empty, "glibc", or "musl", got ${JSON.stringify(libc)}`)
  }
  const libcSuffix = platform === "linux" && libc === "musl" ? "-musl" : ""
  const packageName = `@opentui/video-${platform}-${arch}${libcSuffix}`
  const fileName = VIDEO_FILE_NAMES[platform as keyof typeof VIDEO_FILE_NAMES]
  return { key: `${packageName}/${fileName}`, packageName, fileName }
}

export function resolveVideoAssetRootPath(assetKey: string): string | undefined {
  const root = process.env.OTUI_ASSET_ROOT
  if (!root) return undefined
  if (!isAbsolute(root)) {
    throw new Error(`OTUI_ASSET_ROOT must be an absolute directory, got ${JSON.stringify(root)}`)
  }
  const candidate = join(root, ...assetKey.split("/"))
  let isFile = false
  try {
    isFile = statSync(candidate).isFile()
  } catch {}
  if (!isFile) {
    throw new Error(`Missing OpenTUI asset ${JSON.stringify(assetKey)} at ${JSON.stringify(candidate)}`)
  }
  return candidate
}
