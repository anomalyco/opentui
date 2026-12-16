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
  const resolved = await resolveVideoLibraryPath(libPath)
  loadVideoDecoder(resolved)
}
