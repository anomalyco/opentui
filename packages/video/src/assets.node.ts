import { getVideoAssetDescriptor, resolveExplicitVideoPath, resolveVideoAssetRootPath } from "./target.js"

interface NativePackageModule {
  readonly default: string
}

export async function resolvePlatformVideoLibraryPath(explicitPath?: string): Promise<string> {
  const explicit = resolveExplicitVideoPath(explicitPath)
  if (explicit !== undefined) return explicit.path

  const asset = getVideoAssetDescriptor()
  const configured = resolveVideoAssetRootPath(asset.key)
  if (configured !== undefined) return configured

  const specifier: string = asset.packageName
  return ((await import(specifier)) as NativePackageModule).default
}
