import {
  getVideoAssetDescriptor,
  normalizeVideoPath,
  resolveExplicitVideoPath,
  resolveVideoAssetRootPath,
} from "./target.js"

interface NativePackageModule {
  readonly default: string
}

export async function resolvePlatformVideoLibraryPath(explicitPath?: string): Promise<string> {
  const explicit = resolveExplicitVideoPath(explicitPath)
  if (explicit !== undefined) return explicit.path

  const asset = getVideoAssetDescriptor()
  const configured = resolveVideoAssetRootPath(asset.key)
  if (configured !== undefined) return configured

  if (process.platform === "darwin") {
    if (process.arch === "x64") {
      return normalizeVideoPath(((await import("@opentui/video-darwin-x64" as string)) as NativePackageModule).default)
    }
    if (process.arch === "arm64") {
      return normalizeVideoPath(
        ((await import("@opentui/video-darwin-arm64" as string)) as NativePackageModule).default,
      )
    }
  }

  if (process.platform === "linux") {
    if (process.arch === "x64") {
      if (process.env.OPENTUI_LIBC === "musl") {
        return normalizeVideoPath(
          ((await import("@opentui/video-linux-x64-musl" as string)) as NativePackageModule).default,
        )
      }
      return normalizeVideoPath(((await import("@opentui/video-linux-x64" as string)) as NativePackageModule).default)
    }
    if (process.arch === "arm64") {
      if (process.env.OPENTUI_LIBC === "musl") {
        return normalizeVideoPath(
          ((await import("@opentui/video-linux-arm64-musl" as string)) as NativePackageModule).default,
        )
      }
      return normalizeVideoPath(((await import("@opentui/video-linux-arm64" as string)) as NativePackageModule).default)
    }
  }

  if (process.platform === "win32") {
    if (process.arch === "x64") {
      return normalizeVideoPath(((await import("@opentui/video-win32-x64" as string)) as NativePackageModule).default)
    }
    if (process.arch === "arm64") {
      return normalizeVideoPath(((await import("@opentui/video-win32-arm64" as string)) as NativePackageModule).default)
    }
  }

  throw new Error(`OpenTUI video decoder is not supported on the current platform: ${asset.packageName}`)
}
