import { getVideoAssetDescriptor, resolveConfiguredVideoPath } from "./target.js"

interface NativePackageModule {
  readonly default: string
}

export async function resolvePlatformVideoLibraryPath(explicitPath?: string): Promise<string> {
  const asset = getVideoAssetDescriptor()
  const configured = resolveConfiguredVideoPath(asset.key, explicitPath)
  if (configured !== undefined) return configured

  const specifier: string = asset.packageName
  return ((await import(specifier)) as NativePackageModule).default
}
