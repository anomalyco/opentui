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

export function resolveConfiguredVideoPath(assetKey: string, explicitPath?: string): string | undefined {
  if (explicitPath !== undefined) {
    if (!explicitPath) throw new Error("OpenTUI video decoder library path must not be empty")
    return explicitPath.includes("$bunfs") || /^B:[\\/]~BUN/i.test(explicitPath)
      ? explicitPath.replace("../", "")
      : resolve(explicitPath)
  }
  if (process.env.OPENTUI_VIDEO_LIB_PATH) {
    return resolve(process.env.OPENTUI_VIDEO_LIB_PATH)
  }
  const root = process.env.OTUI_ASSET_ROOT
  if (!root) return undefined
  if (!isAbsolute(root)) {
    throw new Error(`OTUI_ASSET_ROOT must be an absolute path, got ${JSON.stringify(root)}`)
  }
  const candidate = join(root, ...assetKey.split("/"))
  try {
    if (statSync(candidate).isFile()) return candidate
  } catch {}
  return undefined
}
