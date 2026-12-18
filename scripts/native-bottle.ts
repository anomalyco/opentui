import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { variantName, variants, zigOutputName } from "../packages/core/scripts/variants"

// Linked libraries and their separated symbols for CI. Keyed by native inputs, Zig version,
// and the ReleaseFast target set. Darwin symbol separation needs the original Zig object
// files, so a hit installs the symbols saved with the bottle instead of running dsymutil.
// Only the cross-compile job saves the bottle. A host build must not.
//
// A host bottle holds only this runner's library from that cross-compile, under a per-OS key:
// Linux and Windows runners have not restored the bottle saved on macOS. Only a job that installed
// the cross-compiled packages saves it. A host build must not, because its library is not the
// stripped release build that the packaged-distribution tests check.

const BOTTLE_VERSION = 4
const KEY_PREFIX = "native-bottle-v4"
const OPTIMIZE = "ReleaseFast"
const MANIFEST_NAME = "bottle-manifest.json"
const HOST_BOTTLE_VERSION = 3
const HOST_KEY_PREFIX = "native-host-bottle-v3"
const HOST_MANIFEST_NAME = "host-bottle-manifest.json"

// These paths are the inputs of `zig build -Doptimize=ReleaseFast`. Generated output is not an input.
const INPUTS = [
  "build.zig",
  "build.zig.zon",
  "include",
  "scripts/build-ffmpeg.ts",
  "scripts/bundle-libcxx.zig",
  "scripts/bundle-windows-runtime.zig",
  "scripts/prepare-zig-deps.sh",
  "src",
] as const

// Output names match packages/native/build.zig. Package and symbol directories match build.ts.
const BOTTLE_LIBRARIES = variants.map((variant) => ({
  dir: zigOutputName(variant),
  files:
    variant.platform === "win32"
      ? [
          "opentui.dll",
          "opentui.pdb",
          "opentui.h",
          "opentui-video.h",
          "opentui.lib",
          "opentui-video.dll",
          "opentui-video.pdb",
        ]
      : variant.platform === "darwin"
        ? ["libopentui.dylib", "opentui.h", "opentui-video.h", "libopentui-video.dylib"]
        : ["libopentui.so", "opentui.h", "opentui-video.h", "libopentui-video.so"],
  package: `core-${variantName(variant)}`,
  videoPackage: `video-${variantName(variant)}`,
  symbols: variantName(variant),
}))

interface BottleManifest {
  version: number
  hash: string
  zig: string
  optimize: string
  files: Record<string, string>
}

interface PackageOptions {
  hit: boolean
  all: boolean
  skipSymbols: boolean
  lib: boolean
}

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, "..")
const nativeRoot = join(repoRoot, "packages", "native")
const coreDir = join(repoRoot, "packages", "core")
const videoDir = join(repoRoot, "packages", "video")
const libRoot = join(nativeRoot, "lib")

function absolute(root: string, relativePath: string): string {
  return join(root, ...relativePath.split("/"))
}

function assertZigVersion(version: string): void {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) throw new Error(`Invalid Zig version: ${version}`)
}

function assertHash(hash: string): void {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid native bottle hash")
}

function nativeInputFiles(root: string): string[] {
  const files: string[] = []
  const visit = (relativePath: string): void => {
    const path = absolute(root, relativePath)
    if (!existsSync(path)) throw new Error(`Missing native bottle input: ${relativePath}`)
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) throw new Error(`Native bottle input is a symlink: ${relativePath}`)
    if (stat.isFile()) {
      files.push(relativePath)
      return
    }
    if (!stat.isDirectory()) throw new Error(`Native bottle input is not a file or directory: ${relativePath}`)
    for (const entry of readdirSync(path).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
      visit(`${relativePath}/${entry}`)
    }
  }
  for (const input of INPUTS) visit(input)
  files.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  return files
}

function hashNativeInputs(root: string): string {
  const hash = createHash("sha256")
  for (const relativePath of nativeInputFiles(root)) {
    hash.update(relativePath)
    hash.update("\0")
    const bytes = readFileSync(absolute(root, relativePath))
    // The zon's package version follows each release and does not reach the library.
    hash.update(
      relativePath === "build.zig.zon" ? bytes.toString().replace(/^ {4}\.version = "[^"\n]*",\n/m, "") : bytes,
    )
    hash.update("\0")
  }
  return hash.digest("hex")
}

