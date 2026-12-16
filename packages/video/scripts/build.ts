import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { variants, zigOutputName, type Variant } from "../../core/scripts/variants"
import { fnv1a64 } from "../../core/scripts/native-abi-rust"
import { separateNativeSymbols } from "../../core/scripts/native-symbols"

interface PackageJson {
  name: string
  version: string
  description?: string
  license?: string
  repository?: unknown
  type?: string
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  engines?: Record<string, string>
}

const scriptDir = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(scriptDir, "..")
const repoRoot = resolve(rootDir, "../..")
const nativeRoot = join(repoRoot, "packages", "native")
const licensePath = join(repoRoot, "LICENSE")
const packageJson = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as PackageJson

const args = process.argv.slice(2)
const explicitMode = args.includes("--native") || args.includes("--lib")
const buildNative = explicitMode ? args.includes("--native") : true
const buildLib = explicitMode ? args.includes("--lib") : true
const isDev = args.includes("--dev")
const buildAll = args.includes("--all")
const skipSymbols = args.includes("--skip-symbols")

function getHostVariant(): Variant {
  const { platform, arch } = process
  const abi = platform === "linux" && process.env.OPENTUI_LIBC === "musl" ? "musl" : undefined
  const match = variants.find((v) => v.platform === platform && v.arch === arch && v.abi === abi)
  if (!match) throw new Error(`Unsupported host platform: ${platform}-${arch}${abi ? `-${abi}` : ""}`)
  return match
}

if (buildNative) {
  const variantsToPackage = buildAll ? variants : [getHostVariant()]
  const sourceHeader = readFileSync(join(nativeRoot, "include", "opentui-video.h"))
  const sourceHeaderHash = fnv1a64(sourceHeader)

  for (const variant of variantsToPackage) {
    const { platform, arch, abi } = variant
    const suffix = `${platform}-${arch}${abi ? `-${abi}` : ""}`
    const nativeName = `${packageJson.name}-${suffix}`
    const nativeDir = join(rootDir, "node_modules", nativeName)
    const target = zigOutputName(variant)
    const libDir = join(nativeRoot, "lib", target)
    const libraryFileName =
      platform === "darwin"
        ? "libopentui-video.dylib"
        : platform === "win32"
          ? "opentui-video.dll"
          : "libopentui-video.so"
    const sourceBinary = join(libDir, libraryFileName)

    rmSync(nativeDir, { recursive: true, force: true })
    if (!existsSync(sourceBinary)) {
      if (buildAll) throw new Error(`Missing required video decoder library: ${sourceBinary}`)
      console.log(`Skipping ${nativeName}: ${libraryFileName} not built in ${libDir}`)
      continue
    }

    mkdirSync(nativeDir, { recursive: true })
    copyFileSync(sourceBinary, join(nativeDir, libraryFileName))

    const installedHeader = join(libDir, "opentui-video.h")
    if (existsSync(installedHeader)) {
      const header = readFileSync(installedHeader)
      const headerHash = fnv1a64(header)
      if (headerHash !== sourceHeaderHash) {
        throw new Error(
          `${installedHeader} (${headerHash}) is not include/opentui-video.h (${sourceHeaderHash}); rebuild native`,
        )
      }
      writeFileSync(join(nativeDir, "opentui-video.h"), header)
    } else {
      writeFileSync(join(nativeDir, "opentui-video.h"), sourceHeader)
    }

    if (!isDev && !skipSymbols) {
      separateNativeSymbols({
        binary: join(nativeDir, libraryFileName),
        symbolsDir: join(nativeRoot, "symbols", `video-${suffix}`),
        platform,
        target,
        version: packageJson.version,
        commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8" }).trim(),
        abi: abi ?? (platform === "linux" || platform === "win32" ? "gnu" : undefined),
        pdb: join(libDir, "opentui-video.pdb"),
        buildDir: nativeRoot,
        probeSymbol: "ot_video_decoder_vtable_get",
      })
    }

    writeFileSync(
      join(nativeDir, "index.js"),
      `import { fileURLToPath } from "node:url"\n\nexport default fileURLToPath(new URL("./${libraryFileName}", import.meta.url))\n`,
    )
    writeFileSync(
      join(nativeDir, "index.bun.js"),
      `const module = await import("./${libraryFileName}", { with: { type: "file" } })\n\nexport default module.default\n`,
    )
    writeFileSync(join(nativeDir, "index.d.ts"), "declare const path: string\nexport default path\n")

    writeFileSync(
      join(nativeDir, "package.json"),
      JSON.stringify(
        {
          name: nativeName,
          version: packageJson.version,
          description: `Prebuilt ${suffix} FFmpeg video decoder binary for ${packageJson.name}`,
          type: "module",
          main: "index.js",
          module: "index.js",
          types: "index.d.ts",
          // The binary statically links LGPL-2.1-or-later FFmpeg.
          license: `${packageJson.license} AND LGPL-2.1-or-later`,
          repository: packageJson.repository,
          exports: {
            ".": {
              bun: "./index.bun.js",
              import: "./index.js",
              types: "./index.d.ts",
            },
          },
          os: [platform],
          cpu: [arch],
          ...(abi ? { libc: [abi] } : {}),
        },
        null,
        2,
      ) + "\n",
    )

    writeFileSync(
      join(nativeDir, "README.md"),
      `## ${nativeName}\n\nPrebuilt ${suffix} FFmpeg video decoder binary for \`@opentui/video\`. Statically links decode-only FFmpeg under LGPL-2.1-or-later; see \`LICENSE-FFMPEG\` and \`FFMPEG-SOURCE.md\`.\n`,
    )

    if (!existsSync(licensePath)) throw new Error(`Required MIT LICENSE file is missing: ${licensePath}`)
    copyFileSync(licensePath, join(nativeDir, "LICENSE"))
    for (const [source, destination] of [
      [join(nativeRoot, "src", "vendor", "ffmpeg", "COPYING.LGPLv2.1"), "LICENSE-FFMPEG"],
      [join(nativeRoot, "src", "vendor", "ffmpeg", "README.md"), "FFMPEG-SOURCE.md"],
      [join(nativeRoot, "src", "vendor", "ffmpeg", "LICENSE-ZLIB"), "LICENSE-ZLIB"],
      [join(nativeRoot, "THIRD_PARTY_LICENSES", "ZIG"), "LICENSE-ZIG"],
      [join(nativeRoot, "THIRD_PARTY_LICENSES", "MINGW-W64"), "LICENSE-MINGW-W64"],
      [join(nativeRoot, "THIRD_PARTY_LICENSES", "GDTOA"), "LICENSE-GDTOA"],
    ] as const) {
      if (!existsSync(source)) throw new Error(`Required video license file is missing: ${source}`)
      copyFileSync(source, join(nativeDir, destination))
    }
    console.log("Built:", nativeName)
  }
}

