import { plugin as registerBunPlugin, type BunPlugin } from "bun"
import { readFile } from "node:fs/promises"
import { transformSolidSource, type ResolveImportPath } from "./solid-transform.js"

const solidTransformStateKey = Symbol.for("opentui.solid.transform")

type SolidTransformRuntime = {
  moduleName?: string
  resolvePath?: ResolveImportPath
}

type SolidTransformState = {
  installed: boolean
  runtime?: SolidTransformRuntime
}

type GlobalSolidTransformState = typeof globalThis & {
  [solidTransformStateKey]?: SolidTransformState
}

export interface CreateSolidTransformPluginOptions {
  moduleName?: string
  resolvePath?: ResolveImportPath
}

const getSolidTransformState = (): SolidTransformState => {
  const state = globalThis as GlobalSolidTransformState
  state[solidTransformStateKey] ??= { installed: false }
  return state[solidTransformStateKey]
}

const getSolidTransformRuntime = (): SolidTransformRuntime => {
  return getSolidTransformState().runtime ?? {}
}

const hasSolidTransformRuntime = (input: CreateSolidTransformPluginOptions): boolean => {
  return input.moduleName !== undefined || input.resolvePath !== undefined
}

export function ensureSolidTransformPlugin(input: CreateSolidTransformPluginOptions = {}): boolean {
  const state = getSolidTransformState()

  if (hasSolidTransformRuntime(input)) {
    state.runtime = {
      moduleName: input.moduleName,
      resolvePath: input.resolvePath,
    }
  }

  if (state.installed) {
    return false
  }

  registerBunPlugin(createSolidTransformPlugin())
  state.installed = true
  return true
}

export function resetSolidTransformPluginState(): void {
  const state = getSolidTransformState()
  state.installed = false
  delete state.runtime
}

async function readSource(path: string, mapPath = (path: string) => path) {
  const read = async (filename: string) => {
    const path = mapPath(filename)
    return { path, code: await readFile(path, "utf8") }
  }

  try {
    return await read(path)
  } catch (error) {
    if (!isMissingPath(error)) throw error

    // Bun may pass a decoded filesystem path or append a module suffix. Preserve a real filename first,
    // then try suffix boundaries after a supported extension without discarding punctuation in directories.
    for (const match of [...path.matchAll(/\.[cm]?[jt]sx?(?=[?#])/g)].reverse()) {
      const filename = path.slice(0, match.index + match[0].length)
      try {
        return await read(filename)
      } catch (candidateError) {
        if (!isMissingPath(candidateError)) throw candidateError
      }
    }

    throw error
  }
}

function isMissingPath(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")
}

export function createSolidTransformPlugin(input: CreateSolidTransformPluginOptions = {}): BunPlugin {
  // JSX always needs the Solid compiler, including in node_modules, where installed runtime plugins ship TSX. Plain
  // JS and TS in node_modules stay out: routing CJS through onLoad breaks its interop.
  const sourceFilter = input.resolvePath
    ? /(?:^(?!.*[/\\]node_modules[/\\]).*\.[cm]?[jt]s|\.[cm]?[jt]sx)(?:[?#].*)?$/
    : /\.[cm]?[jt]sx(?:[?#].*)?$/

  return {
    name: "bun-plugin-solid",
    setup: (build) => {
      build.onLoad({ filter: /[/\\]node_modules[/\\]solid-js[/\\]dist[/\\]server\.js(?:[?#].*)?$/ }, async (args) => {
        const { code } = await readSource(args.path, (file) => file.replace(/server\.js$/, "solid.js"))
        return { contents: code, loader: "js" }
      })

      build.onLoad(
        { filter: /[/\\]node_modules[/\\]solid-js[/\\]store[/\\]dist[/\\]server\.js(?:[?#].*)?$/ },
        async (args) => {
          const { code } = await readSource(args.path, (file) => file.replace(/server\.js$/, "store.js"))
          return { contents: code, loader: "js" }
        },
      )

      build.onLoad({ filter: sourceFilter }, async (args) => {
        const { path, code } = await readSource(args.path)
        const runtime = getSolidTransformRuntime()
        const moduleName = input.moduleName ?? runtime.moduleName ?? "@opentui/solid"
        const resolvePath = input.resolvePath ?? runtime.resolvePath
        const contents = await transformSolidSource(code, {
          filename: path,
          moduleName,
          resolvePath,
        })

        return {
          contents,
          loader: "js",
        }
      })
    },
  }
}

const solidTransformPlugin = createSolidTransformPlugin()

export default solidTransformPlugin