function bottleKey(hash: string, zigVersion: string): string {
  assertHash(hash)
  assertZigVersion(zigVersion)
  return `${KEY_PREFIX}-${hash}-${zigVersion}-${OPTIMIZE}-all`
}

function hostBottleKey(hash: string, zigVersion: string): string {
  assertHash(hash)
  assertZigVersion(zigVersion)
  return `${HOST_KEY_PREFIX}-${process.platform}-${process.arch}-${hash}-${zigVersion}-${OPTIMIZE}`
}

function bottleLibraryPaths(): string[] {
  return BOTTLE_LIBRARIES.flatMap((library) => library.files.map((file) => `${library.dir}/${file}`))
}

function hostLibrary(): (typeof BOTTLE_LIBRARIES)[number] {
  const name = `core-${process.platform}-${process.arch}`
  const library = BOTTLE_LIBRARIES.find((candidate) => candidate.package === name)
  if (!library) throw new Error(`No native host bottle for ${process.platform}-${process.arch}`)
  return library
}

// The installed package has no PDB, and a host bottle hit does not separate symbols.
function hostLibraryFiles(library: (typeof BOTTLE_LIBRARIES)[number]): string[] {
  return library.files.filter((file) => !file.endsWith(".pdb"))
}

function hostBottlePaths(): string[] {
  const library = hostLibrary()
  return hostLibraryFiles(library).map((file) => `${library.dir}/${file}`)
}

interface BottleKind {
  manifestName: string
  version: number
  requiredFiles(): string[]
}

const FULL_BOTTLE: BottleKind = {
  manifestName: MANIFEST_NAME,
  version: BOTTLE_VERSION,
  requiredFiles: () => [
    ...bottleLibraryPaths(),
    ...BOTTLE_LIBRARIES.map((library) => `symbols/${library.symbols}/manifest.json`),
  ],
}

const HOST_BOTTLE: BottleKind = {
  manifestName: HOST_MANIFEST_NAME,
  version: HOST_BOTTLE_VERSION,
  requiredFiles: hostBottlePaths,
}

function listFiles(root: string, relativePath = ""): string[] {
  const path = absolute(root, relativePath || ".")
  if (!existsSync(path)) return []
  const files: string[] = []
  for (const entry of readdirSync(path).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
    const child = relativePath ? `${relativePath}/${entry}` : entry
    if (lstatSync(absolute(root, child)).isDirectory()) files.push(...listFiles(root, child))
    else files.push(child)
  }
  return files
}

function readManifest(root: string, manifestName: string): BottleManifest {
  const path = join(root, manifestName)
  if (!existsSync(path)) throw new Error("Native bottle manifest is missing")
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Partial<BottleManifest>
  if (!manifest || typeof manifest !== "object" || !manifest.files) throw new Error("Native bottle manifest is invalid")
  return manifest as BottleManifest
}