if (buildLib) {
  const distDir = join(rootDir, "dist")
  rmSync(distDir, { recursive: true, force: true })
  mkdirSync(distDir, { recursive: true })

  const external = [
    ...Object.keys(packageJson.peerDependencies ?? {}),
    ...Object.keys(packageJson.optionalDependencies ?? {}),
  ]

  const nodeBuild = await Bun.build({
    entrypoints: [join(rootDir, "src", "index.ts")],
    target: "node",
    format: "esm",
    outdir: distDir,
    external,
    naming: "[name].[ext]",
  })
  if (!nodeBuild.success) {
    console.error("Node build failed:", nodeBuild.logs)
    process.exit(1)
  }
  renameSync(join(distDir, "index.js"), join(distDir, "index.node.js"))

  const bunBuild = await Bun.build({
    entrypoints: [join(rootDir, "src", "index.ts")],
    target: "bun",
    format: "esm",
    outdir: distDir,
    external,
    naming: "[name].bun.[ext]",
  })
  if (!bunBuild.success) {
    console.error("Bun build failed:", bunBuild.logs)
    process.exit(1)
  }

  const tsc = spawnSync("bunx", ["--no-install", "tsc", "-p", join(rootDir, "tsconfig.build.json")], {
    cwd: rootDir,
    stdio: "inherit",
  })
  if (tsc.status !== 0) {
    console.error("TypeScript declaration generation failed")
    process.exit(1)
  }

  const peerDependencies = { ...packageJson.peerDependencies }
  if (peerDependencies["@opentui/core"] === "workspace:*") {
    peerDependencies["@opentui/core"] = packageJson.version
  }
  const optionalDependencies = Object.fromEntries(
    variants.map(({ platform, arch, abi }) => [
      `${packageJson.name}-${platform}-${arch}${abi ? `-${abi}` : ""}`,
      packageJson.version,
    ]),
  )

  writeFileSync(
    join(distDir, "package.json"),
    JSON.stringify(
      {
        name: packageJson.name,
        version: packageJson.version,
        description: packageJson.description,
        license: packageJson.license,
        repository: packageJson.repository,
        type: packageJson.type,
        module: "index.node.js",
        main: "index.node.js",
        types: "index.d.ts",
        engines: packageJson.engines,
        exports: {
          ".": {
            types: "./index.d.ts",
            bun: "./index.bun.js",
            node: "./index.node.js",
            import: "./index.node.js",
          },
        },
        peerDependencies,
        optionalDependencies,
      },
      null,
      2,
    ),
  )

  copyFileSync(join(rootDir, "README.md"), join(distDir, "README.md"))
  if (!existsSync(licensePath)) throw new Error(`Required MIT LICENSE file is missing: ${licensePath}`)
  copyFileSync(licensePath, join(distDir, "LICENSE"))
  console.log("Library built at:", distDir)
}
