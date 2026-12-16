import { loadVideoDecoder } from "@opentui/core"
import { resolvePlatformVideoLibraryPath } from "#opentui/video-assets"

/**
 * Resolves the host `libopentui-video` decoder library path, checking `libPath`,
 * `OPENTUI_VIDEO_LIB_PATH`, `OTUI_ASSET_ROOT`, and the matching `@opentui/video-<platform>` package.
 */
export function resolveVideoLibraryPath(libPath?: string): Promise<string> {
  return resolvePlatformVideoLibraryPath(libPath)
}

/**
 * Loads and registers the optional FFmpeg video decoder with `@opentui/core`.
 * Safe to call repeatedly and before or after `setRenderLibPath()`.
 */
export async function enableVideo(libPath?: string): Promise<void> {
  const fromEnv = libPath === undefined && Boolean(process.env.OPENTUI_VIDEO_LIB_PATH)
  const resolved = await resolveVideoLibraryPath(libPath)
  try {
    loadVideoDecoder(resolved)
  } catch (error) {
    if (fromEnv) {
      throw new Error(
        `Failed to initialize OpenTUI video decoder (set by OPENTUI_VIDEO_LIB_PATH): ${error instanceof Error ? error.message : "Unknown error"}`,
      )
    }
    throw error
  }
}