function verifyBottle(root: string, kind: BottleKind, zigVersion: string, inputsRoot: string): void {
  assertZigVersion(zigVersion)
  const manifest = readManifest(root, kind.manifestName)
  const hash = hashNativeInputs(inputsRoot)
  if (manifest.version !== kind.version) throw new Error(`Unsupported native bottle version: ${manifest.version}`)
  if (manifest.hash !== hash) throw new Error("Native bottle hash does not match native inputs")
  if (manifest.zig !== zigVersion)
    throw new Error(`Native bottle Zig version is ${manifest.zig}, expected ${zigVersion}`)
  if (manifest.optimize !== OPTIMIZE) throw new Error(`Native bottle optimize mode is ${manifest.optimize}`)

  for (const relativePath of kind.requiredFiles()) {
    if (!manifest.files[relativePath]) throw new Error(`Native bottle manifest is missing ${relativePath}`)
  }

  const listed = Object.keys(manifest.files).sort()
  for (const relativePath of listed) {
    const path = absolute(root, relativePath)
    if (!existsSync(path)) throw new Error(`Missing bottled file: ${relativePath}`)
    const actual = createHash("sha256").update(readFileSync(path)).digest("hex")
    if (actual !== manifest.files[relativePath]) throw new Error(`Bottled file hash mismatch: ${relativePath}`)
  }

  const onDisk = listFiles(root)
    .filter((file) => file !== kind.manifestName)
    .sort()
  if (onDisk.join("\n") !== listed.join("\n")) throw new Error("Native bottle contents do not match its manifest")
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function stageFile(staged: string, files: Record<string, string>, relativePath: string, source: string): void {
  if (!existsSync(source)) throw new Error(`Missing native bottle file: ${relativePath}`)
  files[relativePath] = sha256(source)
  const destination = absolute(staged, relativePath)
  mkdirSync(dirname(destination), { recursive: true })
  writeFileSync(destination, readFileSync(source))
}

function distributionSource(root: string, library: (typeof BOTTLE_LIBRARIES)[number], file: string): string {
  if (file.endsWith(".pdb")) return absolute(root, `${library.dir}/${file}`)
  if (file.startsWith("libopentui-video") || file === "opentui-video.dll") {
    return join(videoDir, "node_modules", "@opentui", library.videoPackage, file)
  }
  return join(coreDir, "node_modules", "@opentui", library.package, file)
}

// Sources are [bottle path, file to copy] pairs. Root is replaced only after the staged copy verifies.
function writeBottle(
  root: string,
  kind: BottleKind,
  sources: ReadonlyArray<readonly [string, string]>,
  zigVersion: string,
  inputsRoot: string,
): void {
  assertZigVersion(zigVersion)
  const hash = hashNativeInputs(inputsRoot)
  const files: Record<string, string> = {}
  const staged = mkdtempSync(join(tmpdir(), "opentui-native-bottle-"))
  try {
    for (const [relativePath, source] of sources) stageFile(staged, files, relativePath, source)
    const manifest: BottleManifest = {
      version: kind.version,
      hash,
      zig: zigVersion,
      optimize: OPTIMIZE,
      files,
    }
    writeFileSync(join(staged, kind.manifestName), `${JSON.stringify(manifest, null, 2)}\n`)
    verifyBottle(staged, kind, zigVersion, inputsRoot)
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root, { recursive: true })
    for (const relativePath of [kind.manifestName, ...Object.keys(files)]) {
      const destination = absolute(root, relativePath)
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, readFileSync(absolute(staged, relativePath)))
    }
  } finally {
    rmSync(staged, { recursive: true, force: true })
  }
}

function stageBottle(root: string, zigVersion: string, inputsRoot: string): void {
  const sources: Array<readonly [string, string]> = []
  for (const library of BOTTLE_LIBRARIES) {
    for (const file of library.files) {
      sources.push([`${library.dir}/${file}`, distributionSource(root, library, file)])
    }
    const symbolRoot = join(nativeRoot, "symbols", library.symbols)
    if (!existsSync(join(symbolRoot, "manifest.json"))) {
      throw new Error(`Missing separated symbols: ${library.symbols}`)
    }
    for (const file of listFiles(symbolRoot)) {
      sources.push([`symbols/${library.symbols}/${file}`, absolute(symbolRoot, file)])
    }
    const videoSymbolRoot = join(nativeRoot, "symbols", `video-${library.symbols}`)
    if (existsSync(join(videoSymbolRoot, "manifest.json"))) {
      for (const file of listFiles(videoSymbolRoot)) {
        sources.push([`symbols/video-${library.symbols}/${file}`, absolute(videoSymbolRoot, file)])
      }
    }
  }
  writeBottle(root, FULL_BOTTLE, sources, zigVersion, inputsRoot)
}

function stageHostBottle(root: string, zigVersion: string, inputsRoot: string): void {
  const library = hostLibrary()
  const sources = hostLibraryFiles(library).map(
    (file) => [`${library.dir}/${file}`, distributionSource(root, library, file)] as const,
  )
  writeBottle(root, HOST_BOTTLE, sources, zigVersion, inputsRoot)
}

function installBottledSymbols(): void {
  const version = JSON.parse(readFileSync(join(coreDir, "package.json"), "utf8")).version as string
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim()
  for (const library of BOTTLE_LIBRARIES) {
    const source = join(libRoot, "symbols", library.symbols)
    const destination = join(nativeRoot, "symbols", library.symbols)
    rmSync(destination, { recursive: true, force: true })
    for (const file of listFiles(source)) {
      const target = absolute(destination, file)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, readFileSync(absolute(source, file)))
    }
    const manifestPath = join(destination, "manifest.json")
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      binary: string
      version: string
      commit: string
      preSigningSha256: string
    }
    const binary = join(coreDir, "node_modules", "@opentui", library.package, manifest.binary)
    if (!existsSync(binary)) throw new Error(`Missing installed binary for ${library.symbols}: ${manifest.binary}`)
    manifest.version = version
    manifest.commit = commit
    manifest.preSigningSha256 = sha256(binary)
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  }
}

function packagePlan(options: PackageOptions): string[][] {
  const skipSymbols = options.skipSymbols || (options.hit && options.all)
  if (options.all && skipSymbols && !options.hit) throw new Error("A cross-compile miss must separate symbols")
  const native = options.hit
    ? [
        "bun",
        "scripts/build.ts",
        "--native",
        "--skip-zig",
        ...(options.all ? ["--all"] : []),
        ...(skipSymbols ? ["--skip-symbols"] : []),
      ]
    : [
        "bun",
        "run",
        "build:native",
        ...(options.all ? ["--all"] : []),
        ...(options.skipSymbols ? ["--skip-symbols"] : []),
      ]
  return options.lib ? [native, ["bun", "run", "build:lib"]] : [native]
}

function runPackage(options: PackageOptions): void {
  console.error(options.hit ? "Using native bottle; skipping the Zig build" : "Native bottle miss; building")
  if (options.hit) verifyBottle(libRoot, options.all ? FULL_BOTTLE : HOST_BOTTLE, readRequiredFlag("--zig"), nativeRoot)
  for (const command of packagePlan(options)) {
    const result = spawnSync(command[0] ?? "bun", command.slice(1), { cwd: coreDir, stdio: "inherit" })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  const skipVideoSymbols = options.skipSymbols || (options.hit && options.all)
  const videoArgs = [
    "scripts/build.ts",
    "--native",
    ...(options.all ? ["--all"] : []),
    ...(skipVideoSymbols ? ["--skip-symbols"] : []),
  ]
  const videoResult = spawnSync("bun", videoArgs, { cwd: videoDir, stdio: "inherit" })
  if (videoResult.error) throw videoResult.error
  if (videoResult.status !== 0) process.exit(videoResult.status ?? 1)
  if (options.hit && options.all) installBottledSymbols()
}

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`)
  return value
}

function readRequiredFlag(name: string): string {
  const value = readFlag(name)
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

function readBoolean(name: string, fallback = false): boolean {
  const value = readFlag(name)
  if (value === undefined) return fallback
  if (value === "true") return true
  if (value === "false") return false
  throw new Error(`${name} must be true or false`)
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name)
}

function main(): void {
  const command = process.argv[2]
  if (command === "hash") {
    process.stdout.write(`${hashNativeInputs(nativeRoot)}\n`)
    return
  }
  if (command === "key") {
    process.stdout.write(`${bottleKey(hashNativeInputs(nativeRoot), readRequiredFlag("--zig"))}\n`)
    return
  }
  if (command === "verify") {
    verifyBottle(libRoot, FULL_BOTTLE, readRequiredFlag("--zig"), nativeRoot)
    return
  }
  if (command === "stage") {
    stageBottle(libRoot, readRequiredFlag("--zig"), nativeRoot)
    return
  }
  if (command === "host-key") {
    process.stdout.write(`${hostBottleKey(hashNativeInputs(nativeRoot), readRequiredFlag("--zig"))}\n`)
    return
  }
  if (command === "host-verify") {
    verifyBottle(libRoot, HOST_BOTTLE, readRequiredFlag("--zig"), nativeRoot)
    return
  }
  if (command === "host-stage") {
    stageHostBottle(libRoot, readRequiredFlag("--zig"), nativeRoot)
    return
  }
  if (command === "package") {
    runPackage({
      hit: readBoolean("--hit"),
      all: hasFlag("--all"),
      skipSymbols: hasFlag("--skip-symbols"),
      lib: hasFlag("--lib"),
    })
    return
  }
  throw new Error("Usage: native-bottle.ts <hash|key|verify|stage|host-key|host-verify|host-stage|package>")
}

const entry = process.argv[1]
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
