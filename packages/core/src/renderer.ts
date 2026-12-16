import { appendFileSync, writeFileSync } from "node:fs"
import { Writable } from "node:stream"
import { StringDecoder } from "node:string_decoder"
import tty from "node:tty"
import { ANSI } from "./ansi.js"
import { destroyTimelineEngine } from "./animation/Timeline.js"
import { Renderable, RootRenderable } from "./Renderable.js"
import { BoxRenderable } from "./renderables/Box.js"
import { CodeRenderable } from "./renderables/Code.js"
import { ImageRenderable } from "./renderables/Image.js"
import { TextRenderable } from "./renderables/Text.js"
import {
  DebugOverlayCorner,
  type AnimationTickCallback,
  type AnimationTickOptions,
  type CursorStyleOptions,
  type MousePointerStyle,
  type ProgramResume,
  type ProgramStatus,
  type RenderContext,
  type TerminalCapabilities,
  type ThemeMode,
  type SelectionBehavior,
  type ViewportBounds,
  type WidthMethod,
} from "./types.js"
import { RGBA, parseColor, type ColorInput } from "./lib/RGBA.js"
import { nativeConstants } from "./native-abi.generated.js"
import { OptimizedBuffer } from "./buffer.js"
import {
  LogLevel,
  NativeError,
  NativeSessionRenderStatus,
  NativeSessionTerminalPhase,
  NativeStatus,
  type NativeBufferedOutput,
  type NativeRenderStats,
  type RenderLib,
  type ContextBufferHandle,
  type SynchronizedOutput,
} from "./zig.js"
import { NativeSession } from "./NativeSession.js"
import { NativeScene } from "./NativeScene.js"
import { TerminalConsole, type ConsoleOptions, capture } from "./console.js"
import { type MouseEventType, type RawMouseEvent, type ScrollInfo } from "./lib/parse.mouse.js"
import { Selection } from "./lib/selection.js"
import { ClipboardTarget } from "./lib/clipboard.js"
import { EventEmitter } from "events"
import { singleton } from "./lib/singleton.js"
import { getObjectsInViewport } from "./lib/objects-in-viewport.js"
import { KeyHandler, InternalKeyHandler } from "./lib/KeyHandler.js"
import { isEditBufferRenderable, type EditBufferRenderable } from "./renderables/EditBufferRenderable.js"
import { env, registerEnvVar } from "./lib/env.js"
import { destroyTreeSitterClient } from "./lib/tree-sitter/index.js"
import {
  applyPaletteReplies,
  buildTerminalPaletteSignature,
  createTerminalPalette,
  emptyTerminalColors,
  normalizeTerminalPalette,
  type TerminalPaletteDetector,
  type TerminalColors,
  type GetPaletteOptions,
} from "./lib/terminal-palette.js"
import { calculateRenderGeometry } from "./lib/render-geometry.js"
import { stringWidth } from "./platform/runtime.js"
import { measureEditText } from "./edit-buffer.js"
import {
  isCapabilityResponse,
  isExplicitWidthReport,
  isPixelResolutionResponse,
  parsePixelResolution,
} from "./lib/terminal-capability-detection.js"
import { type Clock, type TimerHandle, SystemClock } from "./lib/clock.js"
import { NativeStdinParser, type StdinEvent, type StdinParserProtocolContext } from "./lib/stdin-parser-native.js"
import { parseKeypress } from "./lib/parse.keypress.js"
import { matchesKeyBinding } from "./lib/keybinding.internal.js"
import { RendererThemeMode } from "./renderer-theme-mode.js"

registerEnvVar({
  name: "OTUI_DUMP_CAPTURES",
  description: "Dump captured stdout and console caches when the renderer exit handler runs.",
  type: "boolean",
  default: false,
})

registerEnvVar({
  name: "OTUI_USE_ALTERNATE_SCREEN",
  description: "When explicitly set, force screen mode selection: true=alternate-screen, false=main-screen.",
  type: "boolean",
  default: true,
})

registerEnvVar({
  name: "OTUI_OVERRIDE_STDOUT",
  description: "When explicitly set, force stdout routing: false=passthrough, true=capture in split-footer mode.",
  type: "boolean",
  default: true,
})

registerEnvVar({
  name: "OTUI_DEBUG",
  description: "Enable debug mode to capture all raw input for debugging purposes.",
  type: "boolean",
  default: false,
})

registerEnvVar({
  name: "OTUI_STDIN_LOG",
  description: "Write the raw stdin byte stream to this file for debugging.",
  type: "string",
  default: "",
})

registerEnvVar({
  name: "OTUI_SHOW_STATS",
  description: "Show the debug overlay at startup.",
  type: "boolean",
  default: false,
})

export type KittyImageTransport = "raw" | "zlib" | "file"
const KITTY_IMAGE_TRANSPORTS: KittyImageTransport[] = ["raw", "zlib", "file"]

export interface KittyImageTransportStatus {
  requested: KittyImageTransport
  effective: "raw" | "zlib" | "png" | "file"
  fileState: "disabled" | "probing" | "ready" | "unsupported" | "timeout" | "io-error" | "cancelled"
  fallback: "none" | "not-ready" | "unavailable" | "budget" | "busy" | "preparation" | "compression"
  pendingFiles: number
  pendingBytes: number
}

export interface CliRendererConfig {
  /** Transfer this driver's ownership after attachment succeeds. Requires the same stdout. */
  nativeSession?: NativeSession
  // Read input from this stream. Defaults to process.stdin. Any `Readable`
  // works; capabilities like `setRawMode` are duck-typed and used when present.
  stdin?: NodeJS.ReadStream

  // Destination for rendered output. Defaults to process.stdout. The native
  // Session borrows this Writable and preserves output order and completion.
  // TTY capabilities like `columns`/`rows` are duck-typed.
  stdout?: NodeJS.WriteStream

  // Fallback terminal width when `stdout.columns` is not available. Useful
  // when running against a non-TTY `Writable` (e.g. an SSH channel) where
  // initial dimensions come from elsewhere. Default 80.
  width?: number

  // Fallback terminal height when `stdout.rows` is not available. Default 24.
  height?: number

  // Tell the native renderer it is driving a remote terminal. When omitted,
  // native startup auto-detects SSH/mosh sessions; custom stdout feed output
  // defaults to remote because it is not connected to the host TTY directly.
  remote?: boolean

  // Wrap each frame in synchronized output (DEC mode 2026) so the terminal shows it whole.
  // "auto" (the default) leaves it out for a remote session whose terminal did not report mode
  // 2026 or whose app runs inside tmux, screen or Zellij on its own host, between the app and the
  // link, where it costs bytes on the link. In tmux it also leaves out a frame that shows a Sixel
  // image. "always" and "never" force it.
  synchronizedOutput?: SynchronizedOutput

  // Raw is the default. File requires a local terminal with medium and upload ACK support.
  kittyImageTransport?: KittyImageTransport

  // Use an in-memory native buffered output destination instead of process stdout.
  // Intended for test helpers that need native rendering without terminal I/O.
  bufferedOutput?: NativeBufferedOutput

  // Call renderer.destroy() when Ctrl+C is pressed. Defaults to true.
  exitOnCtrlC?: boolean

  // Clean up on these signals. Defaults to the common termination signals.
  exitSignals?: NodeJS.Signals[]

  // Clear owned screen regions on suspend/destroy. Defaults to true.
  clearOnShutdown?: boolean

  // Forward these env var names to native terminal detection.
  forwardEnvKeys?: string[]

  // Send these values to native terminal detection, for example a remote
  // client's TERM. They replace forwarded values with the same name.
  environment?: Readonly<Record<string, string>>

  // Wait this long before handling resize events. Defaults to 100 ms.
  debounceDelay?: number

  // Aim for this many frames per second in continuous mode. Defaults to 30.
  targetFps?: number

  // Cap immediate re-renders at this frame rate. Defaults to 60.
  maxFps?: number

  // Emit memory snapshots on this interval in ms. Set 0 to disable.
  memorySnapshotInterval?: number

  // Collect frame timing stats for the debug overlay.
  gatherStats?: boolean

  // Keep this many timing samples. Defaults to 300.
  maxStatSamples?: number

  // Pass options to the built-in console overlay.
  consoleOptions?: Omit<ConsoleOptions, "clock">

  // Run these hooks after each render pass.
  postProcessFns?: ((buffer: OptimizedBuffer, deltaTime: number) => void)[]

  // Track mouse move events. Defaults to true.
  enableMouseMovement?: boolean

  // Enable mouse input. Defaults to true.
  useMouse?: boolean

  // Focus the nearest focusable renderable on left click. Defaults to true.
  autoFocus?: boolean

  // Choose where the renderer owns terminal space. Defaults to "alternate-screen".
  screenMode?: ScreenMode

  // Set the requested footer height for "split-footer". Defaults to 12.
  footerHeight?: number

  // Choose what happens to writes that go through `stdout.write`.
  externalOutputMode?: ExternalOutputMode

  // Choose what the built-in console overlay does.
  consoleMode?: ConsoleMode

  // Set Kitty keyboard protocol flags, or null to disable them.
  useKittyKeyboard?: KittyKeyboardOptions | null

  // Fill the render buffer with this background color. Default transparent.
  backgroundColor?: ColorInput

  // Selection colours for renderables that set none of their own. Without them a selection inverts its cells.
  selectionBg?: ColorInput
  selectionFg?: ColorInput

  // Open the console overlay on uncaught errors. Defaults to true in development.
  openConsoleOnError?: boolean

  // Run these input handlers before the built-in handlers.
  prependInputHandlers?: ((sequence: string) => boolean)[]

  // Use a custom clock for timers and tests.
  clock?: Clock

  // Run after destroy() finishes cleanup.
  onDestroy?: () => void
}

// Controls how the renderer uses terminal space:
//
// - "alternate-screen": Use the terminal's alternate screen buffer.
//
// - "main-screen": Render on the main screen.
//
// - "split-footer": Keep the renderer in a reserved footer on the main screen.
export type ScreenMode = "alternate-screen" | "main-screen" | "split-footer"

// Controls writes that go through the configured `stdout.write`.
//
// - "capture-stdout": Queue stdout and replay it above the split footer.
//   Only valid with "split-footer".
//
// - "passthrough": Leave stdout alone.
export type ExternalOutputMode = "capture-stdout" | "passthrough"

export interface CliRendererExternalOutputEvent {
  snapshot: OptimizedBuffer
  rowColumns: number
  startOnNewLine: boolean
  trailingNewline: boolean
}

// Controls the built-in console overlay:
//
// - "console-overlay": Capture `console.*` output and show the overlay.
//
// - "disabled": Hide the overlay. `OTUI_USE_CONSOLE` controls global console
//   capture.
export type ConsoleMode = "console-overlay" | "disabled"

export type PixelResolution = {
  width: number
  height: number
}

export interface CliRendererStats extends NativeRenderStats {
  fps: number
  frameCount: number
  frameTimes: number[]
  averageFrameTime: number
  minFrameTime: number
  maxFrameTime: number
  frameCallbackTime: number
}

export interface CliRendererFrameEvent {
  frameId: number
}

export interface CliRendererErrorEvent {
  error: Error
  renderable: Renderable | undefined
}

/** A frame whose output, without image uploads, is larger than one frame of Session output. */
export interface CliRendererFrameDroppedEvent {
  /** The frame's encoded size in bytes. */
  bytes: number
  /** The most bytes one frame can write. */
  limit: number
}

export interface RendererSchedulerState {
  isRunning: boolean
  isRendering: boolean
  hasScheduledRender: boolean
}

export interface ScrollbackRenderContext {
  width: number
  widthMethod: WidthMethod
  tailColumn: number
  renderContext: RenderContext
}

export interface ScrollbackSnapshot {
  root: Renderable
  width?: number
  height?: number
  rowColumns?: number
  startOnNewLine?: boolean
  trailingNewline?: boolean
  teardown?: () => void
}

export type ScrollbackWriter = (ctx: ScrollbackRenderContext) => ScrollbackSnapshot

export interface ScrollbackSurfaceOptions {
  startOnNewLine?: boolean
}

export interface ScrollbackSurfaceCommitOptions {
  rowColumns?: number
  trailingNewline?: boolean
}

export interface ScrollbackSurface {
  readonly renderContext: RenderContext
  readonly root: Renderable
  readonly width: number
  readonly height: number
  readonly isDestroyed: boolean

  render(): void
  settle(timeoutMs?: number): Promise<void>
  commitRows(startRow: number, endRowExclusive: number, options?: ScrollbackSurfaceCommitOptions): void
  destroy(): void
}

export interface SplitFooterReplayResetOptions {
  clearSavedLines?: boolean
}

const DEFAULT_FOOTER_HEIGHT = 12
const MAX_SCROLLBACK_SURFACE_HEIGHT_PASSES = 4
const TRANSPARENT_RGBA = RGBA.fromValues(0, 0, 0, 0)

let scrollbackSurfaceCounter = 0

function normalizeFooterHeight(footerHeight: number | undefined): number {
  if (footerHeight === undefined) {
    return DEFAULT_FOOTER_HEIGHT
  }

  if (!Number.isFinite(footerHeight)) {
    throw new Error("footerHeight must be a finite number")
  }

  const normalizedFooterHeight = Math.trunc(footerHeight)
  if (normalizedFooterHeight <= 0) {
    throw new Error("footerHeight must be greater than 0")
  }

  return normalizedFooterHeight
}

function resolveModes(config: CliRendererConfig): {
  screenMode: ScreenMode
  footerHeight: number
  externalOutputMode: ExternalOutputMode
} {
  let screenMode = config.screenMode ?? "alternate-screen"
  if (process.env.OTUI_USE_ALTERNATE_SCREEN !== undefined) {
    screenMode = env.OTUI_USE_ALTERNATE_SCREEN ? "alternate-screen" : "main-screen"
  }

  const footerHeight =
    screenMode === "split-footer" ? normalizeFooterHeight(config.footerHeight) : DEFAULT_FOOTER_HEIGHT

  let externalOutputMode =
    config.externalOutputMode ?? (screenMode === "split-footer" ? "capture-stdout" : "passthrough")
  if (process.env.OTUI_OVERRIDE_STDOUT !== undefined) {
    externalOutputMode = env.OTUI_OVERRIDE_STDOUT && screenMode === "split-footer" ? "capture-stdout" : "passthrough"
  }

  if (externalOutputMode === "capture-stdout" && screenMode !== "split-footer") {
    throw new Error('externalOutputMode "capture-stdout" requires screenMode "split-footer"')
  }

  return {
    screenMode,
    footerHeight,
    externalOutputMode,
  }
}

type ExternalOutputCommit = {
  snapshot: OptimizedBuffer
  rowColumns: number
  startOnNewLine: boolean
  trailingNewline: boolean
  nativeSnapshot?: ContextBufferHandle
  // Captured stdout only: the commit ends its terminal row (a newline, a wrap, or the last column).
  endsRow?: boolean
}

// One captured stdout row of `cells` terminal cells.
type StdoutRow = { line: string; cells: number; trailingNewline: boolean; endsRow: boolean }

const STDOUT_TAB_WIDTH = 8
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
// A CSI, a string ended by BEL (its ESC \ is an ESC sequence), or an ESC sequence; a group is a final byte. Each ends
// at a byte it cannot hold.
const STDOUT_ESCAPE = /\x1b(?:\[[\x20-\x3f]*([\x40-\x7e])?|[\]PX^_][^\x00-\x1f]*(\x07)?|[\x20-\x2f]*([\x30-\x7e])?)/g

type PendingSplitFooterTransition = {
  mode: "viewport-scroll" | "clear-stale-rows"
  sourceTopLine: number
  sourceHeight: number
  targetTopLine: number
  targetHeight: number
  scrollLines?: number
}

/**
 * Columns of each snapshot row up to `rowColumns`, without trailing empty cells. The continuation cells of a trailing
 * wide grapheme stay: they occupy terminal columns.
 */
function snapshotRowWidths(snapshot: OptimizedBuffer, rowColumns: number): number[] {
  return snapshot.withBuffers(({ width, height, char }) => {
    const widths: number[] = []
    for (let y = 0; y < height; y += 1) {
      let x = rowColumns
      while (x > 0 && char[y * width + x - 1] === 0) x -= 1
      widths.push(x)
    }
    return widths
  })
}

// `bytes` estimates the memory of a captured stdout row, 0 for writer commits; `dropped` counts a marker's rows.
type QueuedCommit = ExternalOutputCommit & {
  cells: number
  rowWidths: readonly number[]
  bytes: number
  dropped: number
}

// About 9,700 queued 80-column rows: 40 s of output at 8 rows per frame and 30 frames per second. A queued captured row
// costs about 3 KiB plus 48 bytes per cell (RSS measured on Linux x64).
const CAPTURED_STDOUT_MAX_BYTES = 64 * 1024 * 1024
const SPLIT_WRITERS_PER_FRAME = 8
const CAPTURED_STDOUT_HIGH_WATER_BYTES = CAPTURED_STDOUT_MAX_BYTES / 2
const capturedRowBytes = (cells: number) => 3072 + 48 * cells

/** Runs every cleanup, then rethrows the first failure. */
function runCleanups(cleanups: readonly (() => void)[]): void {
  let failure: { error: unknown } | undefined
  for (const cleanup of cleanups) {
    try {
      cleanup()
    } catch (error) {
      failure ??= { error }
    }
  }
  if (failure) throw failure.error
}

// Captured stdout is bounded in bytes (see `collapse`); writer commits are not. One native split render admits at most
// the Session output capacity at 24 bytes per snapshot cell, so each batch takes head commits up to that many cells,
// and a larger single commit is refused.
class ExternalOutputQueue {
  private commits: QueuedCommit[] = []
  capturedBytes = 0
  private drainPending = false

  constructor(
    private readonly maxCells: number,
    private readonly onDrain: () => void,
  ) {}

  owns(snapshot: OptimizedBuffer): boolean {
    return this.commits.some((commit) => commit.snapshot === snapshot)
  }

  get size(): number {
    return this.commits.length
  }

  writeSnapshots(commits: readonly ExternalOutputCommit[], captured: boolean): readonly QueuedCommit[] {
    // Every frame renders the queue head, so one invalid entry would fail every later frame and the close flush.
    for (const { rowColumns, snapshot } of commits) {
      if (!Number.isInteger(rowColumns) || rowColumns < 0 || rowColumns > snapshot.width) {
        throw new RangeError("Scrollback commit rowColumns must be an integer from 0 to the snapshot width")
      }
      if (snapshot.width * snapshot.height > this.maxCells) {
        throw new Error("Scrollback snapshot exceeds the Session output capacity")
      }
    }
    const entries = commits.map((commit) => this.entry(commit, captured, 0))
    for (const entry of entries) {
      this.commits.push(entry)
      this.capturedBytes += entry.bytes
    }
    return entries
  }

  private entry(commit: ExternalOutputCommit, captured: boolean, dropped: number): QueuedCommit {
    const cells = commit.snapshot.width * commit.snapshot.height
    // Queued snapshots never change, so tail-column predictions read each one once, here.
    const rowWidths = snapshotRowWidths(commit.snapshot, commit.rowColumns)
    return { ...commit, cells, rowWidths, bytes: captured ? capturedRowBytes(cells) : 0, dropped }
  }

  /** False from the high-water mark on, until frames take the captured bytes below it again. */
  writable(): boolean {
    if (this.capturedBytes >= CAPTURED_STDOUT_HIGH_WATER_BYTES) this.drainPending = true
    return !this.drainPending
  }

  /** True once per refusal: when the captured bytes are below the high-water mark, or at close (`force`). */
  takeDrain(force = false): boolean {
    if (!this.drainPending || (!force && this.capturedBytes >= CAPTURED_STDOUT_HIGH_WATER_BYTES)) return false
    this.drainPending = false
    return true
  }

  /**
   * Past the bound, or with `trimmed` rows already cut from the write that starts at `incoming`, removes the oldest
   * captured rows from `start` on until the captured bytes reach the high-water mark, finishing a terminal row it has
   * started. Each run of removed rows, and the trimmed rows, becomes one `marker` row in its place; an earlier marker
   * adds its count. Runs pass writer rows and end at kept captured rows and at the replay `boundary`, whose new count
   * it returns.
   */
  collapse(
    limits: { start: number; boundary: number; incoming: number; trimmed: number },
    marker: (rows: number) => ExternalOutputCommit,
  ): { markers: ExternalOutputCommit[]; removed: Set<OptimizedBuffer>; boundary: number } | null {
    if (this.capturedBytes <= CAPTURED_STDOUT_MAX_BYTES && limits.trimmed === 0) return null
    const kept: QueuedCommit[] = []
    const removed = new Set<OptimizedBuffer>()
    const runs: { index: number; rows: number }[] = []
    let bytes = this.capturedBytes
    let open = false
    let partial = false
    let boundary = -1
    const endRow = () => {
      if (partial) runs.at(-1)!.rows += 1
      partial = false
    }
    const close = () => {
      endRow()
      open = false
    }
    for (const [index, commit] of this.commits.entries()) {
      if (index === limits.boundary) {
        close()
        boundary = kept.length + runs.length
      }
      if (index === limits.incoming && limits.trimmed > 0) {
        if (!open) runs.push({ index: kept.length, rows: 0 })
        runs.at(-1)!.rows += limits.trimmed
        open = true
        partial = false
      }
      if (index < limits.start || commit.bytes === 0 || (bytes <= CAPTURED_STDOUT_HIGH_WATER_BYTES && !partial)) {
        // A writer row ends a dropped row, not the run: the drops on both sides share one marker.
        if (commit.bytes === 0) endRow()
        else close()
        kept.push(commit)
        continue
      }
      if (!open) runs.push({ index: kept.length, rows: 0 })
      open = true
      partial = !commit.endsRow
      runs.at(-1)!.rows += commit.dropped || (commit.endsRow ? 1 : 0)
      removed.add(commit.snapshot)
      bytes -= commit.bytes
    }
    close()
    if (runs.length === 0) return null
    const markers = runs.map((run) => marker(run.rows))
    for (let run = runs.length - 1; run >= 0; run--) {
      const entry = this.entry(markers[run]!, true, runs[run]!.rows)
      kept.splice(runs[run]!.index, 0, entry)
      this.capturedBytes += entry.bytes
    }
    const gone = this.commits.filter((commit) => removed.has(commit.snapshot))
    this.commits = kept
    // The write that overflowed is refused, and no drain follows until frames take rows.
    this.drainPending = true
    this.release(gone, false)
    return { markers, removed, boundary: boundary < 0 ? kept.length : boundary }
  }

  // The head commits, at most `limit` and `maxWriters` writer snapshots, that fit one native split render; never empty
  // unless the queue is. Ordinary frames stay at 8 writer snapshots so styled rows do not delay the footer on a slow
  // link; the single frame carrying a replay clear may take up to OT_SPLIT_SNAPSHOTS_MAX.
  batch(limit: number, maxWriters: number = SPLIT_WRITERS_PER_FRAME): readonly QueuedCommit[] {
    // An empty batch would never drain the queue.
    if (!(limit >= 1)) throw new RangeError("ExternalOutputQueue.batch requires a limit of at least 1")
    let count = 0
    let cells = 0
    let writers = 0
    while (count < Math.min(limit, this.commits.length)) {
      cells += this.commits[count]!.cells
      writers += this.commits[count]!.bytes === 0 ? 1 : 0
      if (cells > this.maxCells || writers > maxWriters) break
      count += 1
    }
    return this.commits.slice(0, count)
  }

  peek(limit: number = Number.POSITIVE_INFINITY): readonly QueuedCommit[] {
    return this.commits.slice(0, limit)
  }

  claim(): ExternalOutputCommit[] {
    const output = this.commits
    this.commits = []
    return output
  }

  drop(count: number): void {
    this.release(this.commits.splice(0, count))
  }

  private release(removed: readonly QueuedCommit[], drain = true): void {
    for (const commit of removed) {
      this.capturedBytes -= commit.bytes
      commit.snapshot.destroy()
    }
    if (drain && this.drainPending && this.capturedBytes < CAPTURED_STDOUT_HIGH_WATER_BYTES) this.onDrain()
  }

  clear(): void {
    this.drop(this.commits.length)
  }
}

class ScrollbackSnapshotRenderContext extends EventEmitter implements RenderContext {
  public width: number
  public height: number
  public terminalWidth: number
  public terminalHeight: number
  public resolution: PixelResolution | null
  public frameId = 0
  public widthMethod: WidthMethod
  public capabilities: TerminalCapabilities | null
  public hasSelection: boolean = false
  public currentFocusedRenderable: Renderable | null = null
  public keyInput: KeyHandler
  public _internalKeyInput: InternalKeyHandler
  public readonly nativeScene: NativeScene
  public root!: RootRenderable
  public nextRenderBuffer!: OptimizedBuffer
  public isDestroyed = false
  public controlState = RendererControlState.IDLE
  private readonly detachedSession: NativeSession

  constructor(
    width: number,
    height: number,
    widthMethod: WidthMethod,
    terminalWidth: number,
    terminalHeight: number,
    resolution: PixelResolution | null,
    capabilities: TerminalCapabilities | null,
    private readonly nativeOwner: NativeSession,
    public readonly clock: Clock,
  ) {
    super()
    this.width = width
    this.height = height
    this.terminalWidth = terminalWidth
    this.terminalHeight = terminalHeight
    this.resolution = resolution
    this.capabilities = capabilities
    this.widthMethod = widthMethod
    this.keyInput = new KeyHandler()
    this._internalKeyInput = new InternalKeyHandler()
    this.detachedSession = nativeOwner.createDetached({ width, height, remote: true, environment: {} }, () => {
      this.nativeScene?.cancelFrame()
      this.nativeScene?.destroy()
    })
    try {
      nativeOwner.renderLib.sessionSyncDetached(nativeOwner.context, this.detachedSession.session, nativeOwner.session)
      this.nativeScene = new NativeScene(this.detachedSession, this)
      this.nextRenderBuffer = OptimizedBuffer.fromSession(
        nativeOwner.renderLib,
        nativeOwner.context,
        this.detachedSession.session,
        "next",
        () => this.nativeScene.frame,
      )
    } catch (error) {
      this.detachedSession.dispose()
      throw error
    }
  }

  public renderSnapshot(root: RootRenderable, buffer: OptimizedBuffer): void {
    this.root = root
    this.detachedSession.renderLib.sessionSyncDetached(
      this.detachedSession.context,
      this.detachedSession.session,
      this.nativeOwner.session,
    )
    this.detachedSession.resize(this.width, this.height)
    try {
      this.nativeScene.paint(0, () => ({
        background: TRANSPARENT_RGBA,
        useMouse: false,
        excludedHitNum: 0,
        preserveUnwritten: true,
      }))
      if (!this.nativeScene.frame) throw new Error("Detached scene did not complete painting")
      this.detachedSession.renderLib.sceneFrameCopyBuffer(
        this.detachedSession.context,
        this.detachedSession.session,
        this.nativeScene.frame,
        buffer._getSceneHandle(this.nativeScene),
      )
    } finally {
      this.nativeScene.cancelFrame()
      if (this.isDestroyed) this.disposeSession()
    }
  }

  public destroy(): void {
    if (this.isDestroyed) return
    this.isDestroyed = true
    runCleanups([
      () => this.removeAllListeners(),
      () => this.keyInput.removeAllListeners(),
      () => this._internalKeyInput.removeAllListeners(),
      () => this.disposeSession(),
    ])
  }

  private disposeSession(): void {
    const dispose = () => this.detachedSession.dispose()
    if (!this.root?._deferUntilCleanupComplete(dispose)) dispose()
  }

  public requestRender(): void {}
  public requestAnimationFrame(_callback: FrameRequestCallback): number {
    return -1
  }
  public cancelAnimationFrame(_handle: number): void {}
  public setCursorPosition(_x: number, _y: number, _visible: boolean): void {}
  public setCursorStyle(_options: CursorStyleOptions): void {}
  public setCursorColor(_color: RGBA): void {}
  public setMousePointer(_shape: MousePointerStyle): void {}
  public requestLive(): void {}
  public dropLive(): void {}
  public onAnimationTick(): () => void {
    return () => {}
  }
  public getSelection(): Selection | null {
    return null
  }
  public get currentFocusedEditor(): EditBufferRenderable | null {
    if (!this.currentFocusedRenderable) return null
    if (!isEditBufferRenderable(this.currentFocusedRenderable)) return null
    return this.currentFocusedRenderable
  }
  public requestSelectionUpdate(): void {}
  public focusRenderable(renderable: Renderable): void {
    this.currentFocusedRenderable = renderable
  }
  public blurRenderable(renderable: Renderable): void {
    if (this.currentFocusedRenderable === renderable) {
      this.currentFocusedRenderable = null
    }
  }
  public registerLifecyclePass(renderable: Renderable): void {
    this.getLifecyclePasses().add(renderable)
  }
  public unregisterLifecyclePass(renderable: Renderable): void {
    this.getLifecyclePasses().delete(renderable)
  }
  public getLifecyclePasses(): Set<Renderable> {
    return this.nativeScene.lifecyclePasses
  }
  public clearSelection(): void {}
  public startSelection(_renderable: Renderable, _x: number, _y: number, _behavior?: SelectionBehavior): void {}
  public updateSelection(
    _currentRenderable: Renderable | undefined,
    _x: number,
    _y: number,
    _options?: { finishDragging?: boolean },
  ): void {}
}

const DEFAULT_FORWARDED_ENV_KEYS = [
  "TMPDIR",
  "SSH_CONNECTION",
  "SSH_CLIENT",
  "SSH_TTY",
  "MOSH_CONNECTION",
  "TMUX",
  "ZELLIJ",
  "ZELLIJ_SESSION_NAME",
  "ZELLIJ_PANE_ID",
  "TERM",
  "OPENTUI_GRAPHICS",
  "OPENTUI_IMAGE_PROTOCOL",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TERM_FEATURES",
  "VTE_VERSION",
  "XTERM_VERSION",
  "KONSOLE_VERSION",
  "FORCE_HYPERLINK",
  "ALACRITTY_SOCKET",
  "ALACRITTY_LOG",
  "COLORTERM",
  "OPENTUI_FORCE_TRUECOLOR",
  "TERMUX_VERSION",
  "VHS_RECORD",
  "OPENTUI_FORCE_WCWIDTH",
  "OPENTUI_FORCE_UNICODE",
  "OPENTUI_FORCE_NOZWJ",
  "OPENTUI_FORCE_EXPLICIT_WIDTH",
  "OPENTUI_NOTIFICATION_PROTOCOL",
  "OPENTUI_NOTIFICATIONS",
  "WT_SESSION",
  "STY",
  "WSL_DISTRO_NAME",
  "WSL_INTEROP",
] as const

// Kitty keyboard protocol flags
// See: https://sw.kovidgoyal.net/kitty/keyboard-protocol/
const KITTY_FLAG_DISAMBIGUATE = nativeConstants.OT_KITTY_KEYBOARD_DISAMBIGUATE
const KITTY_FLAG_EVENT_TYPES = nativeConstants.OT_KITTY_KEYBOARD_EVENT_TYPES
const KITTY_FLAG_ALTERNATE_KEYS = nativeConstants.OT_KITTY_KEYBOARD_ALTERNATE_KEYS
const KITTY_FLAG_ALL_KEYS_AS_ESCAPES = nativeConstants.OT_KITTY_KEYBOARD_ALL_KEYS_AS_ESCAPES
const KITTY_FLAG_REPORT_TEXT = nativeConstants.OT_KITTY_KEYBOARD_REPORT_TEXT
const KITTY_FLAGS_ALL = nativeConstants.OT_KITTY_KEYBOARD_ALL

const NATIVE_PALETTE_QUERY_SIZE = 16
// The one reply clock: a peer that never answers DA1 gives no event that ends its batch.
const REPLY_BACKSTOP_MS = 5000
// Bounds the queries that a terminal ignoring CSI 14 t leaves unanswered.
const PIXEL_QUERIES_MAX = 4
const DA1_REPLY = /^\x1b\[\?[\d;]*c$/
const KITTY_KEYBOARD_REPLY = /^\x1b\[\?\d+u$/

/**
 * Queries written by one renderer call. Terminals answer in order, so in sentinel mode the packet ends with DA1 and
 * the DA1 reply ends the batch. A batch whose reply never comes ends at its backstop.
 */
interface ReplyBatch {
  kind: "startup" | "pixel" | "theme" | "palette"
  backstop: TimerHandle | null
  // A suspension or a paste may have taken its DA1 reply, so its backstop is no miss.
  excused: boolean
  end?: () => void
  palette?: PaletteReplies
}

/** A palette batch's result; `delivered` once its detection has returned it. */
interface PaletteReplies {
  colors: TerminalColors
  generation: number
  delivered: boolean
}

/**
 * Kitty Keyboard Protocol configuration options
 * See: https://sw.kovidgoyal.net/kitty/keyboard-protocol/#progressive-enhancement
 */
export interface KittyKeyboardOptions {
  /** Disambiguate escape codes (fixes ESC timing, alt+key ambiguity, ctrl+c as event). Default: true */
  disambiguate?: boolean
  /** Report alternate keys (numpad, shifted, base layout) for cross-keyboard shortcuts. Default: true */
  alternateKeys?: boolean
  /** Report event types (press/repeat/release). Default: false */
  events?: boolean
  /** Report all keys as escape codes. Default: false */
  allKeysAsEscapes?: boolean
  /** Report text associated with key events. Default: false */
  reportText?: boolean
}

/**
 * Build kitty keyboard protocol flags based on configuration
 * @param config Kitty keyboard configuration object (null/undefined = disabled)
 * @returns The combined flags value (0 = disabled, >0 = enabled)
 * @internal Exported for testing
 */
export function buildKittyKeyboardFlags(config: KittyKeyboardOptions | null | undefined): number {
  if (!config) {
    return 0
  }

  let flags = 0

  // Default: disambiguate + alternate keys (both default to true)
  // - Disambiguate (0b1): Fixes ESC timing issues, alt+key ambiguity, makes ctrl+c a key event
  // - Alternate keys (0b100): Reports shifted/base-layout keys for cross-keyboard shortcuts

  // disambiguate defaults to true unless explicitly set to false
  if (config.disambiguate !== false) {
    flags |= KITTY_FLAG_DISAMBIGUATE
  }

  // alternateKeys defaults to true unless explicitly set to false
  if (config.alternateKeys !== false) {
    flags |= KITTY_FLAG_ALTERNATE_KEYS
  }

  // Optional flags (default to false, only enabled when explicitly true)
  if (config.events === true) {
    flags |= KITTY_FLAG_EVENT_TYPES
  }

  if (config.allKeysAsEscapes === true) {
    flags |= KITTY_FLAG_ALL_KEYS_AS_ESCAPES
  }

  if (config.reportText === true) {
    flags |= KITTY_FLAG_REPORT_TEXT
  }

  return flags
}

export class MouseEvent {
  public readonly type: MouseEventType
  public readonly button: number
  public readonly x: number
  public readonly y: number
  public readonly source?: Renderable
  public readonly modifiers: {
    shift: boolean
    alt: boolean
    ctrl: boolean
  }
  public readonly scroll?: ScrollInfo
  public readonly target: Renderable | null
  public readonly currentTarget: Renderable | null = null
  public readonly isDragging?: boolean
  private _propagationStopped: boolean = false
  private _defaultPrevented: boolean = false

  public get propagationStopped(): boolean {
    return this._propagationStopped
  }

  public get defaultPrevented(): boolean {
    return this._defaultPrevented
  }

  constructor(target: Renderable | null, attributes: RawMouseEvent & { source?: Renderable; isDragging?: boolean }) {
    this.target = target
    this.type = attributes.type
    this.button = attributes.button
    this.x = attributes.x
    this.y = attributes.y
    this.modifiers = attributes.modifiers
    this.scroll = attributes.scroll
    this.source = attributes.source
    this.isDragging = attributes.isDragging
  }

  public stopPropagation(): void {
    this._propagationStopped = true
  }

  public preventDefault(): void {
    this._defaultPrevented = true
  }
}

export interface CliRendererHandlerErrorEvent {
  error: unknown
  event: MouseEvent
}

export enum MouseButton {
  LEFT = 0,
  MIDDLE = 1,
  RIGHT = 2,
  WHEEL_UP = 4,
  WHEEL_DOWN = 5,
}

// A wrapper can pipe process stdout while stdin stays on the terminal (`op run` does to mask secrets). Stdout then has
// no size, so the terminal's is read from fd 0, which works on Bun and Node alike.
function terminalSize(stdout: NodeJS.WriteStream): Pick<NodeJS.WriteStream, "columns" | "rows"> {
  if (stdout.columns || stdout !== process.stdout || !process.stdin.isTTY) return stdout
  try {
    const terminal = new tty.WriteStream(0)
    terminal.destroy()
    return { columns: terminal.columns, rows: terminal.rows }
  } catch {
    // After a hangup stdin still reports a TTY, but Node cannot open fd 0 as one (ERR_TTY_INIT_FAILED).
    return stdout
  }
}

const rendererTracker = singleton("RendererTracker", () => ({
  renderers: new Set<CliRenderer>(),
  streamOwners: new WeakMap<object, CliRenderer>(),
}))

/**
 * Create a CLI renderer and run its async terminal setup. The constructor
 * owns all stream and backend decisions; this factory only layers on the
 * `--delay-start` flag and the `await setupTerminal()` convenience.
 */
export async function createCliRenderer(config: CliRendererConfig = {}): Promise<CliRenderer> {
  if (process.argv.includes("--delay-start")) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
  const stdin = config.stdin ?? process.stdin
  const stdout = config.stdout ?? process.stdout

  // Prefer real TTY dimensions, then explicit config fallbacks, then defaults.
  // `||` (not `??`) preserves the historical falsy-fallback semantics where
  // `stdout.columns === 0` falls through rather than being treated as valid.
  const { columns, rows } = terminalSize(stdout)
  const width = columns || config.width || 80
  const height = rows || config.height || 24

  const renderer = new CliRenderer(stdin, stdout, width, height, config)
  try {
    await renderer.setupTerminal()
    return renderer
  } catch (error) {
    try {
      renderer.destroy()
    } catch (destroyError) {
      console.error("Error destroying partially-set-up renderer:", destroyError)
    }
    await renderer.closed.catch(() => {})
    throw error
  }
}

export enum CliRenderEvents {
  RESIZE = "resize",
  FRAME = "frame",
  RENDER_ERROR = "render:error",
  FRAME_DROPPED = "frame:dropped",
  HANDLER_ERROR = "handler:error",
  EXTERNAL_OUTPUT = "external_output",
  FOCUS = "focus",
  BLUR = "blur",
  FOCUSED_RENDERABLE = "focused_renderable",
  FOCUSED_EDITOR = "focused_editor",
  THEME_MODE = "theme_mode",
  PALETTE = "palette",
  CAPABILITIES = "capabilities",
  SELECTION = "selection",
  DEBUG_OVERLAY_TOGGLE = "debugOverlay:toggle",
  DESTROY = "destroy",
  MEMORY_SNAPSHOT = "memory:snapshot",
}

export enum RendererControlState {
  IDLE = "idle",
  AUTO_STARTED = "auto_started",
  EXPLICIT_STARTED = "explicit_started",
  EXPLICIT_PAUSED = "explicit_paused",
  EXPLICIT_SUSPENDED = "explicit_suspended",
  EXPLICIT_STOPPED = "explicit_stopped",
}

const CLICK_REPEAT_INTERVAL_MS = 500

// Timers can fire up to about 1 ms before clock.now() reaches their delay, so every tick window is at least this wide.
const ANIMATION_TIMER_SLACK_MS = 1

interface AnimationTicker {
  fps: number
  /** The tick window in ms × fps. Due times are next × 1000 / fps; a frame at `time` covers every due index up to
   * floor((time × fps + window) / 1000). Counting in these units keeps the default window (500) exact. */
  window: number
  next: number
  last: number
  callback: AnimationTickCallback
}

export class CliRenderer extends EventEmitter implements RenderContext {
  private static animationFrameId = 0
  private lib: RenderLib
  public readonly nativeScene: NativeScene
  private readonly nativeSession!: NativeSession
  private readonly nativeDestroyWait?: ReturnType<typeof Promise.withResolvers<void>>
  private readonly nativeClosed: Promise<void>
  private nativeTerminalTransition: Promise<void> | null = null
  private pendingNativeResize: { width: number; height: number } | null = null
  private pendingNativeMode: { screenMode: ScreenMode; footerHeight: number } | null = null
  private nativeSplitAcceptedCount = 0
  private nativeSplitFlush: Promise<void> | null = null
  private pendingNativeReplay: { options: SplitFooterReplayResetOptions; remaining: number } | null = null
  private readonly detachedSurfaces = new Set<() => void>()
  private nativeResizeWait: Promise<void> | null = null
  private nativeKittyKeyboardFlags = 0
  private kittyTransportMode: KittyImageTransport = "raw"
  private readonly synchronizedOutput?: SynchronizedOutput
  private kittyTransportTimer: TimerHandle | null = null
  private _lastSceneTimeMs = 0

  public get lastSceneTimeMs(): number {
    return this._lastSceneTimeMs
  }

  /** Await after destroy() before closing stdout or calling process.exit(). */
  public get closed(): Promise<void> {
    return this.nativeClosed
  }
  public stdin: NodeJS.ReadStream
  private stdout: NodeJS.WriteStream
  private exitOnCtrlC: boolean
  private exitSignals: NodeJS.Signals[]
  private _exitListenersAdded: boolean = false
  private _isDestroyed: boolean = false
  private _destroyPending: boolean = false
  private _destroyFinalized: boolean = false
  private _destroyCleanupPrepared: boolean = false
  private _streamLeaseAcquired: boolean = false
  private flushTerminalInputOnClose = false
  public nextRenderBuffer: OptimizedBuffer
  public currentRenderBuffer: OptimizedBuffer
  private _isRunning: boolean = false
  private _targetFps: number = 30
  private _maxFps: number = 60
  private automaticMemorySnapshot: boolean = false
  private memorySnapshotInterval: number
  private memorySnapshotTimer: TimerHandle | null = null
  private lastMemorySnapshot: {
    heapUsed: number
    heapTotal: number
    arrayBuffers: number
  } = {
    heapUsed: 0,
    heapTotal: 0,
    arrayBuffers: 0,
  }
  public readonly root: RootRenderable
  public width: number
  public height: number
  private gatherStats: boolean = false
  private frameTimes: number[] = []
  private maxStatSamples: number = 300
  private postProcessFns: ((buffer: OptimizedBuffer, deltaTime: number) => void)[] = []
  private backgroundColor: RGBA = RGBA.fromInts(0, 0, 0, 0)
  private _selectionBg: RGBA | undefined
  private _selectionFg: RGBA | undefined
  private waitingForPixelResolution: boolean = false
  private pixelResolutionRequeryPending: boolean = false
  // Pixel replies still owed; each consumes one.
  private unansweredPixelQueries = 0
  private replyBatches: ReplyBatch[] = []
  // No missed DA1 reply yet. After a miss, batches carry no DA1 and end at their backstop.
  private replySentinel = true
  /** The first cursor report of a setup answers its position query; later ones are probe replies or keys. */
  private startupCursorReportPending = false
  public readonly clock: Clock

  private rendering: boolean = false
  private renderingCompletion: PromiseWithResolvers<void> | null = null
  private renderTimeout: TimerHandle | null = null
  private lastTime: number = 0
  private frameCount: number = 0
  // Bumped once per loop() iteration; see RenderContext.frameId.
  private _frameId: number = 0
  private lastFpsTime: number = 0
  private currentFps: number = 0
  private targetFrameTime: number = 1000 / this._targetFps
  private minTargetFrameTime: number = 1000 / this._maxFps
  private immediateRerenderRequested: boolean = false

  private liveRequestCounter: number = 0
  private animationTickers = new Set<AnimationTicker>()
  private animationTimer: TimerHandle | null = null
  private _controlState: RendererControlState = RendererControlState.IDLE

  private frameCallbacks: ((deltaTime: number) => Promise<void>)[] = []
  private renderStats: {
    frameCount: number
    fps: number
    renderTime?: number
    frameCallbackTime: number
  } = {
    frameCount: 0,
    fps: 0,
    renderTime: 0,
    frameCallbackTime: 0,
  }
  public debugOverlay = {
    enabled: env.OTUI_SHOW_STATS,
    corner: DebugOverlayCorner.bottomRight,
  }

  private _console: TerminalConsole
  private _resolution: PixelResolution | null = null
  private _keyHandler: InternalKeyHandler
  private stdinParser: NativeStdinParser | null = null
  private readonly oscSubscribers = new Set<(sequence: string) => void>()
  private hasLoggedStdinParserError = false

  private animationRequest: Map<number, FrameRequestCallback> = new Map()
  private cancelFrameContinuation: (() => void) | null = null
  private cancelReadyFrame: (() => void) | null = null

  private resizeTimeoutId: TimerHandle | null = null
  private pendingResizeSawDifferentSize = false
  private terminalKeepAliveTimer: ReturnType<typeof setInterval> | null = null
  private xtVersionWaiters = new Set<() => void>()
  private splitStartupSeedTimeoutId: TimerHandle | null = null
  private pendingSplitStartupCursorSeed: boolean = false
  private resizeDebounceDelay: number = 100

  private enableMouseMovement: boolean = false
  private _useMouse: boolean = true
  private autoFocus: boolean = true
  private _screenMode: ScreenMode = "alternate-screen"
  private _footerHeight: number = DEFAULT_FOOTER_HEIGHT
  private _externalOutputMode: ExternalOutputMode = "passthrough"
  private clearOnShutdown: boolean = true
  private _suspendedMouseEnabled: boolean = false
  private _previousControlState: RendererControlState = RendererControlState.IDLE
  private capturedRenderable?: Renderable
  private pressedRenderable?: Renderable
  private lastDrag?: RawMouseEvent
  private lastOverRenderableNum: number = 0
  private lastOverRenderable?: Renderable

  private currentSelection: Selection | null = null
  private selectionContainers: Renderable[] = []
  private lastClick: { count: number; time: number; x: number; y: number; renderableId: number } | null = null

  private _splitHeight: number = 0
  private renderOffset: number = 0
  private splitTailColumn: number = 0
  // The native row count and tail belong to the normal screen behind the alternate screen.
  private parkedSplitScrollback = false
  // The tail after the last queued commit, so each captured write reads it in O(1); a reset or a resize voids it.
  private queuedSplitTail: { column: number; width: number } | null = null
  private pendingSplitFooterTransition: PendingSplitFooterTransition | null = null
  private pendingSplitClear = false
  // One-shot latch used to request a full split repaint after transitions
  // (resize/mode/output-path changes). Cleared after completed presentation.
  private forceFullRepaintRequested: boolean = false
  // Scrollback commits per frame: as many as one native split render takes; 1 after a batch too large for one frame.
  private splitCommitLimit: number = nativeConstants.OT_SPLIT_SNAPSHOTS_MAX
  private splitWriterLimit: number = SPLIT_WRITERS_PER_FRAME
  // The renderer state's dropped frame count already reported.
  private droppedFrames = 0
  // A frame was dropped since the last rendered one; native counts a partial frame only when its full repaint fails.
  private dropRetried = false

  private _terminalWidth: number = 0
  private _terminalHeight: number = 0
  private _terminalIsSetup: boolean = false

  private externalOutputQueue: ExternalOutputQueue
  private pendingExternalOutputMode: ExternalOutputMode | null = null
  private readonly stdoutDecoder = new StringDecoder("utf8")
  // Captured text a later write continues, in stream order: the unfinished last row, then a cut-off escape's kind.
  private stdoutRow = ""
  private stdoutEscape = ""
  private realStdoutWrite: (chunk: any, encoding?: any, callback?: any) => boolean

  private _useConsole: boolean = true
  private sigwinchHandler: () => void = (() => {
    const { columns, rows } = terminalSize(this.stdout)
    if (columns > 0 && rows > 0) this.requestResize(columns, rows)
  }).bind(this)
  private _capabilities: TerminalCapabilities | null = null
  private _latestPointer: { x: number; y: number } = { x: 0, y: 0 }
  private _hasPointer: boolean = false
  private _lastPointerModifiers: RawMouseEvent["modifiers"] = {
    shift: false,
    alt: false,
    ctrl: false,
  }
  private _currentMousePointerStyle: MousePointerStyle | undefined = undefined

  private _currentFocusedRenderable: Renderable | null = null
  private focusChange?: object
  private _openConsoleOnError: boolean = true
  private _paletteDetector: TerminalPaletteDetector | null = null
  private _paletteCache = new Map<number, TerminalColors>()
  private _paletteDetectionPromise: Promise<TerminalColors> | null = null
  private _cancelPaletteDetection: ((reason: Error) => void) | null = null
  private _paletteDetectionSize = 0
  private _paletteDetectionGeneration = 0
  private _paletteEpoch = 0
  private _nativePaletteSignature: string | null = null
  private _emittedPaletteSignature: string | null = null
  private _palettePublishGeneration = 0
  // The newest palette batch's result and the publish generation it began in.
  private paletteReplies: PaletteReplies | null = null
  private _onDestroy?: () => void
  private themeModeState: RendererThemeMode
  private _terminalFocusState: boolean | null = null

  private sequenceHandlers: ((sequence: string) => boolean)[] = []
  private prependedInputHandlers: ((sequence: string) => boolean)[] = []
  private shouldRestoreModesOnNextFocus: boolean = false
  private themeModeHandler!: (sequence: string) => boolean

  private idleResolvers: (() => void)[] = []

  private _debugInputs: Array<{ timestamp: string; sequence: string }> = []
  private _debugModeEnabled: boolean = env.OTUI_DEBUG
  private readonly stdinLogPath: string = env.OTUI_STDIN_LOG

  private handleError: (error: unknown) => void = ((error: unknown) => {
    console.error(error)

    if (this._openConsoleOnError && !this._isDestroyed && !this.nativeSession?.error && !this.nativeSession?.disposed) {
      this.console.show()
    }
  }).bind(this)

  private dumpOutputCache(optionalMessage: string = ""): void {
    const cachedLogs = this._console.getCachedLogs()
    const capturedConsoleOutput = capture.claimOutput()
    const capturedExternalOutputCommits = this.externalOutputQueue.claim()

    let capturedExternalOutput = ""
    for (const commit of capturedExternalOutputCommits) {
      capturedExternalOutput += `[snapshot ${commit.snapshot.width}x${commit.snapshot.height}]\n`
      commit.snapshot.destroy()
    }

    if (capturedConsoleOutput.length > 0 || capturedExternalOutput.length > 0 || cachedLogs.length > 0) {
      this.realStdoutWrite.call(this.stdout, optionalMessage)
    }

    if (cachedLogs.length > 0) {
      this.realStdoutWrite.call(this.stdout, "Console cache:\n")
      this.realStdoutWrite.call(this.stdout, cachedLogs)
    }

    if (capturedConsoleOutput.length > 0) {
      this.realStdoutWrite.call(this.stdout, "\nCaptured console output:\n")
      this.realStdoutWrite.call(this.stdout, capturedConsoleOutput + "\n")
    }

    if (capturedExternalOutput.length > 0) {
      this.realStdoutWrite.call(this.stdout, "\nCaptured external output:\n")
      this.realStdoutWrite.call(this.stdout, capturedExternalOutput + "\n")
    }

    this.realStdoutWrite.call(this.stdout, ANSI.reset)
  }

  private exitHandler: () => void = (() => {
    this.destroy()
    void this.closed
      .then(() => {
        if (env.OTUI_DUMP_CAPTURES) this.dumpOutputCache("=== CAPTURED OUTPUT ===\n")
      })
      .catch((error) => console.error("Native scene shutdown failed:", error))
  }).bind(this)

  // An outside SIGTSTP (`kill -TSTP`, a job-control shell; raw mode makes Ctrl-Z a key) suspends the renderer, stops
  // the process group as Rust's host does, and resumes after the stop. The listener lives with the exit listeners, so
  // the stop of an app that suspended the renderer itself stays the default one, and an app with its own SIGTSTP
  // listener handles the signal alone.
  private readonly stopHandler = (): void => {
    if (this._isDestroyed || process.listenerCount("SIGTSTP") > 1) return
    if (this.nativeTerminalTransition) {
      void this.nativeTerminalTransition.catch(() => {}).then(this.stopHandler)
      return
    }
    if (!this._terminalIsSetup || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) return
    // Settled, the suspension removed this listener, so the stop takes its default action inside kill(), which returns
    // once the process continues, or at once in an orphaned process group, which drops the stop. Then resume, as Rust's
    // host does.
    void this.suspend()
      .then(() => {
        process.kill(0, "SIGTSTP")
        const resumed = this.resume()
        // A raw-mode failure rejects before the Session resumes, so no transition reports it.
        if (!this.nativeTerminalTransition) void resumed.catch(this.handleError)
      })
      .catch(() => {})
  }

  private nativeProcessExitHandler = (): void => {
    // A disposed Session cannot restore, but raw mode must still go off.
    const disposed = this.nativeSession.disposed
    const restored = !disposed && this.nativeSession.restoreOnExit()
    try {
      this.leaveRawMode()
      this.destroy()
      if (this.flushTerminalInputOnClose) this.lib.terminalFlushInput()
    } finally {
      this.nativeSession.dispose()
      if (!disposed && !restored && this._terminalIsSetup) {
        console.error("Native scene output cancelled at process exit; terminal restoration did not complete")
      }
    }
  }

  private warningHandler: (warning: any) => void = ((warning: any) => {
    console.warn(JSON.stringify(warning.message, null, 2))
  }).bind(this)

  // Stream identity flag. Used only for SIGWINCH gating (terminal-driven
  // resize only fires for process.stdout). Other per-stream behavior uses
  // identity checks inline (e.g. rendererTracker compares `stdin` directly)
  // or duck-typed capability checks (e.g. `stdin.setRawMode?.()`).
  private readonly _usesProcessStdout: boolean
  // OSC 7577: the terminal's token, or empty, and the report kept for each time the terminal becomes active. A
  // closure keeps the token out of inspect output and logs.
  private programResumeToken: () => string
  private programResume: ProgramResume | null = null

  private outputIdleRenderScheduled = false
  private ordinaryFrameWaitingForOutput = false
  private ordinaryFrameWaitControlState: RendererControlState | null = null

  public get controlState(): RendererControlState {
    return this._controlState
  }

  /**
   * Construct a renderer over the given streams.
   *
   * A NativeSession owns ordered output to `stdout`, or to an in-memory sink
   * when `bufferedOutput: "memory"` is set. Prefer `createCliRenderer` for the
   * async `setupTerminal` convenience.
   *
   * Construction side effects (observable before the constructor returns):
   *   - Acquires exclusive ownership of the given stdin/stdout streams
   *   - Attaches a NativeSession and allocates its scene
   *   - Registers in the process-wide `rendererTracker`
   *   - Adds `process.on(...)` listeners for SIGWINCH (process.stdout only),
   *     "warning", "uncaughtException", "unhandledRejection", plus the
   *     configured `exitSignals`
   *   - When `setupTerminal()` is called, it will put `stdin` in raw mode and
   *     call `stdin.resume()`
   *
   * Construction failures release the owner. `createCliRenderer` also destroys
   * the renderer if asynchronous terminal setup fails.
   */
  constructor(
    stdin: NodeJS.ReadStream,
    stdout: NodeJS.WriteStream,
    width: number,
    height: number,
    config: CliRendererConfig = {},
  ) {
    super()

    this.stdin = stdin
    this.stdout = stdout
    this._usesProcessStdout = stdout === process.stdout
    // The token belongs to the terminal this process runs in, so another stdout never reports.
    const programResumeToken = (this._usesProcessStdout && process.env.OSC7577_TOKEN) || ""
    this.programResumeToken = () => programResumeToken
    this.realStdoutWrite = stdout.write

    if ((config as { nativeSceneWorkBudget?: unknown }).nativeSceneWorkBudget !== undefined) {
      throw new Error("nativeSceneWorkBudget was removed: frames always paint synchronously")
    }
    this.kittyTransportMode = config.kittyImageTransport ?? "raw"
    this.synchronizedOutput = config.synchronizedOutput
    const transportCode = KITTY_IMAGE_TRANSPORTS.indexOf(this.kittyTransportMode)
    if (transportCode < 0) throw new TypeError("Invalid kittyImageTransport")
    const useMemoryBufferedOutput = config.bufferedOutput === "memory"
    if (config.nativeSession) {
      if (useMemoryBufferedOutput) throw new Error("nativeSession does not support memory buffered output")
      if (!config.nativeSession.usesOutput(stdout)) throw new Error("nativeSession must use the renderer stdout")
    }
    const { screenMode, footerHeight, externalOutputMode } = resolveModes(config)
    const initialGeometry = calculateRenderGeometry(screenMode, width, height, footerHeight)
    const remoteMode = config.remote ?? (!this._usesProcessStdout && !useMemoryBufferedOutput ? true : undefined)
    const forwardEnvKeys = config.forwardEnvKeys ?? (remoteMode === true ? [] : DEFAULT_FORWARDED_ENV_KEYS)

    if (rendererTracker.streamOwners.get(stdin)) {
      throw new Error("Cannot create CliRenderer: stdin is already used by another CliRenderer")
    }
    if (rendererTracker.streamOwners.get(stdout)) {
      throw new Error("Cannot create CliRenderer: stdout is already used by another CliRenderer")
    }

    let driver: NativeSession | undefined
    try {
      const sink = useMemoryBufferedOutput
        ? new Writable({
            write(_bytes, _encoding, complete) {
              complete()
            },
          })
        : stdout
      driver = config.nativeSession ?? new NativeSession(sink)
      driver.attachRenderer(
        {
          width: initialGeometry.renderWidth,
          height: initialGeometry.renderHeight,
          remote: remoteMode,
          environment: {
            ...Object.fromEntries(
              forwardEnvKeys.flatMap((key) => {
                const value = process.env[key]
                return value === undefined ? [] : [[key, value]]
              }),
            ),
            ...config.environment,
          },
        },
        () => {
          try {
            this.nativeScene?.cancelFrame()
          } finally {
            this.nativeScene?.destroy()
          }
        },
      )
      this.nativeSession = driver
      // The level is checked again on the tick: a write in between can refill the queue. Close emits its own.
      this.externalOutputQueue = new ExternalOutputQueue(Number(driver.maxWriteBytes / 24n), () =>
        process.nextTick(() => !this._isDestroyed && this.externalOutputQueue.takeDrain() && this.stdout.emit("drain")),
      )
      this.nativeDestroyWait = Promise.withResolvers<void>()
      this.nativeClosed = this.nativeSession.closed
        .finally(() => this.nativeDestroyWait!.promise)
        .finally(() => {
          if (this.nativeSession.error && !this.nativeSession.disposed) this.nativeSession.dispose()
          this.leaveRawMode(this.flushTerminalInputOnClose)
          this.removeCleanupListener(process, "exit", this.nativeProcessExitHandler)
          this.releaseStreamLease()
        })
      void this.nativeClosed.catch(() => {})
      this.nativeScene = new NativeScene(this.nativeSession, this)
      this.nativeSession.setKittyImageTransport(transportCode)
    } catch (error) {
      // A supplied Session transfers only after attachRenderer succeeds.
      if (!config.nativeSession || this.nativeSession) driver?.dispose()
      this.nativeDestroyWait?.resolve()
      throw error
    }
    this.lib = this.nativeSession.renderLib
    try {
      const kittyConfig = config.useKittyKeyboard ?? {}
      this.nativeKittyKeyboardFlags = buildKittyKeyboardFlags(kittyConfig)

      this._terminalWidth = width
      this._terminalHeight = height
      this._externalOutputMode = externalOutputMode

      this.width = initialGeometry.renderWidth
      this.height = initialGeometry.renderHeight
      this._splitHeight = initialGeometry.effectiveFooterHeight
      this.renderOffset = screenMode === "split-footer" ? 0 : initialGeometry.renderOffset

      this._footerHeight = footerHeight

      this.clearOnShutdown = config.clearOnShutdown ?? true

      this.exitOnCtrlC = config.exitOnCtrlC === undefined ? true : config.exitOnCtrlC
      this.exitSignals = config.exitSignals || [
        "SIGINT", // Ctrl+C
        "SIGTERM", // Termination signal
        "SIGQUIT", // Ctrl+\
        "SIGABRT", // Abort signal
        "SIGHUP", // Hangup (terminal closed)
        "SIGPIPE", // Broken output pipe
        "SIGBREAK", // Ctrl+Break on Windows
        "SIGBUS", // Bus error
      ]

      this.resizeDebounceDelay = config.debounceDelay || 100
      this.targetFps = config.targetFps || 30
      this.maxFps = config.maxFps || 60
      this.clock = config.clock ?? new SystemClock()
      this.themeModeState = new RendererThemeMode(
        {
          queryThemeColors: () => {
            try {
              this.nativeSession.control({ kind: "query-theme-colors", sentinel: this.replySentinel })
            } catch (error) {
              // A ?997 notification can arrive while the terminal is inactive, such as before setup completes.
              // Setup asks OSC 10/11 itself. Throwing would reset the stdin parser and drop the input that follows.
              if (error instanceof NativeError && error.status === NativeStatus.InvalidPhase) return false
              throw error
            }
            if (!this.replySentinel) return false
            this.admitReplyBatch("theme", () => {
              this.themeModeState.cancelRefresh()
              this.themeModeState.resolveWaiters()
            })
            return true
          },
        },
        this.clock,
      )
      this.themeModeHandler = (sequence: string) => {
        const result = this.themeModeState.handleSequence(sequence)
        if (result.changedMode) {
          this.clearPaletteCache()
          if (this.shouldSyncNativePaletteState() || this.listenerCount(CliRenderEvents.PALETTE) > 0) {
            this.refreshPalette()
          }
          this.emit(CliRenderEvents.THEME_MODE, result.changedMode)
        }
        return result.handled
      }
      this.memorySnapshotInterval = config.memorySnapshotInterval ?? 0
      this.gatherStats = config.gatherStats || false
      this.maxStatSamples = config.maxStatSamples || 300
      this.enableMouseMovement = config.enableMouseMovement ?? true
      this._useMouse = config.useMouse ?? true
      this.autoFocus = config.autoFocus ?? true
      this.nextRenderBuffer = OptimizedBuffer.fromSession(
        this.lib,
        this.nativeSession.context,
        this.nativeSession.session,
        "next",
        () => this.nativeScene.frame,
      )
      this.currentRenderBuffer = OptimizedBuffer.fromSession(
        this.lib,
        this.nativeSession.context,
        this.nativeSession.session,
        "current",
        () => this.nativeScene.frame,
      )
      this._capabilities = this.nativeSession.getCapabilities()
      if (config.backgroundColor !== undefined) this.backgroundColor = RGBA.clone(parseColor(config.backgroundColor))
      if (config.selectionBg !== undefined) this._selectionBg = RGBA.clone(parseColor(config.selectionBg))
      if (config.selectionFg !== undefined) this._selectionFg = RGBA.clone(parseColor(config.selectionFg))
      this.lib.contextSetSelectionColors(this.nativeSession.context, this._selectionBg, this._selectionFg)
      this.postProcessFns = config.postProcessFns || []
      this.prependedInputHandlers = config.prependInputHandlers || []

      this.root = new RootRenderable(this)

      if (this.memorySnapshotInterval > 0) {
        this.startMemorySnapshotTimer()
      }

      // Handle terminal resize via SIGWINCH, but only when attached to the
      // process's real stdout — a custom Writable wouldn't drive SIGWINCH
      // anyway, and external consumers can call `renderer.resize(w, h)` to
      // announce dimension changes themselves.
      if (this._usesProcessStdout) {
        process.on("SIGWINCH", this.sigwinchHandler)
      }

      process.on("warning", this.warningHandler)

      process.on("uncaughtException", this.handleError)
      process.on("unhandledRejection", this.handleError)
      this._keyHandler = new InternalKeyHandler()
      this._keyHandler.on("keypress", (event) => {
        // Use the shared matcher here too. Kitty can report a non-Latin
        // character plus a base-layout `c`, and Ctrl+C should still exit.
        if (this.exitOnCtrlC && matchesKeyBinding(event, { name: "c", ctrl: true })) {
          process.nextTick(this.exitHandler)
          return
        }
      })

      this.addExitListeners()

      this.stdinParser = new NativeStdinParser({
        armTimeouts: true,
        // The Session sets the Kitty expectation from the terminal's state on each feed.
        onTimeoutFlush: () => this.drainStdinParser(),
        clock: this.clock,
        session: { lib: this.lib, context: this.nativeSession.context, session: this.nativeSession.session },
      })

      this._console = new TerminalConsole(this, {
        ...(config.consoleOptions ?? {}),
        clock: this.clock,
      })
      this.consoleMode = config.consoleMode ?? "console-overlay"
      this.applyScreenMode(screenMode, false, false)
      rendererTracker.streamOwners.set(stdin, this)
      rendererTracker.streamOwners.set(stdout, this)
      this._streamLeaseAcquired = true
      rendererTracker.renderers.add(this)
      this.stdout.write = externalOutputMode === "capture-stdout" ? this.interceptStdoutWrite : this.realStdoutWrite
      this._openConsoleOnError = config.openConsoleOnError ?? process.env.NODE_ENV !== "production"
      this._onDestroy = config.onDestroy

      process.on("exit", this.nativeProcessExitHandler)
      this.setupInput()
      void this.nativeSession.closed.catch((error) => {
        if (this._isDestroyed) return
        try {
          // A pending setup rejects with this failure; its caller reports it.
          const setupPending = !this._terminalIsSetup && this.nativeTerminalTransition !== null
          if (!setupPending) this.handleError(error)
        } catch {
          // The original Session failure remains available through closed.
        } finally {
          this.destroy()
        }
      })
    } catch (error) {
      try {
        this.destroy()
      } catch (destroyError) {
        console.error("Error destroying partially constructed renderer:", destroyError)
      } finally {
        this.nativeSession.dispose()
        this.nativeDestroyWait?.resolve()
        this.releaseStreamLease()
      }
      throw error
    }
  }

  private addExitListeners(): void {
    if (this._exitListenersAdded) return

    this.exitSignals.forEach((signal) => {
      process.addListener(signal, this.exitHandler)
    })
    if (this._usesProcessStdout && process.platform !== "win32") process.addListener("SIGTSTP", this.stopHandler)

    this._exitListenersAdded = true
  }

  private startTerminalKeepAlive(): void {
    if (this.stdin !== process.stdin || this.terminalKeepAliveTimer !== null) return
    this.terminalKeepAliveTimer = setInterval(() => {}, 60_000)
  }

  private stopTerminalKeepAlive(): void {
    if (this.terminalKeepAliveTimer === null) return
    clearInterval(this.terminalKeepAliveTimer)
    this.terminalKeepAliveTimer = null
  }

  private removeExitListeners(): void {
    if (!this._exitListenersAdded) return

    this.exitSignals.forEach((signal) => {
      this.removeCleanupListener(process, signal, this.exitHandler)
    })
    this.removeCleanupListener(process, "SIGTSTP", this.stopHandler)

    this._exitListenersAdded = false
  }

  private removeCleanupListener(target: EventEmitter, event: string, listener: (...args: any[]) => void): void {
    try {
      target.removeListener(event, listener)
    } catch (error) {
      if (!this._isDestroyed) throw error
      // EventEmitter removes the listener before notifying removal observers.
      // Their exceptions must not interrupt the remaining native teardown.
      console.error("Error removing native scene lifecycle listener:", error)
    }
  }

  public get isDestroyed(): boolean {
    return this._isDestroyed
  }

  public registerLifecyclePass(renderable: Renderable) {
    this.getLifecyclePasses().add(renderable)
  }

  public unregisterLifecyclePass(renderable: Renderable) {
    this.getLifecyclePasses().delete(renderable)
  }

  public getLifecyclePasses(): Set<Renderable> {
    return this.nativeScene.lifecyclePasses
  }

  public get currentFocusedRenderable(): Renderable | null {
    return this._currentFocusedRenderable
  }

  public get currentFocusedEditor(): EditBufferRenderable | null {
    if (!this._currentFocusedRenderable) return null
    if (!isEditBufferRenderable(this._currentFocusedRenderable)) return null
    return this._currentFocusedRenderable
  }

  private normalizeClockTime(now: number, fallback: number): number {
    if (Number.isFinite(now)) {
      return now
    }

    return Number.isFinite(fallback) ? fallback : 0
  }

  private getElapsedMs(now: number, then: number): number {
    if (!Number.isFinite(now) || !Number.isFinite(then)) {
      return 0
    }

    return Math.max(now - then, 0)
  }

  public focusRenderable(renderable: Renderable) {
    if (renderable.ctx !== this) {
      throw new Error("Cannot focus renderables from another render context")
    }
    this.changeFocus(renderable)
  }

  public blurRenderable(renderable: Renderable): void {
    if (this._currentFocusedRenderable !== renderable) {
      return
    }

    this.changeFocus(null)
  }

  private changeFocus(renderable: Renderable | null): void {
    if (this._currentFocusedRenderable === renderable) return
    const change = (this.focusChange = {})
    const previous = this._currentFocusedRenderable
    const previousEditor = this.currentFocusedEditor
    this._currentFocusedRenderable = renderable
    let failure: { error: unknown } | undefined
    const run = (operation: () => void) => {
      try {
        operation()
      } catch (error) {
        failure ??= { error }
      }
    }
    if (renderable) run(() => previous?.blur())
    // Editor observers must release the previous editor even when focus changed again.
    const currentEditor = this.currentFocusedEditor
    if (previousEditor !== currentEditor)
      run(() => this.emit(CliRenderEvents.FOCUSED_EDITOR, currentEditor, previousEditor))
    if (this.focusChange === change && this._currentFocusedRenderable === renderable && !renderable?.isDestroyed) {
      run(() => this.emit(CliRenderEvents.FOCUSED_RENDERABLE, renderable, previous))
    }
    if (failure) throw failure.error
  }

  public get widthMethod(): WidthMethod {
    return this.capabilities?.unicode ?? this.nextRenderBuffer.widthMethod
  }

  public get frameId(): number {
    return this._frameId
  }

  private scheduleRenderAfterOutputIdle(): void {
    if (this.outputIdleRenderScheduled || this._isDestroyed) return

    this.outputIdleRenderScheduled = true
    this.nativeSession
      .idle()
      .then(() => {
        this.outputIdleRenderScheduled = false
        const ordinaryFrameWasWaiting = this.ordinaryFrameWaitingForOutput
        const ordinaryFrameWaitControlState = this.ordinaryFrameWaitControlState
        this.ordinaryFrameWaitingForOutput = false
        // An explicit frame may already own newer demand while this older wait completes.
        if (!this.rendering) this.ordinaryFrameWaitControlState = null
        if (
          this._isDestroyed ||
          (ordinaryFrameWasWaiting &&
            this._controlState !== ordinaryFrameWaitControlState &&
            (this._controlState === RendererControlState.EXPLICIT_PAUSED ||
              this._controlState === RendererControlState.EXPLICIT_STOPPED ||
              this._controlState === RendererControlState.EXPLICIT_SUSPENDED))
        ) {
          this.resolveIdleIfNeeded()
          return
        }

        this.scheduleRenderTimer()
        this.resolveIdleIfNeeded()
      })
      .catch((error) => {
        this.outputIdleRenderScheduled = false
        this.ordinaryFrameWaitingForOutput = false
        this.ordinaryFrameWaitControlState = null
        if (!this._isDestroyed) this.handleError(error)
        this.resolveIdleIfNeeded()
      })
  }

  private scheduleRenderTimer(): void {
    if (
      this.renderTimeout ||
      this.cancelReadyFrame ||
      this._isDestroyed ||
      this._controlState === RendererControlState.EXPLICIT_SUSPENDED
    )
      return

    this.scheduleFrame(this.nextFrameDelay())
  }

  private nextFrameDelay(): number {
    const now = this.normalizeClockTime(this.clock.now(), this.lastTime)
    return Math.max(this.minTargetFrameTime - this.getElapsedMs(now, this.lastTime), 0)
  }

  // The only place that arms the frame timer, so a live handle is never overwritten or dropped.
  private scheduleFrame(delayMs: number): void {
    this.clearFrameTimer()
    this.renderTimeout = this.clock.setTimeout(() => {
      this.renderTimeout = null
      this.queueFrame()
    }, delayMs)
  }

  private clearFrameTimer(): void {
    if (this.renderTimeout === null) return
    this.clock.clearTimeout(this.renderTimeout)
    this.renderTimeout = null
  }

  public requestRender() {
    if (this._isDestroyed || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      return
    }

    // A skipped frame owns its retry through Session.idle(). Coalesce invalidations
    // so split-footer output and UI updates do not compete while output is busy.
    if (this.outputIdleRenderScheduled) {
      this.ordinaryFrameWaitControlState = this._controlState
      return
    }

    // A frame waiting for output always owns the output-idle wait handled above.
    if (this._isRunning) {
      if (!this.rendering) this.scheduleRenderTimer()
      return
    }

    // NOTE: Using a frame callback that causes a re-render while already rendering
    // leads to a continuous loop of renders.
    if (this.rendering) {
      this.immediateRerenderRequested = true
      this.ordinaryFrameWaitControlState = this._controlState
      return
    }

    if (!this.cancelReadyFrame && !this.renderTimeout) {
      const delay = this.nextFrameDelay()
      if (delay === 0) this.queueFrame()
      else this.scheduleFrame(delay)
    }
  }

  public get consoleMode(): ConsoleMode {
    return this._useConsole ? "console-overlay" : "disabled"
  }

  public set consoleMode(mode: ConsoleMode) {
    this._useConsole = mode === "console-overlay"
    if (this._useConsole) {
      this._console.activate()
    } else {
      this._console.deactivate()
    }
  }

  public get isRunning(): boolean {
    return this._isRunning
  }

  // Work that runs a frame or applies deferred terminal state without another request.
  private hasScheduledWork(): boolean {
    return Boolean(
      this.renderTimeout ||
      this.cancelReadyFrame ||
      this.outputIdleRenderScheduled ||
      this.immediateRerenderRequested ||
      this.nativeTerminalTransition ||
      this.nativeResizeWait ||
      (this.pendingNativeResize && this._controlState !== RendererControlState.EXPLICIT_SUSPENDED),
    )
  }

  private isIdleNow(): boolean {
    return this._isDestroyed || (!this._isRunning && !this.rendering && !this.hasScheduledWork())
  }

  private resolveIdleIfNeeded(): void {
    if (!this.isIdleNow()) return
    const resolvers = this.idleResolvers.splice(0)
    for (const resolve of resolvers) {
      resolve()
    }
  }

  public idle(): Promise<void> {
    if (this._isDestroyed) return this.closed
    const idle = this.isIdleNow()
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          this.idleResolvers.push(resolve)
        })
    return idle.then(() => this.nativeSession.idle())
  }

  public getSchedulerState(): RendererSchedulerState {
    return {
      isRunning: this._isRunning,
      isRendering: this.rendering,
      hasScheduledRender: this.hasScheduledWork(),
    }
  }

  public get resolution(): PixelResolution | null {
    return this._resolution
  }

  public get console(): TerminalConsole {
    return this._console
  }

  public get keyInput(): KeyHandler {
    return this._keyHandler
  }

  public get _internalKeyInput(): InternalKeyHandler {
    return this._keyHandler
  }

  public get terminalWidth(): number {
    return this._terminalWidth
  }

  public get terminalHeight(): number {
    return this._terminalHeight
  }

  public get targetFps(): number {
    return this._targetFps
  }

  public set targetFps(targetFps: number) {
    this._targetFps = targetFps
    this.targetFrameTime = 1000 / this._targetFps
  }

  public get maxFps(): number {
    return this._maxFps
  }

  public set maxFps(maxFps: number) {
    this._maxFps = maxFps
    this.minTargetFrameTime = 1000 / this._maxFps
  }

  public get useMouse(): boolean {
    return this._useMouse
  }

  public set useMouse(useMouse: boolean) {
    if (this.nativeTerminalTransition || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      throw new Error("Cannot change native scene mouse modes during a terminal transition or suspension")
    }
    if (this._useMouse === useMouse) return // No change needed

    if (useMouse) {
      this.enableMouse()
      this.requestRender()
    } else {
      this.disableMouse()
      this.requestRender()
    }
  }

  public get screenMode(): ScreenMode {
    return this.pendingNativeMode?.screenMode ?? this._screenMode
  }

  public set screenMode(mode: ScreenMode) {
    if (this.pendingExternalOutputMode === "passthrough" && mode !== "split-footer") {
      this.applyScreenMode(mode)
      return
    }
    if (this.externalOutputMode === "capture-stdout" && mode !== "split-footer") {
      throw new Error('externalOutputMode "capture-stdout" requires screenMode "split-footer"')
    }

    this.applyScreenMode(mode)
  }

  public get footerHeight(): number {
    return this.pendingNativeMode?.footerHeight ?? this._footerHeight
  }

  public set footerHeight(footerHeight: number) {
    const normalizedFooterHeight = normalizeFooterHeight(footerHeight)
    if (normalizedFooterHeight === this.footerHeight) {
      return
    }

    if (this.screenMode === "split-footer") {
      this.applyScreenMode("split-footer", true, true, normalizedFooterHeight)
    } else {
      this._footerHeight = normalizedFooterHeight
    }
  }

  public get externalOutputMode(): ExternalOutputMode {
    return this.pendingExternalOutputMode ?? this._externalOutputMode
  }

  public set externalOutputMode(mode: ExternalOutputMode) {
    if (mode === "capture-stdout" && this.screenMode !== "split-footer") {
      throw new Error('externalOutputMode "capture-stdout" requires screenMode "split-footer"')
    }

    if (this._isDestroyed) {
      // A destroyed renderer cannot paint captured rows, so it never captures stdout again.
      this.pendingExternalOutputMode = null
      if (mode === "passthrough") this.applyExternalOutputMode(mode)
      return
    }
    // A held stdout row is queued output: it was written before the mode changed.
    if (mode === "passthrough" && this.stdoutRow) this.captureStdout("", false)
    const pendingClear = this.syncPendingSplitClear()
    if (
      mode === "passthrough" &&
      !this.rendering &&
      !this.pendingNativeMode &&
      this.externalOutputQueue.size === 0 &&
      !pendingClear
    ) {
      this.flushStdoutDecoder()
    }
    if (
      this.rendering ||
      this.pendingNativeMode ||
      this.externalOutputQueue.size > 0 ||
      (mode === "passthrough" && pendingClear)
    ) {
      this.pendingExternalOutputMode = mode
      this.requestRender()
      return
    }

    const previousMode = this._externalOutputMode
    if (previousMode === mode) {
      if (this.pendingExternalOutputMode !== null && this.pendingExternalOutputMode !== mode) {
        this.pendingExternalOutputMode = null
      }
      return
    }

    this.pendingExternalOutputMode = null
    this.applyExternalOutputMode(mode)
    this.afterExternalOutputModeChanged(previousMode, mode)
  }

  private applyExternalOutputMode(mode: ExternalOutputMode): void {
    this._externalOutputMode = mode
    this.stdout.write = mode === "capture-stdout" ? this.interceptStdoutWrite : this.realStdoutWrite
  }

  private afterExternalOutputModeChanged(previousMode: ExternalOutputMode, mode: ExternalOutputMode): void {
    if (this._screenMode === "split-footer" && this._splitHeight > 0 && mode === "capture-stdout") {
      const previousSurfaceTopLine = this.renderOffset + 1
      const previousSurfaceHeight = this._splitHeight

      this.clearPendingSplitFooterTransition()

      if (this.parkedSplitScrollback) {
        this.parkedSplitScrollback = false
        this.forceFullRepaintRequested = true
      } else {
        this.resetSplitScrollback(this.getSplitCursorSeedRows())
      }

      if (previousMode === "passthrough" && this._terminalIsSetup) {
        const nextSurfaceTopLine = this.renderOffset + 1
        if (previousSurfaceTopLine !== nextSurfaceTopLine) {
          this.setPendingSplitFooterTransition({
            mode: "clear-stale-rows",
            sourceTopLine: previousSurfaceTopLine,
            sourceHeight: previousSurfaceHeight,
            targetTopLine: nextSurfaceTopLine,
            targetHeight: this._splitHeight,
            scrollLines: 0,
          })
          this.forceFullRepaintRequested = true
        }
      }

      this.requestRender()
      return
    }

    if (
      this._screenMode === "split-footer" &&
      this._splitHeight > 0 &&
      previousMode === "capture-stdout" &&
      mode === "passthrough"
    ) {
      this.clearPendingSplitFooterTransition()
      return
    }

    this.syncSplitFooterState()
  }

  private applyPendingExternalOutputModeIfReady(): void {
    if (this.rendering) return
    if (this.stdoutRow && this.pendingExternalOutputMode !== null) this.captureStdout("", false)
    const pendingMode = this.pendingExternalOutputMode
    if (
      pendingMode === null ||
      ((this.externalOutputQueue.size > 0 || this.syncPendingSplitClear()) &&
        !(pendingMode === "capture-stdout" && this._screenMode === "split-footer"))
    ) {
      return
    }
    if (pendingMode === "passthrough") {
      this.flushStdoutDecoder()
      if (this.externalOutputQueue.size > 0) return
    }

    const previousMode = this._externalOutputMode
    this.pendingExternalOutputMode = null

    if (previousMode === pendingMode) {
      return
    }

    this.applyExternalOutputMode(pendingMode)
    this.afterExternalOutputModeChanged(previousMode, pendingMode)
  }

  public get liveRequestCount(): number {
    return this.liveRequestCounter
  }

  public get currentControlState(): string {
    return this._controlState
  }

  public get capabilities(): TerminalCapabilities | null {
    return this._capabilities
  }

  public get kittyImageTransport(): KittyImageTransport {
    return this.kittyTransportMode
  }

  public set kittyImageTransport(mode: KittyImageTransport) {
    const code = KITTY_IMAGE_TRANSPORTS.indexOf(mode)
    if (code < 0) throw new TypeError("Invalid kittyImageTransport")
    if (this._isDestroyed || mode === this.kittyTransportMode) return
    this.kittyTransportMode = mode
    this.startKittyTransportPolling()
    this.nativeSession.setKittyImageTransport(code)
    this.requestRender()
  }

  private startKittyTransportPolling(): void {
    if (!this._terminalIsSetup || this.kittyTransportMode !== "file" || this.kittyTransportTimer !== null) return
    // Old file transfers still need ACKs and expiry after selecting an inline mode.
    this.kittyTransportTimer = this.clock.setInterval(() => {
      if (!this._isDestroyed && this.nativeSession.pollKittyImageTransport()) this.requestRender()
    }, 1000)
  }

  public get kittyImageTransportStatus(): KittyImageTransportStatus {
    const status = this.nativeSession.getKittyImageTransport()
    return {
      requested: KITTY_IMAGE_TRANSPORTS[status.requested]!,
      effective: (["raw", "zlib", "png", "file"] as const)[status.effective]!,
      fileState: (["disabled", "probing", "ready", "unsupported", "timeout", "io-error", "cancelled"] as const)[
        status.fileState
      ]!,
      fallback: (["none", "not-ready", "unavailable", "budget", "busy", "preparation", "compression"] as const)[
        status.fallback
      ]!,
      pendingFiles: status.pendingFiles,
      pendingBytes: status.pendingBytes,
    }
  }

  public cancelKittyImageTransport(): void {
    if (this._isDestroyed) return
    this.nativeSession.cancelKittyImageTransport(false)
    this.requestRender()
  }

  public triggerNotification(message: string, title?: string): boolean {
    if (this._isDestroyed) return false
    return this.nativeSession.triggerNotification(message, title)
  }

  /**
   * Report program status with OSC 7501. Terminals that do not implement the
   * protocol ignore it, so this does not wait for `capabilities.program_status`.
   * Returns false when the report is not queued: the session failed or is closing (from the
   * microtask after `destroy()`), the terminal is not active, or output is full. Invalid reports throw.
   */
  public setProgramStatus(status: ProgramStatus): boolean {
    if (!this.nativeSession.open) return false
    return this.nativeSession.setProgramStatus(status)
  }

  /**
   * Take the `OSC7577_TOKEN` the terminal set in the environment, which setProgramResume needs, in place of the one the
   * renderer read when it was created. An app that removes the variable before it creates the renderer, so that no
   * program it starts gets the token, passes it here. A renderer that does not write to `process.stdout` ignores it:
   * the token belongs to the terminal this process runs in. An empty token is none. Pass the token before reporting:
   * a report made without one is not kept.
   */
  public setProgramResumeToken(token: string): void {
    if (this._usesProcessStdout && token !== "") this.programResumeToken = () => token
  }

  /**
   * Report with OSC 7577 the command that brings the program back after the terminal restarts. The renderer keeps the
   * report and sends it again, with a new time, when the terminal becomes active: at setup and after resume.
   * Returns false when the report is not queued: there is no token or stdout is not `process.stdout`, the
   * renderer is destroyed, the terminal is not active, or output is full. A report the protocol forbids clears the
   * record and the kept report, then throws.
   */
  public setProgramResume(resume: ProgramResume): boolean {
    if (!this.canReportResume) return false
    try {
      const queued = this.nativeSession.setProgramResume(this.programResumeToken(), resume)
      this.programResume = { argv: [...resume.argv], cwd: resume.cwd }
      return queued
    } catch (error) {
      this.clearProgramResume()
      throw error
    }
  }

  /**
   * Clear the terminal's OSC 7577 record and forget the kept report. OpenTUI never clears on its own, and this returns
   * false after `destroy()`, whose listeners also run on SIGHUP and SIGTERM: clear before `destroy()` when the user
   * ends the program. Returns false as setProgramResume does.
   */
  public clearProgramResume(): boolean {
    this.programResume = null
    return this.canReportResume && this.nativeSession.setProgramResume(this.programResumeToken(), null)
  }

  private get canReportResume(): boolean {
    return this.programResumeToken() !== "" && !this._isDestroyed && this.nativeSession.open
  }

  public get themeMode(): ThemeMode | null {
    return this.themeModeState.themeMode
  }

  public waitForThemeMode(timeoutMs: number = 1000): Promise<ThemeMode | null> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new Error("timeoutMs must be a non-negative finite number")
    }

    // In sentinel mode an OSC 11 reply comes before its batch's DA1 reply: with no such batch out, the answer is known.
    const answered =
      this.replySentinel &&
      this._terminalIsSetup &&
      !this.replyBatches.some((batch) => batch.kind === "startup" || batch.kind === "theme")
    return this.themeModeState.waitForThemeMode(answered ? 0 : timeoutMs, this._isDestroyed)
  }

  public getDebugInputs(): Array<{ timestamp: string; sequence: string }> {
    return [...this._debugInputs]
  }

  public get useKittyKeyboard(): boolean {
    return this.nativeKittyKeyboardFlags !== 0
  }

  public set useKittyKeyboard(use: boolean) {
    const flags = use ? KITTY_FLAG_DISAMBIGUATE | KITTY_FLAG_ALTERNATE_KEYS : 0
    this.enableKittyKeyboard(flags)
  }

  public createScrollbackSurface(options: ScrollbackSurfaceOptions = {}): ScrollbackSurface {
    if (this._isDestroyed) throw new Error("Renderer is destroyed")
    if (this.screenMode !== "split-footer" || this.externalOutputMode !== "capture-stdout") {
      throw new Error(
        'createScrollbackSurface requires screenMode "split-footer" and externalOutputMode "capture-stdout"',
      )
    }

    const renderer = this
    const surfaceId = scrollbackSurfaceCounter++
    const startOnNewLine = options.startOnNewLine ?? true
    const tailColumn = renderer.getPendingSplitTailColumn()
    const firstLineOffset = !startOnNewLine && tailColumn > 0 && tailColumn < renderer.width ? tailColumn : 0

    const snapshotContext = new ScrollbackSnapshotRenderContext(
      renderer.width,
      1,
      renderer.widthMethod,
      renderer._terminalWidth,
      renderer._terminalHeight,
      renderer.resolution,
      renderer.capabilities,
      renderer.nativeSession,
      renderer.clock,
    )
    let firstLineOffsetOwner: Renderable | null = null
    const renderContext = Object.create(snapshotContext) as RenderContext
    Object.defineProperty(renderContext, "claimFirstLineOffset", {
      value: (renderable?: Renderable): number => {
        if (firstLineOffsetOwner?.isDestroyed) {
          firstLineOffsetOwner = null
        }

        if (firstLineOffsetOwner) {
          return 0
        }

        firstLineOffsetOwner = renderable ?? null
        return firstLineOffset
      },
      enumerable: true,
      configurable: true,
    })

    let internalRoot: RootRenderable | undefined
    let publicRoot: BoxRenderable
    let backingBuffer: OptimizedBuffer
    try {
      internalRoot = new RootRenderable(renderContext)
      snapshotContext.root = internalRoot
      publicRoot = new BoxRenderable(renderContext, {
        id: `scrollback-surface-root-${surfaceId}`,
        position: "absolute",
        left: 0,
        top: 0,
        width: renderer.width,
        height: "auto",
        border: false,
        backgroundColor: "transparent",
        shouldFill: false,
        flexDirection: "column",
      })
      internalRoot.add(publicRoot)
      backingBuffer = OptimizedBuffer.create(renderer.width, 1, renderer.widthMethod, {
        id: `scrollback-surface-buffer-${surfaceId}`,
        owner: renderer.nativeScene,
      })
    } catch (error) {
      runCleanups([() => internalRoot?.destroyRecursively(), () => snapshotContext.destroy()])
      throw error
    }

    // Renderer geometry that a render depends on; rows rendered at another geometry cannot be committed.
    const readGeometry = (): string =>
      [
        renderer.width,
        renderer.widthMethod,
        renderer._terminalWidth,
        renderer._terminalHeight,
        renderer.resolution?.width,
        renderer.resolution?.height,
      ].join()
    let renderedGeometry = readGeometry()
    let surfaceWidth = renderer.width
    let surfaceHeight = 1
    let surfaceDestroyed = false
    let hasRendered = false
    let nextCommitStartOnNewLine = startOnNewLine
    const pendingWaits = new Set<() => void>()

    // Late capability replies (for example hyperlink support) must reach content that is already mounted.
    const capabilitiesListener = (capabilities: TerminalCapabilities): void => {
      snapshotContext.capabilities = capabilities
      renderContext.emit(CliRenderEvents.CAPABILITIES, capabilities)
    }

    const assertNotDestroyed = (): void => {
      if (surfaceDestroyed) {
        throw new Error("ScrollbackSurface is destroyed")
      }
    }

    const assertRendered = (): void => {
      if (!hasRendered) {
        throw new Error("ScrollbackSurface.commitRows requires render() before commitRows()")
      }
    }

    const assertGeometryStillCurrent = (): void => {
      if (readGeometry() !== renderedGeometry) {
        throw new Error("ScrollbackSurface.commitRows requires render() after renderer geometry changes")
      }
    }

    const assertRowRange = (startRow: number, endRowExclusive: number): void => {
      if (!Number.isInteger(startRow) || !Number.isInteger(endRowExclusive)) {
        throw new Error("ScrollbackSurface.commitRows requires finite integer row bounds")
      }

      if (startRow < 0) {
        throw new Error("ScrollbackSurface.commitRows requires startRow >= 0")
      }

      if (endRowExclusive < startRow) {
        throw new Error("ScrollbackSurface.commitRows requires endRowExclusive >= startRow")
      }

      if (endRowExclusive > surfaceHeight) {
        throw new Error("ScrollbackSurface.commitRows row range exceeds rendered surface height")
      }
    }

    const collectPendingResources = (node: Renderable): Promise<void>[] => {
      const pending: Promise<void>[] = []
      for (const resource of snapshotContext.nativeScene.getRenderables()) {
        if (resource.isDestroyed) continue
        const promise =
          resource instanceof CodeRenderable && resource.isHighlighting
            ? resource.highlightingDone
            : resource instanceof ImageRenderable && resource.loading
              ? resource.loadPromise
              : null
        if (!promise) continue
        let ancestor: Renderable | null = resource
        while (ancestor && ancestor !== node) ancestor = ancestor.parent
        if (ancestor === node) pending.push(promise)
      }
      return pending
    }

    const waitForPendingHighlights = async (pending: Promise<void>[], timeoutMs: number): Promise<void> => {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (error?: unknown): void => {
          if (settled) return
          settled = true
          renderer.clock.clearTimeout(timeoutHandle)
          pendingWaits.delete(cancel)
          if (error) reject(error)
          else resolve()
        }
        const cancel = () => finish(new Error("ScrollbackSurface is destroyed"))
        const timeoutHandle = renderer.clock.setTimeout(
          () => finish(new Error("ScrollbackSurface.settle timed out waiting for CodeRenderable highlighting")),
          timeoutMs,
        )
        pendingWaits.add(cancel)
        Promise.all(pending).then(() => finish(), finish)
      })
    }

    const renderSurface = (): void => {
      assertNotDestroyed()
      hasRendered = false

      const geometry = readGeometry()
      const width = renderer.width
      const widthMethod = renderer.widthMethod

      snapshotContext.width = width
      snapshotContext.widthMethod = widthMethod
      snapshotContext.terminalWidth = renderer._terminalWidth
      snapshotContext.terminalHeight = renderer._terminalHeight
      snapshotContext.resolution = renderer.resolution
      snapshotContext.capabilities = renderer.capabilities
      publicRoot.width = width

      let targetHeight = Math.max(1, surfaceHeight)

      if (backingBuffer.widthMethod !== widthMethod) {
        const replacement = OptimizedBuffer.create(width, targetHeight, widthMethod, {
          id: `scrollback-surface-buffer-${surfaceId}`,
          owner: renderer.nativeScene,
        })
        backingBuffer.destroy()
        backingBuffer = replacement
      }

      // Render until the content height settles; after the pass limit, keep the last measured height.
      for (let pass = 0; ; pass += 1) {
        snapshotContext.height = targetHeight
        internalRoot!.resize(width, targetHeight)
        backingBuffer.resize(width, targetHeight)
        backingBuffer.clear(TRANSPARENT_RGBA)
        snapshotContext.frameId += 1
        snapshotContext.renderSnapshot(internalRoot!, backingBuffer)

        const measuredHeight = Math.max(1, publicRoot.height)
        if (pass === MAX_SCROLLBACK_SURFACE_HEIGHT_PASSES || measuredHeight === targetHeight) break
        targetHeight = measuredHeight
      }

      renderedGeometry = geometry
      surfaceWidth = width
      surfaceHeight = targetHeight
      hasRendered = true
    }

    const settleSurface = async (timeoutMs: number = 2000): Promise<void> => {
      assertNotDestroyed()
      if (!Number.isFinite(timeoutMs) || timeoutMs < 0)
        throw new Error("ScrollbackSurface.settle requires a finite non-negative timeout")

      const startedAt = renderer.clock.now()
      renderSurface()

      while (true) {
        assertNotDestroyed()

        const pending = collectPendingResources(publicRoot)
        if (pending.length === 0) {
          return
        }

        const remainingMs = timeoutMs - (renderer.clock.now() - startedAt)
        if (remainingMs <= 0) {
          throw new Error("ScrollbackSurface.settle timed out waiting for CodeRenderable highlighting")
        }

        await waitForPendingHighlights(pending, remainingMs)
        assertNotDestroyed()
        renderSurface()
      }
    }

    const commitRows = (
      startRow: number,
      endRowExclusive: number,
      commitOptions: ScrollbackSurfaceCommitOptions = {},
    ): void => {
      assertNotDestroyed()
      assertRendered()
      assertGeometryStillCurrent()
      assertRowRange(startRow, endRowExclusive)

      if (startRow === endRowExclusive) {
        return
      }

      const rowCount = endRowExclusive - startRow
      const commitBuffer = OptimizedBuffer.create(surfaceWidth, rowCount, backingBuffer.widthMethod, {
        id: `scrollback-surface-commit-${surfaceId}`,
        owner: renderer.nativeScene,
      })

      try {
        commitBuffer.drawFrameBuffer(0, 0, backingBuffer, 0, startRow, surfaceWidth, rowCount)

        renderer.enqueueRenderedScrollbackCommit({
          snapshot: commitBuffer,
          rowColumns: commitOptions.rowColumns,
          startOnNewLine: nextCommitStartOnNewLine,
          trailingNewline: commitOptions.trailingNewline ?? true,
        })

        nextCommitStartOnNewLine = false
      } catch (error) {
        if (!renderer.externalOutputQueue.owns(commitBuffer)) commitBuffer.destroy()
        throw error
      }
    }

    const destroySurface = (): void => {
      if (surfaceDestroyed) {
        return
      }

      surfaceDestroyed = true
      renderer.detachedSurfaces.delete(destroySurface)
      renderer.off(CliRenderEvents.CAPABILITIES, capabilitiesListener)
      for (const cancel of pendingWaits) cancel()

      runCleanups([
        () => internalRoot!.destroyRecursively(),
        () => backingBuffer.destroy(),
        () => renderContext.removeAllListeners(),
        () => snapshotContext.destroy(),
      ])
    }

    renderer.detachedSurfaces.add(destroySurface)
    renderer.on(CliRenderEvents.CAPABILITIES, capabilitiesListener)

    return {
      get renderContext(): RenderContext {
        return renderContext
      },
      get root(): Renderable {
        return publicRoot
      },
      get width(): number {
        return surfaceWidth
      },
      get height(): number {
        return surfaceHeight
      },
      get isDestroyed(): boolean {
        return surfaceDestroyed
      },
      render: renderSurface,
      settle: settleSurface,
      commitRows,
      destroy: destroySurface,
    }
  }

  // writeToScrollback is a "render to scrollback commit" API, not a direct stdout
  // write. The callback returns a renderable tree, we render that tree into an
  // off-screen OptimizedBuffer, then enqueue the result as one ExternalOutputCommit.
  //
  // Why this shape exists:
  // - It keeps app-authored scrollback output in the same FIFO queue as captured
  //   stdout, so ordering is deterministic even when both sources interleave.
  // - It lets the render loop batch multiple queued commits into one native frame,
  //   which is the key mechanism that avoids repeated sync/cursor toggles (flicker).
  // - It reuses the normal renderable pipeline (layout, styling, grapheme shaping),
  //   so scrollback payloads match what users see in the live UI.
  //
  // startOnNewLine and trailingNewline preserve newline intent when one logical
  // write spans multiple commits. startOnNewLine adds a newline before this commit
  // if the previous commit ended mid-row. trailingNewline adds a newline after this
  // commit's final row.
  //
  // Native split append uses these flags to avoid glued rows (missing newline), and
  // double-advance gaps (extra newline), while still appending payload and repainting
  // footer in the same frame.
  //
  // Side effects: throws if split-footer capture mode is not active, transfers
  // snapshot buffer ownership to the queue on success, triggers async render,
  // and invokes snapshot teardown when cleanup runs.
  public writeToScrollback(write: ScrollbackWriter): void {
    if (this._isDestroyed) throw new Error("Renderer is destroyed")
    if (this.screenMode !== "split-footer" || this.externalOutputMode !== "capture-stdout") {
      throw new Error('writeToScrollback requires screenMode "split-footer" and externalOutputMode "capture-stdout"')
    }

    const snapshotContext = new ScrollbackSnapshotRenderContext(
      this.width,
      this.height,
      this.widthMethod,
      this._terminalWidth,
      this._terminalHeight,
      this.resolution,
      this.capabilities,
      this.nativeSession,
      this.clock,
    )
    let snapshot: ScrollbackSnapshot | undefined
    let renderFailed = false
    let snapshotRoot: RootRenderable | null = null
    let snapshotBuffer: OptimizedBuffer | null = null

    try {
      snapshotRoot = new RootRenderable(snapshotContext)
      snapshotContext.root = snapshotRoot
      snapshot = write({
        width: this.width,
        widthMethod: this.widthMethod,
        tailColumn: this.getPendingSplitTailColumn(),
        renderContext: snapshotContext,
      })
      if (!snapshot || !snapshot.root) throw new Error("writeToScrollback must return a snapshot root renderable")
      const rootRenderable = snapshot.root
      const snapshotWidth = this.getSnapshotDimension("width", snapshot.width, rootRenderable.width, this.width)
      const snapshotHeight = this.getSnapshotDimension("height", snapshot.height, rootRenderable.height, Infinity)

      snapshotContext.width = snapshotWidth
      snapshotContext.height = snapshotHeight
      snapshotContext.widthMethod = this.widthMethod

      snapshotRoot.resize(snapshotWidth, snapshotHeight)
      snapshotBuffer = OptimizedBuffer.create(snapshotWidth, snapshotHeight, this.widthMethod, {
        id: "scrollback-snapshot-commit",
        owner: this.nativeScene,
      })

      // Render through normal renderables so split scrollback output uses the same
      // text shaping/styling pipeline as the rest of the renderer.
      snapshotRoot.add(rootRenderable)
      snapshotContext.renderSnapshot(snapshotRoot, snapshotBuffer)
      this.enqueueRenderedScrollbackCommit({
        snapshot: snapshotBuffer,
        rowColumns: snapshot.rowColumns,
        startOnNewLine: snapshot.startOnNewLine,
        trailingNewline: snapshot.trailingNewline,
      })
    } catch (error) {
      renderFailed = true
      if (snapshotBuffer && !this.externalOutputQueue.owns(snapshotBuffer)) snapshotBuffer.destroy()
      throw error
    } finally {
      try {
        runCleanups([
          () => snapshotRoot?.destroyRecursively(),
          () => snapshot?.teardown?.(),
          () => snapshotContext.destroy(),
        ])
      } catch (error) {
        // A render failure is already propagating; it explains more than a cleanup failure.
        if (!renderFailed) throw error
      }
    }
  }

  public resetSplitFooterForReplay(options: SplitFooterReplayResetOptions = {}): void {
    if (this._isDestroyed) return
    if (this._screenMode !== "split-footer" || this._externalOutputMode !== "capture-stdout") {
      throw new Error(
        'resetSplitFooterForReplay requires screenMode "split-footer" and externalOutputMode "capture-stdout"',
      )
    }
    if (!this._terminalIsSetup || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      throw new Error("resetSplitFooterForReplay requires an active terminal")
    }

    this.flushStdoutDecoder()
    if (this.rendering || this.externalOutputQueue.size > 0) {
      this.pendingNativeReplay = {
        options: {
          clearSavedLines: Boolean(this.pendingNativeReplay?.options.clearSavedLines || options.clearSavedLines),
        },
        remaining: this.externalOutputQueue.size,
      }
      this.requestRender()
      return
    }
    this.applySplitFooterReplayReset(options)
  }

  private syncPendingSplitClear(): boolean {
    if (!this.pendingSplitClear) return false
    const kind =
      this.nativeSession.open && !this.nativeSession.disposed
        ? this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, { kind: "clear-state" })
        : 0
    if (kind === 0) this.pendingSplitClear = false
    if (kind !== 2) this.splitWriterLimit = SPLIT_WRITERS_PER_FRAME
    return this.pendingSplitClear
  }

  private queueSplitClear(
    command: { mode: "replay"; clearSavedLines?: boolean } | { mode: "from-row"; row: number },
  ): void {
    this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, { kind: "clear", ...command })
    this.pendingSplitClear = true
  }

  private applySplitFooterReplayReset(options: SplitFooterReplayResetOptions): void {
    this.queueSplitClear({ mode: "replay", clearSavedLines: Boolean(options.clearSavedLines) })
    this.splitWriterLimit = nativeConstants.OT_SPLIT_SNAPSHOTS_MAX
    this.clearSplitStartupCursorSeed()
    this.clearPendingSplitFooterTransition()
    this.resetSplitScrollback()
    this.pendingNativeReplay = null
    this.forceFullRepaintRequested = true
    this.requestRender()
  }

  private getSnapshotDimension(
    axis: "width" | "height",
    value: number | undefined,
    fallback: number,
    max: number,
  ): number {
    const rawValue = value ?? fallback

    if (!Number.isFinite(rawValue)) {
      throw new Error(`writeToScrollback produced a non-finite ${axis}`)
    }

    return Math.min(Math.max(Math.trunc(rawValue), 1), Math.max(max, 1))
  }

  private advanceSplitTailColumn(tailColumn: number, columns: number, width: number): number {
    if (columns <= 0) {
      return tailColumn
    }

    let tail = tailColumn
    let remaining = columns

    while (remaining > 0) {
      if (tail >= width) {
        tail = 0
      }

      const step = Math.min(remaining, width - tail)
      tail += step
      remaining -= step

      if (remaining > 0 && tail >= width) {
        tail = 0
      }
    }

    return tail
  }

  private getSplitTailColumnAfterCommit(commit: QueuedCommit, initialTailColumn: number, width: number): number {
    let tailColumn = initialTailColumn

    if (commit.startOnNewLine && tailColumn > 0) {
      tailColumn = 0
    }

    const rowWidths = commit.rowWidths
    for (const [index, rowWidth] of rowWidths.entries()) {
      tailColumn = this.advanceSplitTailColumn(tailColumn, rowWidth, width)
      if (index < rowWidths.length - 1 || commit.trailingNewline) {
        tailColumn = 0
      }
    }

    return tailColumn
  }

  private recordSplitCommit(commit: QueuedCommit): void {
    this.splitTailColumn = this.getSplitTailColumnAfterCommit(commit, this.splitTailColumn, Math.max(this.width, 1))
  }

  private getPendingSplitTailColumn(): number {
    // Queued output ends after a held stdout row, so the row joins the queue before anything is placed after it.
    while (this.stdoutRow) this.captureStdout("", false)
    const width = Math.max(this.width, 1)
    const skipped = this.pendingNativeReplay?.remaining ?? 0
    const cached = this.queuedSplitTail
    if (this.externalOutputQueue.size > skipped && cached?.width === width) return cached.column
    let tailColumn = this.pendingNativeReplay ? 0 : this.splitTailColumn

    for (const commit of this.externalOutputQueue.peek().slice(skipped)) {
      tailColumn = this.getSplitTailColumnAfterCommit(commit, tailColumn, width)
    }

    return tailColumn
  }

  private enqueueRenderedScrollbackCommit(options: {
    snapshot: OptimizedBuffer
    rowColumns?: number
    startOnNewLine?: boolean
    trailingNewline?: boolean
  }): void {
    if (this.screenMode !== "split-footer" || this.externalOutputMode !== "capture-stdout") {
      throw new Error('scrollback commit requires screenMode "split-footer" and externalOutputMode "capture-stdout"')
    }

    const rowColumns = Math.min(
      Math.max(Math.trunc(options.rowColumns ?? options.snapshot.width), 0),
      options.snapshot.width,
    )

    this.enqueueSplitCommits([
      {
        snapshot: options.snapshot,
        rowColumns,
        startOnNewLine: Boolean(options.startOnNewLine ?? true),
        trailingNewline: Boolean(options.trailingNewline ?? true),
      },
    ])
  }

  private enqueueSplitCommits(commits: readonly ExternalOutputCommit[], captured = false): void {
    for (const commit of commits) commit.nativeSnapshot = commit.snapshot._getSceneHandle(this.nativeScene)
    const width = Math.max(this.width, 1)
    let column = this.getPendingSplitTailColumn()
    for (const entry of this.externalOutputQueue.writeSnapshots(commits, captured)) {
      column = this.getSplitTailColumnAfterCommit(entry, column, width)
    }
    this.queuedSplitTail = { column, width }
    this.requestRender()
    if (!captured) this.emitExternalOutput(commits)
  }

  private emitExternalOutput(commits: readonly ExternalOutputCommit[]): void {
    if (this.listenerCount(CliRenderEvents.EXTERNAL_OUTPUT) > 0) {
      for (const commit of commits) this.emit(CliRenderEvents.EXTERNAL_OUTPUT, commit)
    }
  }

  private splitStdoutRows(text: string, tailColumn: number, hold = false): { rows: StdoutRow[]; held: string } {
    // Captured stdout arrives as an arbitrary byte stream, but split append commits
    // are row-based (line text + whether that row ended with '\n'). We normalize
    // here because native split append expects already-decoded row intent, not raw
    // control characters.
    //
    // '\r' must restart the in-progress row so in-place status updates (progress
    // bars/spinners) do not accumulate stale prefixes in scrollback. '\n' and '\r\n'
    // commit the row and mark newline intent for the final chunk of that logical row.
    //
    // Chunk rows at the renderer width in display cells, never inside a grapheme, so
    // each commit maps to one terminal row append and keeps every cell.
    const width = Math.max(1, this.width)
    const rows: StdoutRow[] = []
    // Wrapped chunks of the current logical row start at this index; '\r' drops them.
    let rowStart = 0
    let line = ""
    let cells = 0
    let start = 0
    const widthMethod = this.widthMethod
    const widths = new Map<string, number>()

    for (const { segment, index } of graphemeSegmenter.segment(text)) {
      if (segment === "\r") {
        rows.length = rowStart
        line = ""
        cells = 0
        start = index + 1
        continue
      }

      if (segment === "\n" || segment === "\r\n") {
        // Newline-only rows still need a commit so native split scrollback advances.
        rows.push({ line, cells, trailingNewline: true, endsRow: true })
        rowStart = rows.length
        line = ""
        cells = 0
        start = index + segment.length
        continue
      }

      // The first row of a write continues the terminal row at the tail column; native appends it there.
      const column = (rows.length === 0 && tailColumn < width ? tailColumn : 0) + cells
      // A tab advances to the next stop, as in a terminal, and stops at the last column.
      const tabCells = Math.min(STDOUT_TAB_WIDTH - (column % STDOUT_TAB_WIDTH), Math.max(0, width - 1 - column))
      const grapheme = segment === "\t" ? " ".repeat(tabCells) : segment
      // Native lays the row out with the write's width method: one measure per distinct grapheme. Below U+00A0 (ASCII,
      // and C1 controls that text hides) stringWidth agrees and skips the call, which would count controls as notation.
      const graphemeCells = /[^\x00-\x9f]/.test(grapheme)
        ? (widths.get(grapheme) ?? widths.set(grapheme, measureEditText(grapheme, { widthMethod })).get(grapheme)!)
        : stringWidth(grapheme)
      if (column > 0 && column + graphemeCells > width) {
        // A grapheme that does not fit starts a terminal row; pad a wide one's skipped cell so native counts the row.
        const padding = Math.max(0, width - column)
        rows.push({ line: line + " ".repeat(padding), cells: cells + padding, trailingNewline: false, endsRow: true })
        line = ""
        cells = 0
        start = index
      }
      line += grapheme
      cells += graphemeCells
    }

    // With `hold`, the unfinished last row is returned as text. At most 8 code units a cell are held, so a write
    // rescans no more than one row.
    if (hold && line.length > 0 && text.length - start <= 8 * width) return { rows, held: text.slice(start) }
    if (line.length > 0) {
      const column = (rows.length === 0 && tailColumn < width ? tailColumn : 0) + cells
      rows.push({ line, cells, trailingNewline: false, endsRow: column >= width })
    }

    return { rows, held: "" }
  }

  private createStdoutSnapshotCommits(rows: readonly StdoutRow[]): ExternalOutputCommit[] {
    if (rows.length === 0) {
      return []
    }

    // Convert captured stdout into the same commit shape used by writeToScrollback.
    // One commit format keeps split append behavior consistent across both sources.
    // One detached context paints every row of a write: creating it costs far more than a paint.
    const snapshotContext = new ScrollbackSnapshotRenderContext(
      this.width,
      1,
      this.widthMethod,
      this._terminalWidth,
      this._terminalHeight,
      this.resolution,
      this.capabilities,
      this.nativeSession,
      this.clock,
    )
    const commits: ExternalOutputCommit[] = []
    let snapshotRoot: RootRenderable | undefined
    try {
      snapshotRoot = new RootRenderable(snapshotContext)
      const snapshotRenderable = new TextRenderable(snapshotContext, {
        id: "captured-stdout-snapshot",
        position: "absolute",
        left: 0,
        top: 0,
        height: 1,
        fg: RGBA.defaultForeground(),
      })
      snapshotRoot.add(snapshotRenderable)
      for (const { line, cells, trailingNewline, endsRow } of rows) {
        const snapshotWidth = Math.max(1, cells)
        snapshotContext.width = snapshotWidth
        snapshotRoot.resize(snapshotWidth, 1)
        snapshotRenderable.width = snapshotWidth
        snapshotRenderable.content = line
        const snapshot = OptimizedBuffer.create(snapshotWidth, 1, this.widthMethod, {
          id: "captured-stdout-snapshot",
          owner: this.nativeScene,
        })
        commits.push({ snapshot, rowColumns: cells, startOnNewLine: false, trailingNewline, endsRow })
        snapshotContext.renderSnapshot(snapshotRoot, snapshot)
      }
      return commits
    } catch (error) {
      for (const commit of commits) commit.snapshot.destroy()
      throw error
    } finally {
      runCleanups([() => snapshotRoot?.destroyRecursively(), () => snapshotContext.destroy()])
    }
  }

  private flushStdoutDecoder(): void {
    const text = this.stdoutDecoder.end()
    if (text && this.nativeSession.open) this.interceptStdoutWrite(text)
    // A listener's write during the commit is held again; it goes out too.
    while (this.stdoutRow && this.nativeSession.open) this.captureStdout("", false)
    this.stdoutRow = this.stdoutEscape = ""
  }

  private interceptStdoutWrite = (chunk: any, encoding?: any, callback?: any): boolean => {
    const resolvedCallback = typeof encoding === "function" ? encoding : callback
    let writable = true

    if (this._externalOutputMode === "capture-stdout" && this._screenMode === "split-footer" && this._splitHeight > 0) {
      // Decode the bytes a terminal would receive; a split UTF-8 sequence waits for the write that completes it.
      const bytes = ArrayBuffer.isView(chunk)
        ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
        : Buffer.from(String(chunk ?? ""), Buffer.isEncoding(encoding) ? encoding : undefined)
      writable = this.captureStdout(this.stdoutDecoder.write(bytes), true)
    }

    if (typeof resolvedCallback === "function") {
      process.nextTick(resolvedCallback)
    }

    return writable
  }

  /** With `hold`, an unfinished last row waits for the frame: a later write may still extend its last grapheme. */
  private captureStdout(input: string, hold: boolean): boolean {
    // A lone CR extends no grapheme, and it clears only the row of its own write.
    if (this.stdoutRow && /^\r(?!\n)/.test(input)) this.captureStdout("", false)
    const decoded = this.stdoutRow + this.stdoutEscape + input
    this.stdoutRow = this.stdoutEscape = ""
    // Rows are plain text. A sequence cut off by the end of the write waits for the next; its kind is all it needs.
    const text = decoded.replace(STDOUT_ESCAPE, (match, csi, bel, esc, offset) => {
      if (offset + match.length === decoded.length && (csi ?? bel ?? esc) === undefined) {
        this.stdoutEscape = match.slice(0, 2)
      }
      return ""
    })
    // Capture mode intentionally diverts stdout into split commit snapshots
    // instead of writing directly to process stdout. Native flushing will append
    // and repaint in one controlled frame, which is what avoids footer flicker.
    const queue = this.externalOutputQueue
    const { rows, held } = this.splitStdoutRows(text, this.getPendingSplitTailColumn(), hold)
    // A write that overflows the bound keeps at most its newest half bound of rows: a collapse drops the rest anyway.
    let added = rows.reduce((sum, row) => sum + capturedRowBytes(Math.max(1, row.cells)), 0)
    let trimmed = 0
    if (queue.capturedBytes + added > CAPTURED_STDOUT_MAX_BYTES) {
      while (added > CAPTURED_STDOUT_HIGH_WATER_BYTES) added -= capturedRowBytes(Math.max(1, rows[trimmed++]!.cells))
    }
    const commits = this.createStdoutSnapshotCommits(rows.slice(trimmed))
    try {
      this.enqueueSplitCommits(commits, true)
    } catch (error) {
      for (const commit of commits) {
        if (!queue.owns(commit.snapshot)) commit.snapshot.destroy()
      }
      throw error
    }
    // Rows handed to native stay. Rows ahead of a replay reset go like others; the reset's count follows them.
    const limits = {
      start: this.nativeSplitAcceptedCount,
      boundary: this.pendingNativeReplay?.remaining ?? Infinity,
      incoming: queue.size - commits.length,
      trimmed,
    }
    const collapsed = queue.collapse(limits, (rows) => this.createDroppedRowCommit(rows))
    if (collapsed) {
      this.queuedSplitTail = null
      if (this.pendingNativeReplay) this.pendingNativeReplay.remaining = collapsed.boundary
    }
    this.stdoutRow = held
    // Reported in queue order, after the collapse: a listener may write again.
    this.emitExternalOutput(collapsed?.markers ?? [])
    this.emitExternalOutput(commits.filter((commit) => !collapsed?.removed.has(commit.snapshot)))
    return queue.writable()
  }

  private createDroppedRowCommit(rows: number): ExternalOutputCommit {
    const text = `[${rows} lines dropped]`.slice(0, Math.max(1, this.width))
    const [commit] = this.createStdoutSnapshotCommits(this.splitStdoutRows(text, 0).rows)
    commit!.nativeSnapshot = commit!.snapshot._getSceneHandle(this.nativeScene)
    return { ...commit!, startOnNewLine: true, trailingNewline: true, endsRow: true }
  }

  private getSplitPinnedRenderOffset(): number {
    return this._screenMode === "split-footer" ? Math.max(this._terminalHeight - this._splitHeight, 0) : 0
  }

  private getSplitCursorSeedRows(): number {
    const cursorState = this.getCursorState()
    const cursorRow = Number.isFinite(cursorState.y) ? Math.max(Math.trunc(cursorState.y), 1) : 1
    return Math.min(cursorRow, Math.max(this._terminalHeight, 1))
  }

  private isSplitCursorSeedFrameBlocked(): boolean {
    return (
      this._screenMode === "split-footer" &&
      this._externalOutputMode === "capture-stdout" &&
      this._splitHeight > 0 &&
      this.pendingSplitStartupCursorSeed &&
      this.splitStartupSeedTimeoutId !== null
    )
  }

  private clearSplitStartupCursorSeed(): void {
    this.pendingSplitStartupCursorSeed = false
    if (this.splitStartupSeedTimeoutId !== null) {
      this.clock.clearTimeout(this.splitStartupSeedTimeoutId)
      this.splitStartupSeedTimeoutId = null
    }
  }

  private resetSplitScrollback(seedRows: number = 0): void {
    this.renderOffset = this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
      kind: "reset",
      seedRows,
      pinnedRenderOffset: this.getSplitPinnedRenderOffset(),
    })
    this.splitTailColumn = 0
    this.queuedSplitTail = null
  }

  private syncSplitScrollback(): void {
    this.renderOffset = this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
      kind: "sync",
      pinnedRenderOffset: this.getSplitPinnedRenderOffset(),
    })
  }

  private getSplitOutputOffset(surfaceOffset: number = this.renderOffset): number {
    return this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
      kind: "output-offset",
      surfaceOffset,
    })
  }

  private clearPendingSplitFooterTransition(): void {
    if (this.pendingSplitFooterTransition === null) {
      return
    }

    this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, { kind: "clear-transition" })
    this.pendingSplitFooterTransition = null
  }

  private setPendingSplitFooterTransition(transition: PendingSplitFooterTransition): void {
    this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
      kind: "transition",
      ...transition,
    })
    this.pendingSplitFooterTransition = transition
  }

  private setRenderOffset(offset: number): void {
    this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
      kind: "render-offset",
      renderOffset: offset,
    })
    this.renderOffset = offset
  }

  private syncSplitFooterState(): void {
    const splitActive = this._screenMode === "split-footer" && this._splitHeight > 0
    if (!splitActive) {
      this.clearPendingSplitFooterTransition()
      if (!this.parkedSplitScrollback) this.resetSplitScrollback()
      this.setRenderOffset(0)
      return
    }

    if (this._externalOutputMode === "capture-stdout" || this.parkedSplitScrollback) {
      this.syncSplitScrollback()
    } else {
      this.clearPendingSplitFooterTransition()
      this.resetSplitScrollback()
      this.setRenderOffset(this.getSplitPinnedRenderOffset())
    }
  }

  private getStaleSplitSurfaceClear(
    previousTopLine: number,
    previousHeight: number,
    nextTopLine: number,
    nextHeight: number,
  ): string {
    if (!this._terminalIsSetup || previousHeight <= 0 || this._terminalHeight <= 0) {
      return ""
    }

    const terminalBottom = this._terminalHeight
    const previousStart = Math.max(1, previousTopLine)
    const previousEnd = Math.min(terminalBottom, previousTopLine + previousHeight - 1)

    if (previousEnd < previousStart) {
      return ""
    }

    const nextStart = Math.max(1, nextTopLine)
    const nextEnd = Math.min(terminalBottom, nextTopLine + Math.max(nextHeight, 0) - 1)

    let clear = ""
    for (let line = previousStart; line <= previousEnd; line += 1) {
      if (line >= nextStart && line <= nextEnd) {
        continue
      }

      clear += `${ANSI.moveCursor(line, 1)}\x1b[2K`
    }

    return clear
  }

  private applyScreenMode(
    screenMode: ScreenMode,
    emitResize: boolean = true,
    requestRender: boolean = true,
    footerHeight: number = this._footerHeight,
  ): void {
    if (this._isDestroyed) return
    if (this.nativeTerminalTransition && this._screenMode !== screenMode) {
      throw new Error("Cannot change native scene screen mode during a terminal transition")
    }
    if (this._screenMode === "split-footer" && screenMode !== "split-footer") {
      this.clearSplitStartupCursorSeed()
    }
    if (
      this.rendering ||
      (this._screenMode === "split-footer" &&
        (this.externalOutputQueue.size > 0 || (this.syncPendingSplitClear() && screenMode !== "split-footer"))) ||
      this.nativeTerminalTransition
    ) {
      this.pendingNativeMode = { screenMode, footerHeight }
      this.requestRender()
      return
    }
    const prevScreenMode = this._screenMode
    const prevSplitHeight = this._splitHeight
    const nextGeometry = calculateRenderGeometry(screenMode, this._terminalWidth, this._terminalHeight, footerHeight)
    const nextSplitHeight = nextGeometry.effectiveFooterHeight

    if (prevScreenMode === screenMode && prevSplitHeight === nextSplitHeight) {
      this._footerHeight = footerHeight
      this.pendingNativeMode = null
      return
    }

    const terminalWritable = this._terminalIsSetup && this._controlState !== RendererControlState.EXPLICIT_SUSPENDED
    const prevUseAlternateScreen = prevScreenMode === "alternate-screen"
    const nextUseAlternateScreen = screenMode === "alternate-screen"
    const terminalScreenModeChanged = this._terminalIsSetup && prevUseAlternateScreen !== nextUseAlternateScreen
    const leavingSplitFooter = prevSplitHeight > 0 && nextSplitHeight === 0

    if (prevScreenMode === "split-footer" && prevSplitHeight > 0 && nextUseAlternateScreen) {
      this.parkedSplitScrollback = this.getSplitOutputOffset(this._terminalHeight) > 0
    } else if (screenMode === "main-screen") {
      // Leaving the split footer for a plain main screen collapses the region
      // so any parked state is stale and the next split-footer entry re-seeds instead.
      this.parkedSplitScrollback = false
    }

    const previousSurfaceTopLine = this.renderOffset + 1
    const shouldDeferSplitFooterResizeTransition =
      this._terminalIsSetup &&
      prevScreenMode === "split-footer" &&
      screenMode === "split-footer" &&
      this._externalOutputMode === "capture-stdout" &&
      prevSplitHeight > 0 &&
      nextSplitHeight > 0 &&
      !terminalScreenModeChanged
    const splitStartupSeedBlocksFirstNativeFrame =
      this.pendingSplitStartupCursorSeed && this.splitStartupSeedTimeoutId !== null
    const splitTransitionSourceTopLine = this.pendingSplitFooterTransition?.sourceTopLine ?? previousSurfaceTopLine
    const splitTransitionSourceHeight = this.pendingSplitFooterTransition?.sourceHeight ?? prevSplitHeight
    const splitTransitionSourceSurfaceOffset = Math.max(splitTransitionSourceTopLine - 1, 0)
    const splitTransitionSourceOutputOffset =
      prevScreenMode === "split-footer" && prevSplitHeight > 0 && this._externalOutputMode === "capture-stdout"
        ? this.getSplitOutputOffset(splitTransitionSourceSurfaceOffset)
        : splitTransitionSourceSurfaceOffset
    const nextPinnedRenderOffset = nextGeometry.renderOffset
    const nextSplitOutputOffset =
      screenMode === "split-footer" && nextSplitHeight > 0 && this._externalOutputMode === "capture-stdout"
        ? this.getSplitOutputOffset(nextPinnedRenderOffset)
        : nextPinnedRenderOffset
    const pendingSplitFooterTransition = this.pendingSplitFooterTransition
    const pendingSplitFooterReturn =
      pendingSplitFooterTransition !== null && nextSplitHeight === splitTransitionSourceHeight
    const pendingSplitFooterViewportReturn =
      pendingSplitFooterReturn &&
      pendingSplitFooterTransition.mode === "viewport-scroll" &&
      (pendingSplitFooterTransition.scrollLines ?? 0) > 0
    const shrinkingSplitFooter = nextSplitHeight > 0 && nextSplitHeight < splitTransitionSourceHeight
    const growingSplitFooter = nextSplitHeight > splitTransitionSourceHeight && splitTransitionSourceHeight > 0
    const nextSplitSurfaceOffset =
      screenMode !== "split-footer" || nextSplitHeight === 0
        ? 0
        : pendingSplitFooterViewportReturn
          ? pendingSplitFooterTransition.targetTopLine - 1
          : pendingSplitFooterReturn
            ? splitTransitionSourceSurfaceOffset
            : shrinkingSplitFooter && splitTransitionSourceSurfaceOffset > 0
              ? splitTransitionSourceSurfaceOffset
              : shrinkingSplitFooter
                ? nextSplitOutputOffset
                : growingSplitFooter
                  ? Math.max(
                      nextSplitOutputOffset,
                      Math.min(splitTransitionSourceSurfaceOffset, nextPinnedRenderOffset),
                    )
                  : nextPinnedRenderOffset
    const splitTransitionTargetTopLine = nextSplitSurfaceOffset + 1
    const splitViewportScrollLines = pendingSplitFooterViewportReturn
      ? (pendingSplitFooterTransition.scrollLines ?? 0)
      : nextSplitHeight > 0 && !pendingSplitFooterReturn
        ? Math.max(splitTransitionSourceOutputOffset - nextSplitOutputOffset, 0)
        : 0
    const splitTransitionMode =
      (!shrinkingSplitFooter || pendingSplitFooterViewportReturn) && splitViewportScrollLines > 0
        ? "viewport-scroll"
        : "clear-stale-rows"
    const splitFooterSurfaceMovesDown = nextSplitSurfaceOffset > splitTransitionSourceSurfaceOffset
    const splitFooterSurfaceLeavesStaleRows = splitFooterSurfaceMovesDown || shrinkingSplitFooter
    const shouldClearSplitSurfaceRowsImmediately =
      terminalWritable &&
      !terminalScreenModeChanged &&
      !shouldDeferSplitFooterResizeTransition &&
      splitFooterSurfaceLeavesStaleRows &&
      nextSplitHeight > 0

    let scrollOutput = ""
    if (terminalWritable && !terminalScreenModeChanged && !shouldDeferSplitFooterResizeTransition) {
      if (prevSplitHeight === 0 && nextSplitHeight > 0) {
        scrollOutput = ANSI.scrollDown(this._terminalHeight - nextSplitHeight)
      } else if (splitViewportScrollLines > 0) {
        scrollOutput = ANSI.scrollIntoHistory(splitViewportScrollLines)
      }
    }
    const clearOutput =
      terminalWritable && leavingSplitFooter && !terminalScreenModeChanged
        ? ANSI.moveCursorAndClear(splitTransitionSourceTopLine, 1)
        : shouldClearSplitSurfaceRowsImmediately
          ? this.getStaleSplitSurfaceClear(
              splitTransitionSourceTopLine,
              splitTransitionSourceHeight,
              this._externalOutputMode === "capture-stdout" ? splitTransitionTargetTopLine : nextPinnedRenderOffset + 1,
              nextSplitHeight,
            )
          : ""

    this.nativeSession.setScreen(
      nextUseAlternateScreen,
      nextGeometry.renderWidth,
      nextGeometry.renderHeight,
      this.lib.encoder.encode(scrollOutput + clearOutput),
    )
    if (terminalScreenModeChanged || scrollOutput || clearOutput) {
      this.pendingSplitClear = false
      this.splitWriterLimit = SPLIT_WRITERS_PER_FRAME
    }

    // Custom stdout writes can synchronously inspect the renderer and its buffers.
    this._screenMode = screenMode
    this._footerHeight = footerHeight
    this._splitHeight = nextSplitHeight
    this.width = nextGeometry.renderWidth
    this.height = nextGeometry.renderHeight
    this.pendingNativeMode = null

    if (terminalWritable && leavingSplitFooter) {
      this.clearPendingSplitFooterTransition()
      this.renderOffset = 0
      this.setRenderOffset(0)
    }

    if (this._screenMode === "split-footer" && this._externalOutputMode === "capture-stdout") {
      if (prevScreenMode !== "split-footer") {
        this.resetSplitScrollback(this.getSplitCursorSeedRows())
      } else {
        this.renderOffset = nextSplitSurfaceOffset
        this.setRenderOffset(this.renderOffset)
      }

      if (shouldDeferSplitFooterResizeTransition) {
        if (splitStartupSeedBlocksFirstNativeFrame) {
          this.clearPendingSplitFooterTransition()
        } else {
          this.setPendingSplitFooterTransition({
            mode: splitTransitionMode,
            sourceTopLine: splitTransitionSourceTopLine,
            sourceHeight: splitTransitionSourceHeight,
            targetTopLine: splitTransitionTargetTopLine,
            targetHeight: nextSplitHeight,
            scrollLines: splitViewportScrollLines,
          })
        }
        this.forceFullRepaintRequested = true
      } else {
        this.clearPendingSplitFooterTransition()
      }
    } else {
      this.syncSplitFooterState()
    }

    this._console.resize(this.width, this.height)
    this.root.resize(this.width, this.height)

    if (emitResize) {
      this.emit(CliRenderEvents.RESIZE, this.width, this.height)
    }

    if (requestRender) {
      this.requestRender()
    }
  }

  // The native Session refuses mode changes during a terminal transition; the transition's settlement applies it.
  private applyPendingNativeMode(): void {
    if (this._isDestroyed || this.rendering || this.nativeSplitFlush || this.nativeTerminalTransition) return
    try {
      if (this.pendingNativeReplay?.remaining === 0) this.applySplitFooterReplayReset(this.pendingNativeReplay.options)
      if (this.pendingExternalOutputMode === "capture-stdout" && this._screenMode === "split-footer") {
        this.applyPendingExternalOutputModeIfReady()
      }
      if (this._screenMode === "split-footer" && this.externalOutputQueue.size > 0) return
      const pendingClear = this.syncPendingSplitClear()
      if (this.pendingExternalOutputMode === "passthrough" && !pendingClear) {
        this.applyPendingExternalOutputModeIfReady()
      }
      const mode = this.pendingNativeMode
      if (mode && (!pendingClear || mode.screenMode === "split-footer")) {
        this.applyScreenMode(mode.screenMode, true, true, mode.footerHeight)
      }
      if (!this.pendingNativeMode && !this.syncPendingSplitClear()) this.applyPendingExternalOutputModeIfReady()
    } catch (error) {
      if (
        error instanceof NativeError &&
        (error.status === NativeStatus.OutputBusy || error.status === NativeStatus.OutputBackpressure)
      ) {
        this.scheduleRenderAfterOutputIdle()
      } else throw error
    }
  }

  // Frame and transition completion must finish their bookkeeping, so a failed mode change is reported, not thrown.
  private applyPendingNativeModeReported(): void {
    try {
      this.applyPendingNativeMode()
    } catch (error) {
      this.handleError(error)
    }
  }

  private enableMouse(): void {
    if (this._terminalIsSetup)
      this.nativeSession.control({ kind: "mouse", mode: this.enableMouseMovement ? "motion" : "drag" })
    this._useMouse = true
  }

  private disableMouse(): void {
    if (this._terminalIsSetup && !this._isDestroyed && this._controlState !== RendererControlState.EXPLICIT_SUSPENDED) {
      this.nativeSession.control({ kind: "mouse", mode: "disabled" })
    }
    this._useMouse = false
    this.capturedRenderable = undefined
  }

  public enableKittyKeyboard(flags: number = KITTY_FLAG_DISAMBIGUATE | KITTY_FLAG_EVENT_TYPES): void {
    if (this.nativeTerminalTransition || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      throw new Error("Cannot change native scene Kitty modes during a terminal transition or suspension")
    }
    if (!Number.isInteger(flags) || flags < 0 || flags > KITTY_FLAGS_ALL)
      throw new RangeError(`Native scene Kitty flags must be in 0..${KITTY_FLAGS_ALL}`)
    if (this._terminalIsSetup) this.nativeSession.control({ kind: "kitty-keyboard-flags", flags })
    this.nativeKittyKeyboardFlags = flags
  }

  public disableKittyKeyboard(): void {
    if (this.nativeTerminalTransition || this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      throw new Error("Cannot change native scene Kitty modes during a terminal transition or suspension")
    }
    if (this._terminalIsSetup) this.nativeSession.control({ kind: "kitty-keyboard-flags", flags: 0 })
    this.nativeKittyKeyboardFlags = 0
    // The Session reads the terminal's Kitty state on each feed; a zero-byte feed applies the pop to pending input.
    this.stdinParser?.flushTimeout()
    this.drainStdinParser()
  }

  // TODO: All input management may move to native when zig finally has async io support again,
  // without rolling a full event loop
  public async setupTerminal(): Promise<void> {
    if (this._terminalIsSetup) return
    if (this.nativeTerminalTransition) return this.nativeTerminalTransition

    this.pendingSplitStartupCursorSeed =
      this._screenMode === "split-footer" && this._externalOutputMode === "capture-stdout"
    this.startupCursorReportPending = true
    // The startup batch asks OSC 11; after its DA1 reply a theme wait has its answer.
    const startup = this.admitReplyBatch("startup", () => this.replySentinel && this.themeModeState.resolveWaiters())
    try {
      await this.trackNativeTerminalTransition(
        this.nativeSession.setupTerminal({
          useAlternateScreen: this._screenMode === "alternate-screen",
          mouse: this._useMouse,
          mouseMovement: this.enableMouseMovement,
          kittyKeyboardFlags: this.nativeKittyKeyboardFlags,
          clearOnClose: this.clearOnShutdown,
          replySentinel: this.replySentinel,
          synchronizedOutput: this.synchronizedOutput,
          // Only process stdout passes through a multiplexer on this host; forwarded and client env never count.
          hostMultiplexer: this._usesProcessStdout && !!(process.env.TMUX || process.env.STY || process.env.ZELLIJ),
        }),
        () => {
          if (this._isDestroyed) return
          this._terminalIsSetup = true
          this._capabilities = this.nativeSession.getCapabilities()
          this.startKittyTransportPolling()
          this.nativeSession.startKittyFileProbe()
          if (this.programResume) this.nativeSession.setProgramResume(this.programResumeToken(), this.programResume)
        },
      )
    } catch (error) {
      this.clearSplitStartupCursorSeed()
      this.endReplyBatch(startup)
      throw error
    }
    if (this._isDestroyed) return

    if (this.debugOverlay.enabled) {
      this.configureDebugOverlay({})
      if (!this.memorySnapshotInterval) {
        this.memorySnapshotInterval = 3000
        this.startMemorySnapshotTimer()
        this.automaticMemorySnapshot = true
      }
    }

    this.armReplyBackstop(startup)

    if (this.pendingSplitStartupCursorSeed) {
      if (this.splitStartupSeedTimeoutId !== null) {
        this.clock.clearTimeout(this.splitStartupSeedTimeoutId)
      }

      this.splitStartupSeedTimeoutId = this.clock.setTimeout(() => {
        this.splitStartupSeedTimeoutId = null

        if (!this.pendingSplitStartupCursorSeed) {
          return
        }

        if (this._screenMode === "split-footer" && this._externalOutputMode === "capture-stdout") {
          this.requestRender()
        }

        if (this.externalOutputQueue.size > 0) this.requestRender()
      }, 120)
    }

    this.queryPixelResolution()
    if (this.shouldSyncNativePaletteState()) {
      this.refreshPalette()
    }
  }

  private get startupRepliesPending(): boolean {
    return this.replyBatches.some((batch) => batch.kind === "startup")
  }

  /** Call when the Session has accepted the batch's packet; `end` runs when the batch ends. */
  private admitReplyBatch(kind: ReplyBatch["kind"], end?: () => void): ReplyBatch {
    // An earlier excused batch may take this batch's DA1 reply.
    const batch = { kind, backstop: null, excused: this.replyBatches.some((earlier) => earlier.excused), end }
    this.replyBatches.push(batch)
    this.syncReplyContext(false)
    // Setup arms the startup backstop when it completes.
    if (kind !== "startup") {
      void this.nativeSession.idle().then(
        () => this.armReplyBackstop(batch),
        () => {},
      )
    }
    return batch
  }

  /** Call once the batch's output has drained, so output backpressure cannot cause a miss. */
  private armReplyBackstop(batch: ReplyBatch): void {
    if (!this.replyBatches.includes(batch) || batch.backstop !== null) return
    if (this._controlState === RendererControlState.EXPLICIT_SUSPENDED) return
    batch.backstop = this.clock.setTimeout(() => {
      batch.backstop = null
      // A paste still open may hold the DA1 reply as payload.
      if (this.replySentinel && !batch.excused && !this.stdinParser?.pasting) {
        this.replySentinel = false
        // Clock mode: later Kitty keyboard pushes send no query either.
        if (this.nativeSession.open) this.nativeSession.control({ kind: "end-reply-sentinel" })
      }
      this.endReplyBatch(batch)
    }, REPLY_BACKSTOP_MS)
  }

  private endReplyBatch(batch: ReplyBatch): void {
    const index = this.replyBatches.indexOf(batch)
    if (index < 0) return
    this.replyBatches.splice(index, 1)
    if (batch.backstop !== null) this.clock.clearTimeout(batch.backstop)
    if (batch.kind === "startup") {
      this.clearSplitStartupCursorSeed()
      if (this._screenMode === "split-footer" && this._externalOutputMode === "capture-stdout") this.requestRender()
      this.resolveXtVersionWaiters()
    } else if (!this.replyBatches.some((other) => other.kind === "pixel")) {
      // Release the re-query guard; a late reply still answers its query (issue 346).
      this.waitingForPixelResolution = false
    }
    batch.end?.()
    this.syncReplyContext(true)
  }

  private syncReplyContext(drain: boolean): void {
    const startup = this.startupRepliesPending
    this.updateStdinParserProtocolContext(
      {
        privateCapabilityRepliesActive: startup,
        explicitWidthCprActive: startup,
        pixelResolutionQueryActive: this.waitingForPixelResolution,
        replySentinelActive: this.replySentinel && this.replyBatches.length > 0,
      },
      drain,
    )
  }

  private trackNativeTerminalTransition(transition: Promise<void>, complete?: () => void): Promise<void> {
    // Publish host state before releasing the option guard or the caller's wait.
    const tracked = transition
      .then(() => complete?.())
      .finally(() => {
        if (this.nativeTerminalTransition === tracked) this.nativeTerminalTransition = null
        this.applyPendingNativeModeReported()
        this.applyPendingNativeResize()
        this.resolveIdleIfNeeded()
      })
    this.nativeTerminalTransition = tracked
    // Teardown interrupts transitions, and `closed` reports a Session failure.
    void tracked.catch((error) => {
      if (this.canRender && !this.nativeSession.isCloseInterruption(error)) {
        this.handleError(error)
      }
    })
    return tracked
  }

  private stdinListener: (chunk: Buffer | string) => void = ((chunk: Buffer | string) => {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    if (!this.stdinParser) return

    if (this.stdinLogPath) {
      appendFileSync(this.stdinLogPath, data)
    }

    try {
      this.stdinParser.push(data)
      this.drainStdinParser()
    } catch (error) {
      this.handleStdinParserFailure(error)
    }
  }).bind(this)

  public addInputHandler(handler: (sequence: string) => boolean): void {
    this.sequenceHandlers.push(handler)
  }

  public prependInputHandler(handler: (sequence: string) => boolean): void {
    this.sequenceHandlers.unshift(handler)
  }

  public removeInputHandler(handler: (sequence: string) => boolean): void {
    this.sequenceHandlers = this.sequenceHandlers.filter((candidate) => candidate !== handler)
  }

  private updateStdinParserProtocolContext(patch: Partial<StdinParserProtocolContext>, drain = false): void {
    if (!this.stdinParser) return
    this.stdinParser.updateProtocolContext(patch)
    if (drain) this.drainStdinParser()
  }

  public subscribeOsc(handler: (sequence: string) => void): () => void {
    this.oscSubscribers.add(handler)
    return () => {
      this.oscSubscribers.delete(handler)
    }
  }

  private processCapabilitySequence(sequence: string, hasCursorReport: boolean): boolean {
    const hasStandardCapabilitySignature =
      isCapabilityResponse(sequence) || (hasCursorReport && isExplicitWidthReport(sequence))
    const shouldProcessAsCapability =
      hasStandardCapabilitySignature ||
      (hasCursorReport && (this.startupRepliesPending || this.nativeTerminalTransition !== null))

    if (!shouldProcessAsCapability) {
      return false
    }

    try {
      this.nativeSession.control({ kind: "capability-response", bytes: Buffer.from(sequence) })
    } catch (error) {
      if (!(error instanceof NativeError)) throw error
      // A rejected reply is consumed without being applied. Throwing would reset the parser and drop later input.
      return error.status !== NativeStatus.InvalidPhase
    }
    const previous = JSON.stringify(this._capabilities)
    this._capabilities = this.nativeSession.getCapabilities()
    if (this._capabilities?.terminal?.from_xtversion) {
      this.resolveXtVersionWaiters()
    }
    if (JSON.stringify(this._capabilities) !== previous) {
      this.forceFullRepaintRequested = true
      this.requestRender()
      this.emit(CliRenderEvents.CAPABILITIES, this._capabilities)
    }

    const hadPendingSplitStartupCursorSeed = this.pendingSplitStartupCursorSeed

    if (
      hadPendingSplitStartupCursorSeed &&
      hasCursorReport &&
      this._screenMode === "split-footer" &&
      this._externalOutputMode === "capture-stdout"
    ) {
      this.resetSplitScrollback(this.getSplitCursorSeedRows())
      this.clearPendingSplitFooterTransition()
      this.clearSplitStartupCursorSeed()

      this.requestRender()
    }

    const consumeStartupCursorReport =
      hadPendingSplitStartupCursorSeed && hasCursorReport && this.splitStartupSeedTimeoutId !== null

    return hasStandardCapabilitySignature || consumeStartupCursorReport
  }

  private capabilityHandler: (sequence: string) => boolean = ((sequence: string) => {
    return this.processCapabilitySequence(sequence, false)
  }).bind(this)

  private focusHandler: (sequence: string) => boolean = ((sequence: string) => {
    if (sequence === "\x1b[I") {
      // When the terminal regains focus, some terminal emulators (notably
      // Windows Terminal / ConPTY) may have stripped DEC private modes like
      // mouse tracking, bracketed paste, and focus tracking itself while the
      // window was unfocused.
      if (this.shouldRestoreModesOnNextFocus) {
        this.nativeSession.control({ kind: "restore-modes" })
        this.shouldRestoreModesOnNextFocus = false
      }
      if (this._terminalFocusState !== true) {
        this._terminalFocusState = true
        this.emit(CliRenderEvents.FOCUS)
      }
      return true
    }
    if (sequence === "\x1b[O") {
      this.shouldRestoreModesOnNextFocus = true
      if (this._terminalFocusState !== false) {
        this._terminalFocusState = false
        this.emit(CliRenderEvents.BLUR)
      }
      return true
    }
    return false
  }).bind(this)

  private dispatchSequenceHandlers(sequence: string): boolean {
    if (this._debugModeEnabled) {
      this._debugInputs.push({
        timestamp: new Date().toISOString(),
        sequence,
      })
    }

    for (const handler of this.sequenceHandlers) {
      if (handler(sequence)) {
        return true
      }
    }

    return false
  }

  private drainStdinParser(): void {
    if (!this.stdinParser) return

    this.stdinParser.drain((event) => this.handleStdinEvent(event))
  }

  private handleStdinEvent(event: StdinEvent): void {
    // Native resume can publish probes before the JS control state is restored.
    if (event.type === "response" && event.sequence.startsWith("\x1b_G")) {
      try {
        const result = this.nativeSession.processKittyImageReply(Buffer.from(event.sequence))
        if (result !== 0) {
          if (result === 2) this.requestRender()
          return
        }
      } catch (error) {
        if (
          !(error instanceof NativeError) ||
          (error.status !== NativeStatus.SessionClosed &&
            error.status !== NativeStatus.StaleHandle &&
            error.status !== NativeStatus.RendererNotAttached)
        ) {
          throw error
        }
      }
    }
    // Before the handler chain, so that no application handler takes a sentinel, and also while suspended.
    if (
      event.type === "response" &&
      this.replySentinel &&
      this.replyBatches.length > 0 &&
      DA1_REPLY.test(event.sequence)
    ) {
      const batch = this.replyBatches[0]!
      this.endReplyBatch(batch)
      // Only the startup batch asks DA1 a question of its own (Sixel).
      if (batch.kind === "startup") this.processCapabilitySequence(event.sequence, false)
      return
    }
    if (this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      // Resume's Kitty keyboard push asks `CSI ? u`; its reply answers that push's query.
      if (
        event.type === "response" &&
        (isPixelResolutionResponse(event.sequence) || KITTY_KEYBOARD_REPLY.test(event.sequence))
      ) {
        this.dispatchSequenceHandlers(event.sequence)
      }
      return
    }
    switch (event.type) {
      case "key":
        if (this.dispatchSequenceHandlers(event.raw)) {
          return
        }

        this._keyHandler.processParsedKey(event.key)
        return
      case "mouse":
        if (this._useMouse && this.processSingleMouseEvent(event.event)) {
          return
        }

        this.dispatchSequenceHandlers(event.raw)
        return
      case "paste":
        // Pasted text may hold a DA1 reply that never pops a batch.
        for (const batch of this.replyBatches) batch.excused = true
        this._keyHandler.processPaste(event.bytes)
        return
      case "response":
        if (event.protocol === "osc") {
          for (const subscriber of this.oscSubscribers) {
            subscriber(event.sequence)
          }
        }

        if (event.protocol === "cpr") {
          // After the startup position, a report that decodes as a key (`CSI 1;m R`, a modified F3) is one: the width
          // probe replies come from row 2, which no key reports.
          const key = this.startupCursorReportPending ? null : parseKeypress(event.sequence)
          this.startupCursorReportPending = false
          if (key) return this.handleStdinEvent({ type: "key", raw: event.sequence, key })
          if (this.processCapabilitySequence(event.sequence, true)) return
        }

        this.dispatchSequenceHandlers(event.sequence)
        // After the theme handler, so that a theme change starts a new palette generation first.
        if (event.protocol === "osc") this.applyPaletteReply(event.sequence)
        return
    }
  }

  private handleStdinParserFailure(error: unknown): void {
    if (!this.hasLoggedStdinParserError) {
      this.hasLoggedStdinParserError = true
      if (process.env.NODE_ENV !== "test") {
        console.error("[stdin-parser-error] parser failure, resetting parser", error)
      }
    }

    try {
      this.stdinParser?.reset()
    } catch (resetError) {
      console.error("stdin parser reset failed after parser error", resetError)
    }
  }

  private setupInput(): void {
    if (this.stdinLogPath) {
      writeFileSync(this.stdinLogPath, Buffer.alloc(0), { mode: 0o600 })
    }

    for (const handler of this.prependedInputHandlers) {
      this.addInputHandler(handler)
    }

    this.addInputHandler((sequence: string) => {
      if (!isPixelResolutionResponse(sequence) || this.unansweredPixelQueries === 0) return false
      // Applied in arrival order, so an unanswered query never holds back a later reply.
      this.unansweredPixelQueries--
      this.waitingForPixelResolution = false
      if (this.pixelResolutionRequeryPending) {
        this.syncReplyContext(false)
        this.queryPixelResolution()
        return true
      }
      try {
        const resolution = parsePixelResolution(sequence)
        if (resolution) {
          this.lib.sessionSetImageResolution(
            this.nativeSession.context,
            this.nativeSession.session,
            this._terminalWidth,
            this._terminalHeight,
            resolution.width,
            resolution.height,
          )
          this._resolution = resolution
          this.requestRender()
        }
      } finally {
        this.syncReplyContext(true)
      }
      return true
    })
    this.addInputHandler(this.capabilityHandler)
    this.addInputHandler(this.focusHandler)
    this.addInputHandler(this.themeModeHandler)

    if (this.stdin.setRawMode) {
      this.stdin.setRawMode(true)
    }

    this.stdin.on("data", this.stdinListener)
    this.stdin.resume()
    this.startTerminalKeepAlive()
  }

  private dispatchMouseEvent(
    target: Renderable,
    attributes: RawMouseEvent & { source?: Renderable; isDragging?: boolean },
  ): MouseEvent {
    const event = new MouseEvent(target, attributes)
    this.sendMouseEvent(target, event)
    if (this._isDestroyed || target.isDestroyed) return event

    if (this.autoFocus && event.type === "down" && event.button === MouseButton.LEFT && !event.defaultPrevented) {
      let current: Renderable | null = target
      while (current) {
        if (current.focusable) {
          current.focus()
          break
        }
        current = current.parent
      }
    }

    return event
  }

  private sendMouseEvent(target: Renderable, event: MouseEvent): void {
    if (this._isDestroyed || target.isDestroyed) return
    try {
      target.processMouseEvent(event)
    } catch (error) {
      const handled = this.emit(CliRenderEvents.HANDLER_ERROR, { error, event } satisfies CliRendererHandlerErrorEvent)
      if (!handled) console.error("Error in mouse handler:", error)
    }
  }

  private processSingleMouseEvent(mouseEvent: RawMouseEvent): boolean {
    // A left drag belongs to the node that got the left press: the first motion report can already be past it.
    // Every left down or up ends the record, also one that returns early; other events keep it.
    const pressed = this.pressedRenderable
    const left = mouseEvent.button === MouseButton.LEFT
    const press = left && mouseEvent.type === "down"
    if (press || (left && mouseEvent.type === "up")) this.pressedRenderable = undefined
    if (this._splitHeight > 0) {
      if (mouseEvent.y < this.renderOffset) {
        return false
      }
      mouseEvent.y -= this.renderOffset
    }
    if (left && mouseEvent.type === "drag") this.lastDrag = { ...mouseEvent }
    // A left press while a gesture is held means its release was lost: end that gesture before any handler sees the
    // press, for its owner as a release at the last drag point would, without a drop. Ctrl+press sets a selection
    // dragging again below.
    const lost = press ? this.capturedRenderable : undefined
    if (press && this.currentSelection) this.currentSelection.isDragging = false
    if (lost) {
      this.capturedRenderable = undefined
      this.sendMouseEvent(lost, new MouseEvent(lost, { ...this.lastDrag!, type: "drag-end" }))
      this.sendMouseEvent(lost, new MouseEvent(lost, { ...this.lastDrag!, type: "up" }))
      if (this._isDestroyed) return true
      this.requestRender()
    }

    this._latestPointer.x = mouseEvent.x
    this._latestPointer.y = mouseEvent.y
    this._hasPointer = true
    this._lastPointerModifiers = mouseEvent.modifiers

    if (this._console.visible) {
      const consoleBounds = this._console.bounds
      if (
        mouseEvent.x >= consoleBounds.x &&
        mouseEvent.x < consoleBounds.x + consoleBounds.width &&
        mouseEvent.y >= consoleBounds.y &&
        mouseEvent.y < consoleBounds.y + consoleBounds.height
      ) {
        const event = new MouseEvent(null, mouseEvent)
        const handled = this._console.handleMouse(event)
        if (handled) return true
      }
    }

    if (mouseEvent.type === "scroll") {
      const maybeRenderableId = this.hitTest(mouseEvent.x, mouseEvent.y)
      const maybeRenderable = Renderable.renderablesByNumber.get(maybeRenderableId)
      const fallbackTarget =
        this._currentFocusedRenderable &&
        !this._currentFocusedRenderable.isDestroyed &&
        this._currentFocusedRenderable.focused
          ? this._currentFocusedRenderable
          : null
      const scrollTarget = maybeRenderable ?? fallbackTarget

      if (scrollTarget) {
        const event = new MouseEvent(scrollTarget, mouseEvent)
        this.sendMouseEvent(scrollTarget, event)
      }
      return true
    }

    // A drag looks through its source, so its over and drop events reach what is under it.
    const maybeRenderableId = this.nativeScene.hitTest(mouseEvent.x, mouseEvent.y, this.capturedRenderable?.num ?? 0)
    const sameElement = maybeRenderableId === this.lastOverRenderableNum
    this.lastOverRenderableNum = maybeRenderableId
    const maybeRenderable = Renderable.renderablesByNumber.get(maybeRenderableId)

    if (press && !mouseEvent.modifiers.ctrl) {
      const canStartSelection = Boolean(
        maybeRenderable &&
        maybeRenderable.selectable &&
        !maybeRenderable.isDestroyed &&
        maybeRenderable.shouldStartSelection(mouseEvent.x, mouseEvent.y),
      )

      if (canStartSelection && maybeRenderable) {
        this.startSelection(
          maybeRenderable,
          mouseEvent.x,
          mouseEvent.y,
          this.nextClickBehavior(maybeRenderable, mouseEvent.x, mouseEvent.y),
        )
        this.dispatchMouseEvent(maybeRenderable, mouseEvent)
        return true
      }
    }

    if (mouseEvent.type === "drag" && this.currentSelection?.isDragging) {
      this.updateSelection(maybeRenderable, mouseEvent.x, mouseEvent.y)

      if (maybeRenderable) {
        const event = new MouseEvent(maybeRenderable, {
          ...mouseEvent,
          isDragging: true,
        })
        this.sendMouseEvent(maybeRenderable, event)
      }

      return true
    }

    if (mouseEvent.type === "up" && mouseEvent.button === MouseButton.LEFT && this.currentSelection?.isDragging) {
      if (maybeRenderable) {
        const event = new MouseEvent(maybeRenderable, {
          ...mouseEvent,
          isDragging: true,
        })
        this.sendMouseEvent(maybeRenderable, event)
      }

      this.finishSelection()
      return true
    }

    if (press && this.currentSelection && mouseEvent.modifiers.ctrl) {
      this.currentSelection.isDragging = true
      this.updateSelection(maybeRenderable, mouseEvent.x, mouseEvent.y)
      return true
    }

    if (!sameElement && (mouseEvent.type === "drag" || mouseEvent.type === "move")) {
      if (
        this.lastOverRenderable &&
        this.lastOverRenderable !== this.capturedRenderable &&
        !this.lastOverRenderable.isDestroyed
      ) {
        const event = new MouseEvent(this.lastOverRenderable, {
          ...mouseEvent,
          type: "out",
        })
        this.sendMouseEvent(this.lastOverRenderable, event)
      }
      this.lastOverRenderable = maybeRenderable
      if (maybeRenderable) {
        const event = new MouseEvent(maybeRenderable, {
          ...mouseEvent,
          type: "over",
          source: this.capturedRenderable,
        })
        this.sendMouseEvent(maybeRenderable, event)
      }
    }

    if (this.capturedRenderable && mouseEvent.type !== "up") {
      const event = new MouseEvent(this.capturedRenderable, mouseEvent)
      this.sendMouseEvent(this.capturedRenderable, event)
      return true
    }

    if (this.capturedRenderable && mouseEvent.type === "up") {
      const source = this.capturedRenderable
      this.sendMouseEvent(source, new MouseEvent(source, { ...mouseEvent, type: "drag-end" }))
      this.sendMouseEvent(source, new MouseEvent(source, mouseEvent))
      this.lastOverRenderable = source
      this.lastOverRenderableNum = source.num
      this.capturedRenderable = undefined
      // Hover is not rechecked while a node holds the capture; the next frame rechecks it.
      this.requestRender()
      // A source does not drop onto itself or its subtree.
      if (maybeRenderable && this.isWithinContainer(maybeRenderable, source)) return true
      if (maybeRenderable) {
        this.sendMouseEvent(maybeRenderable, new MouseEvent(maybeRenderable, { ...mouseEvent, type: "drop", source }))
      }
    }

    const isLeftDrag = left && mouseEvent.type === "drag"
    const target = isLeftDrag && pressed && !pressed.isDestroyed ? pressed : maybeRenderable
    let event: MouseEvent | undefined
    if (target) {
      if (isLeftDrag) this.capturedRenderable = target
      else if (press) this.pressedRenderable = target
      event = this.dispatchMouseEvent(target, mouseEvent)
    } else {
      this.lastOverRenderable = undefined
    }

    if (press && this.currentSelection && !event?.defaultPrevented) this.clearSelection()
    return true
  }

  /**
   * Recheck hover state against the hits of the frame just presented.
   * Called after every rendered frame.
   * Fires out/over events if the element under the cursor changed.
   */
  private recheckHoverState(): void {
    if (this._isDestroyed || !this._hasPointer) return
    if (this.capturedRenderable) return

    const hitId = this.hitTest(this._latestPointer.x, this._latestPointer.y)
    const hitRenderable = Renderable.renderablesByNumber.get(hitId)
    const lastOver = this.lastOverRenderable

    // No change
    if (lastOver?.num === hitId) {
      this.lastOverRenderableNum = hitId
      return
    }

    const baseEvent: RawMouseEvent = {
      type: "move",
      button: 0,
      x: this._latestPointer.x,
      y: this._latestPointer.y,
      modifiers: this._lastPointerModifiers,
    }

    // Fire out on old element
    if (lastOver && !lastOver.isDestroyed) {
      const event = new MouseEvent(lastOver, { ...baseEvent, type: "out" })
      this.sendMouseEvent(lastOver, event)
    }
    if (this._isDestroyed || this.capturedRenderable || this.lastOverRenderable !== lastOver) return

    this.lastOverRenderable = hitRenderable?.isDestroyed ? undefined : hitRenderable
    this.lastOverRenderableNum = this.lastOverRenderable?.num ?? 0

    // Fire over on new element
    if (hitRenderable && !hitRenderable.isDestroyed) {
      const event = new MouseEvent(hitRenderable, {
        ...baseEvent,
        type: "over",
      })
      this.sendMouseEvent(hitRenderable, event)
      if (this.lastOverRenderable === hitRenderable && (this._isDestroyed || hitRenderable.isDestroyed)) {
        this.lastOverRenderable = undefined
        this.lastOverRenderableNum = 0
      }
    }
  }
  public setMousePointer(style: MousePointerStyle): void {
    this.setCursorStyle({ cursor: style })
  }

  public hitTest(x: number, y: number): number {
    return this.nativeScene.hitTest(x, y)
  }

  private takeMemorySnapshot(): void {
    if (this._isDestroyed) return

    const memoryUsage = process.memoryUsage()
    this.lastMemorySnapshot = {
      heapUsed: memoryUsage.heapUsed,
      heapTotal: memoryUsage.heapTotal,
      arrayBuffers: memoryUsage.arrayBuffers,
    }

    this.lib.sessionUpdateMemoryStats(
      this.nativeSession.context,
      this.nativeSession.session,
      this.lastMemorySnapshot.heapUsed,
      this.lastMemorySnapshot.heapTotal,
      this.lastMemorySnapshot.arrayBuffers,
    )

    this.emit(CliRenderEvents.MEMORY_SNAPSHOT, this.lastMemorySnapshot)
  }

  private startMemorySnapshotTimer(): void {
    this.stopMemorySnapshotTimer()

    this.memorySnapshotTimer = this.clock.setInterval(() => {
      this.takeMemorySnapshot()
    }, this.memorySnapshotInterval)
  }

  private stopMemorySnapshotTimer(): void {
    if (this.memorySnapshotTimer) {
      this.clock.clearInterval(this.memorySnapshotTimer)
      this.memorySnapshotTimer = null
    }
  }

  public setMemorySnapshotInterval(interval: number): void {
    this.memorySnapshotInterval = interval

    if (this._isRunning && interval > 0) {
      this.startMemorySnapshotTimer()
    } else if (interval <= 0 && this.memorySnapshotTimer) {
      this.clock.clearInterval(this.memorySnapshotTimer)
      this.memorySnapshotTimer = null
    }
  }

  /** Queue a debounced resize intent. RESIZE is emitted only after the latest size is accepted. */
  public requestResize(width: number, height: number): void {
    if (this._isDestroyed) return
    if (width !== this._terminalWidth || height !== this._terminalHeight) this.pendingResizeSawDifferentSize = true
    this.pendingNativeResize = { width, height }

    if (this.resizeTimeoutId !== null) {
      this.clock.clearTimeout(this.resizeTimeoutId)
      this.resizeTimeoutId = null
    }

    if (this._splitHeight > 0) {
      this.applyPendingNativeResize()
      return
    }

    this.resizeTimeoutId = this.clock.setTimeout(() => {
      this.resizeTimeoutId = null
      this.applyPendingNativeResize()
    }, this.resizeDebounceDelay)
  }

  private applyPendingNativeResize(): void {
    const resize = this.pendingNativeResize
    if (
      !resize ||
      this._isDestroyed ||
      this.rendering ||
      this.resizeTimeoutId !== null ||
      this.nativeResizeWait ||
      this.nativeTerminalTransition ||
      this._controlState === RendererControlState.EXPLICIT_SUSPENDED
    )
      return
    if (this.externalOutputQueue.size > 0 && !this.isSplitCursorSeedFrameBlocked()) {
      this.requestRender()
      return
    }
    try {
      this.processResize(resize.width, resize.height, this.pendingResizeSawDifferentSize)
      if (this.pendingNativeResize === resize) {
        this.pendingNativeResize = null
        this.pendingResizeSawDifferentSize = false
      }
    } catch (error) {
      if (error instanceof NativeError && error.status === NativeStatus.InvalidPhase) return
      if (error instanceof NativeError && error.status === NativeStatus.OutputBusy) {
        // One wait per blocked resize. New terminal sizes replace the retained
        // intent; frame finalization or resume handles an active renderer turn.
        const wait = this.nativeSession.idle()
        this.nativeResizeWait = wait
        void wait.then(
          () => {
            this.nativeResizeWait = null
            this.applyPendingNativeResize()
            this.resolveIdleIfNeeded()
          },
          (error) => {
            this.nativeResizeWait = null
            this.pendingNativeResize = null
            if (!this._isDestroyed) this.handleError(error)
            this.resolveIdleIfNeeded()
          },
        )
        return
      }
      if (this.pendingNativeResize === resize) {
        this.pendingNativeResize = null
        this.pendingResizeSawDifferentSize = false
      }
      this.handleError(error)
    }
    this.resolveIdleIfNeeded()
  }

  private pixelResolutionRetry: Promise<void> | null = null

  private queryPixelResolution(retry = true) {
    this.pixelResolutionRequeryPending = true
    if (
      this._isDestroyed ||
      !this._terminalIsSetup ||
      this._controlState === RendererControlState.EXPLICIT_SUSPENDED ||
      this.waitingForPixelResolution ||
      this.unansweredPixelQueries >= PIXEL_QUERIES_MAX ||
      this.pixelResolutionRetry
    )
      return
    try {
      this.nativeSession.control({ kind: "query-pixel-resolution", sentinel: this.replySentinel })
      this.pixelResolutionRequeryPending = false
      this.waitingForPixelResolution = true
      this.unansweredPixelQueries++
      this.admitReplyBatch("pixel")
    } catch (error) {
      if (!(error instanceof NativeError)) throw error
      if (error.status === NativeStatus.InvalidPhase) return
      if (error.status !== NativeStatus.OutputBackpressure && error.status !== NativeStatus.OutputBusy) throw error
      if (!retry) return
      // One coalesced retry after output drains; further pressure retains intent for the next lifecycle query.
      const wait = this.nativeSession.idle()
      this.pixelResolutionRetry = wait
      void wait.then(
        () => {
          this.pixelResolutionRetry = null
          if (!this._isDestroyed && this.pixelResolutionRequeryPending) {
            try {
              this.queryPixelResolution(false)
            } catch (error) {
              this.handleError(error)
            }
          }
        },
        (error) => {
          this.pixelResolutionRetry = null
          if (!this._isDestroyed) this.handleError(error)
        },
      )
    }
  }

  private processResize(width: number, height: number, repaintIfUnchanged = false): void {
    if (width === this._terminalWidth && height === this._terminalHeight) {
      if (repaintIfUnchanged) {
        // The terminal may have cleared or reflowed its cells during the skipped intermediate resize.
        this.forceFullRepaintRequested = true
        this.requestRender()
      }
      return
    }

    // Written before the resize, a held stdout row goes out at the old width.
    if (this.stdoutRow) this.captureStdout("", false)
    const terminalWritable = this._terminalIsSetup && this._controlState !== RendererControlState.EXPLICIT_SUSPENDED
    if (terminalWritable && !this.isSplitCursorSeedFrameBlocked() && this.externalOutputQueue.size > 0) {
      this.pendingNativeResize = { width, height }
      this.requestRender()
      return
    }

    const pendingSplitFooterTransition = this.pendingSplitFooterTransition
    const previousGeometry = calculateRenderGeometry(
      this._screenMode,
      this._terminalWidth,
      this._terminalHeight,
      this._footerHeight,
    )

    // The normal screen behind the alternate screen reflows out of sight.
    if (this._screenMode === "alternate-screen") this.parkedSplitScrollback = false
    const prevWidth = this._terminalWidth
    const previousTerminalHeight = this._terminalHeight
    const visiblePreviousSplitHeight =
      pendingSplitFooterTransition?.sourceHeight ?? previousGeometry.effectiveFooterHeight

    const nextGeometry = calculateRenderGeometry(this._screenMode, width, height, this._footerHeight)
    const splitFooterActive = this._screenMode === "split-footer"
    let clearStart: number | null = null
    if (splitFooterActive && terminalWritable) {
      // Width shrink needs a broader scrub band, including any deferred transition's visible source.
      if (width < prevWidth && visiblePreviousSplitHeight > 0) {
        clearStart = Math.min(
          this.renderOffset + 1,
          Math.max(previousTerminalHeight - visiblePreviousSplitHeight * 2, 1),
        )
      }
      if (pendingSplitFooterTransition !== null) {
        clearStart =
          clearStart === null
            ? pendingSplitFooterTransition.sourceTopLine
            : Math.min(clearStart, pendingSplitFooterTransition.sourceTopLine)
      }
      if (this.syncPendingSplitClear() && height < previousTerminalHeight && visiblePreviousSplitHeight > 0) {
        const shrunk = Math.max(height - visiblePreviousSplitHeight * 2, 1)
        clearStart = clearStart === null ? shrunk : Math.min(clearStart, shrunk)
      }
    }
    if (clearStart === null) this.nativeSession.resize(nextGeometry.renderWidth, nextGeometry.renderHeight)
    else if (this._externalOutputMode === "capture-stdout") {
      this.nativeSession.setScreen(
        this._screenMode === "alternate-screen",
        nextGeometry.renderWidth,
        nextGeometry.renderHeight,
      )
      this.queueSplitClear({ mode: "from-row", row: clearStart })
    } else {
      this.nativeSession.setScreen(
        this._screenMode === "alternate-screen",
        nextGeometry.renderWidth,
        nextGeometry.renderHeight,
        this.lib.encoder.encode(ANSI.moveCursorAndClear(clearStart, 1)),
      )
    }

    this._terminalWidth = width
    this._terminalHeight = height
    this._splitHeight = nextGeometry.effectiveFooterHeight
    this.width = nextGeometry.renderWidth
    this.height = nextGeometry.renderHeight

    this._resolution = null
    this.lib.sessionSetImageResolution(this.nativeSession.context, this.nativeSession.session, 0, 0, 0, 0)

    this.capturedRenderable = undefined

    if (splitFooterActive) {
      this.forceFullRepaintRequested = true
    }

    this.clearPendingSplitFooterTransition()

    if (this._screenMode === "split-footer" && this._externalOutputMode === "capture-stdout") {
      this.syncSplitScrollback()
    } else if (splitFooterActive) {
      this.syncSplitFooterState()
    }

    this._console.resize(this.width, this.height)
    this.root.resize(this.width, this.height)
    this.queryPixelResolution()
    this.emit(CliRenderEvents.RESIZE, this.width, this.height)
    this.requestRender()
  }

  /**
   * Programmatically resize the renderer to new dimensions.
   *
   * Use this for externally-driven resize events — for example, an SSH
   * `window-change` signal or a test harness simulating a terminal resize.
   * When the renderer is attached to `process.stdout`, `SIGWINCH` is handled
   * automatically and callers do not need this method.
   *
   * While the Session presents or paints a frame, the resize waits for that frame like `requestResize`. Later calls
   * join a waiting resize, so sizes apply in order and a return to the current size still repaints everything.
   */
  public resize(width: number, height: number): void {
    if (this._isDestroyed) return
    // An explicit size replaces a debounced requestResize at once.
    if (this.resizeTimeoutId !== null) {
      this.clock.clearTimeout(this.resizeTimeoutId)
      this.resizeTimeoutId = null
    }
    if (this.pendingNativeResize !== null) {
      this.deferResize(width, height)
      return
    }
    try {
      this.processResize(width, height)
    } catch (error) {
      if (
        !(error instanceof NativeError) ||
        (error.status !== NativeStatus.OutputBusy && error.status !== NativeStatus.FrameBusy)
      ) {
        throw error
      }
      this.deferResize(width, height)
    }
  }

  // Frame end, output idle, or the debounce timer applies the latest deferred size.
  private deferResize(width: number, height: number): void {
    if (width !== this._terminalWidth || height !== this._terminalHeight) this.pendingResizeSawDifferentSize = true
    this.pendingNativeResize = { width, height }
    this.applyPendingNativeResize()
  }

  public setBackgroundColor(color: ColorInput): void {
    this.backgroundColor = RGBA.clone(parseColor(color))
    this.requestRender()
  }

  public get selectionBg(): RGBA | undefined {
    return this._selectionBg
  }

  public get selectionFg(): RGBA | undefined {
    return this._selectionFg
  }

  /** Sets the selection colours of renderables that set none of their own; `undefined` restores the inverted cells. */
  public setSelectionColors(bg: ColorInput | undefined, fg: ColorInput | undefined): void {
    this._selectionBg = bg === undefined ? undefined : RGBA.clone(parseColor(bg))
    this._selectionFg = fg === undefined ? undefined : RGBA.clone(parseColor(fg))
    if (!this._isDestroyed)
      this.lib.contextSetSelectionColors(this.nativeSession.context, this._selectionBg, this._selectionFg)
    this.requestRender()
  }

  public toggleDebugOverlay(): void {
    const willBeEnabled = !this.debugOverlay.enabled
    this.configureDebugOverlay({ enabled: willBeEnabled })

    if (willBeEnabled && !this.memorySnapshotInterval) {
      this.memorySnapshotInterval = 3000
      this.startMemorySnapshotTimer()
      this.automaticMemorySnapshot = true
    } else if (!willBeEnabled && this.automaticMemorySnapshot) {
      this.stopMemorySnapshotTimer()
      this.memorySnapshotInterval = 0
      this.automaticMemorySnapshot = false
    }

    this.emit(CliRenderEvents.DEBUG_OVERLAY_TOGGLE, this.debugOverlay.enabled)
  }

  public configureDebugOverlay(options: { enabled?: boolean; corner?: DebugOverlayCorner }): void {
    const enabled = options.enabled ?? this.debugOverlay.enabled
    const corner = options.corner ?? this.debugOverlay.corner
    this.lib.sessionSetDebugOverlay(this.nativeSession.context, this.nativeSession.session, enabled, corner)
    this.debugOverlay.enabled = enabled
    this.debugOverlay.corner = corner
    this.requestRender()
  }

  public setTerminalTitle(title: string): void {
    this.nativeSession.control({ kind: "title", title })
  }

  /**
   * Reset the terminal background color to its default via OSC 111.
   * Called automatically by destroy() and suspend(), but exposed for
   * consumers that need explicit control (e.g. before SIGTSTP).
   */
  public resetTerminalBgColor(): void {
    this.nativeSession.control({ kind: "reset-background" })
  }

  public copyToClipboardOSC52(text: string, target?: ClipboardTarget): boolean {
    if (!this.isOsc52Supported()) return false
    return this.nativeSession.writeClipboard(target ?? ClipboardTarget.Clipboard, this.lib.encoder.encode(text))
  }

  public clearClipboardOSC52(target?: ClipboardTarget): boolean {
    return this.nativeSession.writeClipboard(target ?? ClipboardTarget.Clipboard, new Uint8Array(0))
  }

  public isOsc52Supported(): boolean {
    return this.nativeSession.getCapabilities().osc52_support !== "unsupported"
  }

  public dumpHitGrid(): void {
    this.lib.sessionDumpHitGrid(this.nativeSession.context, this.nativeSession.session)
  }

  public getLinkIdAt(x: number, y: number): number {
    if (
      this._isDestroyed ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x > 0x7fff_ffff ||
      y > 0x7fff_ffff
    ) {
      return 0
    }
    // A storage lease rejects while the encoded frame is still draining. Current
    // cells are already synced, so link lookup must not wait on that lease.
    return this.lib.sessionGetLinkId(this.nativeSession.context, this.nativeSession.session, x, y)
  }

  public getLinkAt(x: number, y: number): string | null {
    const linkId = this.getLinkIdAt(x, y)
    return linkId === 0 ? null : this.lib.contextGetLinkUrl(this.nativeSession.context, linkId) || null
  }

  public static setCursorPosition(renderer: CliRenderer, x: number, y: number, visible: boolean = true): void {
    renderer.setCursorPosition(x, y, visible)
  }

  public static setCursorStyle(renderer: CliRenderer, options: CursorStyleOptions): void {
    renderer.setCursorStyle(options)
  }

  public static setCursorColor(renderer: CliRenderer, color: RGBA): void {
    renderer.setCursorColor(color)
  }

  public setCursorPosition(x: number, y: number, visible: boolean = true): void {
    this.lib.sessionSetCursor(this.nativeSession.context, this.nativeSession.session, { position: { x, y, visible } })
  }

  public setCursorStyle(options: CursorStyleOptions): void {
    this.lib.sessionSetCursor(this.nativeSession.context, this.nativeSession.session, options)
    if (options.cursor !== undefined) {
      this._currentMousePointerStyle = options.cursor
    }
  }

  public setCursorColor(color: RGBA): void {
    this.lib.sessionSetCursor(this.nativeSession.context, this.nativeSession.session, { color })
  }

  public getCursorState() {
    return this.lib.sceneGetCursorState(this.nativeSession.context, this.nativeSession.session)
  }

  public addPostProcessFn(processFn: (buffer: OptimizedBuffer, deltaTime: number) => void): void {
    this.postProcessFns.push(processFn)
  }

  public removePostProcessFn(processFn: (buffer: OptimizedBuffer, deltaTime: number) => void): void {
    this.postProcessFns = this.postProcessFns.filter((fn) => fn !== processFn)
  }

  public clearPostProcessFns(): void {
    this.postProcessFns = []
  }

  public setFrameCallback(callback: (deltaTime: number) => Promise<void>): void {
    this.frameCallbacks.push(callback)
  }

  public hasFrameCallback(callback: (deltaTime: number) => Promise<void>): boolean {
    return this.frameCallbacks.includes(callback)
  }

  public removeFrameCallback(callback: (deltaTime: number) => Promise<void>): void {
    this.frameCallbacks = this.frameCallbacks.filter((cb) => cb !== callback)
  }

  public clearFrameCallbacks(): void {
    this.frameCallbacks = []
  }

  private get canRender(): boolean {
    return !this._isDestroyed && !this.nativeSession.error && !this.nativeSession.disposed
  }

  public requestAnimationFrame(callback: FrameRequestCallback): number {
    if (!this.canRender) return -1
    const id = CliRenderer.animationFrameId++
    this.animationRequest.set(id, callback)
    this.requestLive()
    return id
  }

  public cancelAnimationFrame(handle: number): void {
    if (this.animationRequest.delete(handle)) this.dropLive()
  }

  /** Calls `callback` `fps` times a second on a clock that all subscribers share. Due times are multiples of
   * 1000 / fps, so equal rates tick together; one timer requests a frame at the earliest due time, and every frame,
   * whatever its cause, runs each tick that is due within its tolerance. Returns the unsubscribe function. */
  public onAnimationTick(fps: number, callback: AnimationTickCallback, options: AnimationTickOptions = {}): () => void {
    const interval = 1000 / fps
    const { tolerance } = options
    if (!(interval > 0 && interval < Infinity)) throw new RangeError(`fps must be positive and finite, got ${fps}`)
    if (tolerance !== undefined && !(tolerance >= 0 && tolerance < interval)) {
      throw new RangeError(`tolerance must be at least 0 and below the interval (${interval} ms), got ${tolerance}`)
    }
    if (this._isDestroyed) return () => {}
    const now = this.clock.now()
    // The default tolerance is half the interval: 500 in window units.
    const window = Math.max(tolerance === undefined ? 500 : tolerance * fps, ANIMATION_TIMER_SLACK_MS * fps)
    // The first due time is the first one out of reach, so a new subscriber never ticks in the frame it joins.
    const ticker = { fps, window, next: Math.floor((now * fps + window) / 1000) + 1, last: now, callback }
    this.animationTickers.add(ticker)
    this.scheduleAnimationTick()
    return () => {
      if (this.animationTickers.delete(ticker)) this.scheduleAnimationTick()
    }
  }

  // An app-level timer like any other, not scheduled work: idle() resolves between ticks. The fastest subscribers
  // request frames at their due times; slower ones only at the end of their window, so they share those frames.
  private scheduleAnimationTick(): void {
    if (this.animationTimer !== null) this.clock.clearTimeout(this.animationTimer)
    this.animationTimer = null
    let fastest = 0
    for (const ticker of this.animationTickers) fastest = Math.max(fastest, ticker.fps)
    let due = Infinity
    for (const ticker of this.animationTickers) {
      const late = ticker.fps === fastest ? 0 : ticker.window
      due = Math.min(due, (ticker.next * 1000 + late) / ticker.fps)
    }
    if (due === Infinity) return
    this.animationTimer = this.clock.setTimeout(
      () => {
        this.animationTimer = null
        this.requestRender()
      },
      Math.max(0, due - this.clock.now()),
    )
  }

  private runAnimationTicks(time: number): void {
    if (this.animationTickers.size === 0) return
    for (const ticker of this.animationTickers) {
      const reach = Math.floor((time * ticker.fps + ticker.window) / 1000)
      if (reach < ticker.next) continue
      const ticks = reach + 1 - ticker.next
      const deltaTime = Math.max(0, time - ticker.last)
      ticker.next = reach + 1
      ticker.last = time
      try {
        ticker.callback(deltaTime, ticks, time)
      } catch (error) {
        console.error("Error in animation tick callback:", error)
      }
    }
    this.scheduleAnimationTick()
  }

  private yieldFrame(): Promise<void> {
    if (!this.canRender) return Promise.resolve()
    return new Promise((resolve) => {
      const finish = () => {
        this.cancelFrameContinuation = null
        resolve()
      }
      const cancel = this.nativeSession.scheduler.schedule(finish)
      this.cancelFrameContinuation = () => {
        cancel()
        finish()
      }
    })
  }

  private queueFrame(): void {
    if (this.cancelReadyFrame || this._isDestroyed) return
    if (!this.canRender) {
      this.destroy()
      return
    }
    this.cancelReadyFrame = this.nativeSession.scheduler.schedule(() => {
      this.cancelReadyFrame = null
      void this.loop()
    })
  }

  public requestLive(): void {
    if (!this.canRender) return
    this.liveRequestCounter++

    if (this._controlState === RendererControlState.IDLE && this.liveRequestCounter > 0) {
      this._controlState = RendererControlState.AUTO_STARTED
      this.internalStart()
    } else if (
      this._controlState === RendererControlState.EXPLICIT_SUSPENDED &&
      this._previousControlState === RendererControlState.IDLE
    ) {
      this._previousControlState = RendererControlState.AUTO_STARTED
    }
  }

  public dropLive(): void {
    if (this.liveRequestCounter === 0) return
    this.liveRequestCounter--

    if (
      this.liveRequestCounter === 0 &&
      this._controlState === RendererControlState.EXPLICIT_SUSPENDED &&
      this._previousControlState === RendererControlState.AUTO_STARTED
    ) {
      this._previousControlState = RendererControlState.IDLE
    }

    if (this._controlState === RendererControlState.AUTO_STARTED && this.liveRequestCounter === 0) {
      this._controlState = RendererControlState.IDLE
      // Return to demand-driven mode without cancelling coalesced tree/output updates.
      this._isRunning = false
      this.resolveIdleIfNeeded()
    }
  }

  public start(): void {
    this._controlState = RendererControlState.EXPLICIT_STARTED
    this.internalStart()
  }

  public auto(): void {
    this._controlState = this._isRunning ? RendererControlState.AUTO_STARTED : RendererControlState.IDLE
  }

  private internalStart(): void {
    if (!this._isRunning && !this._isDestroyed) {
      this._isRunning = true
      this.cancelReadyFrame?.()
      this.cancelReadyFrame = null
      this.clearFrameTimer()

      if (this.memorySnapshotInterval > 0) {
        this.startMemorySnapshotTimer()
      }

      this.startRenderLoop()
    }
  }

  public pause(): void {
    this._controlState = RendererControlState.EXPLICIT_PAUSED
    this.ordinaryFrameWaitControlState = null
    this.halt(false)
  }

  public suspend(): Promise<void> {
    if (this.nativeSplitFlush) return this.nativeTerminalTransition!
    if (!this._terminalIsSetup || this.nativeTerminalTransition) {
      throw new Error("Native scene suspension requires completed terminal setup and no pending transition")
    }
    this.flushStdoutDecoder()
    const { context, session } = this.nativeSession
    const restored = this.lib.sessionGetTerminalState(context, session) === NativeSessionTerminalPhase.Suspended
    const pendingClear = this.syncPendingSplitClear()
    const flushNativeSplit = this.externalOutputQueue.size > 0 || this.pendingNativeReplay || pendingClear
    if (flushNativeSplit) this.lib.getYogaHost().assertMutable()
    let nativeTransition: Promise<void>
    if (flushNativeSplit) {
      const count = this.externalOutputQueue.size
      // Publish the finite drain before listeners can reenter; native work starts after scopes unwind.
      this.nativeSplitFlush = Promise.resolve().then(() => this.flushNativeSplitOutput(count))
      nativeTransition = (async () => {
        try {
          await this.nativeSplitFlush
          if (this._isDestroyed) throw new Error("Native scene suspension interrupted by renderer destruction")
          return this.nativeSession.suspend()
        } finally {
          this.nativeSplitFlush = null
        }
      })()
    } else {
      nativeTransition = this.nativeSession.suspend()
    }
    // Leave raw mode as the suspend settles, before resume(); after destroy() the close leaves it after restoration.
    // Suspending a suspended Session writes nothing, and the input since then belongs to the next program.
    // Until then an exit signal destroys, so the close restores the terminal; after it, the next program owns signals.
    const settled = nativeTransition.finally(() => {
      this.removeExitListeners()
      if (!this._isDestroyed && !restored) this.leaveRawMode(true)
    })
    nativeTransition = this.trackNativeTerminalTransition(settled)
    if (this._controlState !== RendererControlState.EXPLICIT_SUSPENDED) {
      // A failed native split drain leaves the host suspended until the caller retries.
      this._previousControlState = this._controlState
      this._suspendedMouseEnabled = this._useMouse
    }

    this._controlState = RendererControlState.EXPLICIT_SUSPENDED
    this._cancelPaletteDetection?.(new Error("Cannot detect palette while renderer is suspended"))
    this.resolveXtVersionWaiters()
    this.halt(false)

    this.clearSplitStartupCursorSeed()

    this.disableMouse()
    for (const batch of [...this.replyBatches]) {
      if (batch.backstop !== null) this.clock.clearTimeout(batch.backstop)
      batch.backstop = null
      batch.excused = true
    }
    this.pauseStdinParser(false)
    this.stdin.removeListener("data", this.stdinListener)
    this.stopTerminalKeepAlive()

    this.themeModeState?.cancelRefresh()

    this.stdin.pause()
    return nativeTransition
  }

  public resume(): Promise<void> {
    if (
      !this._terminalIsSetup ||
      this._isDestroyed ||
      this.nativeTerminalTransition ||
      this._controlState !== RendererControlState.EXPLICIT_SUSPENDED
    ) {
      throw new Error("Native scene resume requires completed suspension")
    }
    // A stopped process gets no SIGWINCH (its shell owns the terminal, and `fg` sends only SIGCONT), and the runtime's
    // stdout size stays stale until refreshed. Native resume reserves main-screen rows for the renderer's height, so a
    // new terminal size, or else a size requested while suspended, applies first.
    const stdout = this.stdout as NodeJS.WriteStream & { _refreshSize?: () => void }
    // A piped stdout has no size of its own; the renderer's stands in for the size before the stop.
    const { columns = this._terminalWidth, rows = this._terminalHeight } = stdout
    if (this._usesProcessStdout) stdout._refreshSize?.()
    const now = terminalSize(stdout)
    const resized = now.columns > 0 && now.rows > 0 && (now.columns !== columns || now.rows !== rows)
    const size = resized ? { width: now.columns, height: now.rows } : this.pendingNativeResize
    this.pendingNativeResize = null
    this.pendingResizeSawDifferentSize = false
    try {
      if (size) this.resize(size.width, size.height)
    } catch (error) {
      // As for a live resize: a size the Session rejects is reported and dropped.
      this.handleError(error)
    }
    if (this.pendingSplitFooterTransition) {
      // Terminal setup requires clean native split state; retain the deferred work on the host.
      this.lib.sessionSplitControl(this.nativeSession.context, this.nativeSession.session, {
        kind: "clear-transition",
      })
    }
    // Raw mode is on before the Session writes the bytes that turn mouse reports back on.
    try {
      this.stdin.setRawMode?.(true)
    } catch (error) {
      return Promise.reject(error)
    }
    this.addExitListeners()
    const resumed = this.trackNativeTerminalTransition(this.nativeSession.resume(), () => {
      if (this._isDestroyed) return
      if (this.pendingSplitFooterTransition) this.setPendingSplitFooterTransition(this.pendingSplitFooterTransition)
      this.finishResume()
    }).then(() => {
      if (
        !this._isDestroyed &&
        (this.shouldSyncNativePaletteState() || this.listenerCount(CliRenderEvents.PALETTE) > 0)
      ) {
        this.clearPaletteCache()
        this.refreshPalette()
      }
    })
    void resumed.catch(() => {})
    return resumed
  }

  // The parser stops input time, so stale bytes drained on resume can complete a unit (docs §11.5).
  private pauseStdinParser(resuming: boolean): void {
    if (resuming) this.stdinParser?.resume()
    else this.stdinParser?.suspend()
  }

  private finishResume(): void {
    let drained: Buffer | string | null
    while ((drained = this.stdin.read()) !== null) this.stdinListener(drained)
    // A unit still pending is stale: resume keeps what it keeps without these batches (main's suspension) and
    // drops the rest. The batches then hold again for replies that come after resume.
    this.updateStdinParserProtocolContext(
      {
        privateCapabilityRepliesActive: false,
        explicitWidthCprActive: false,
        replySentinelActive: false,
      },
      true,
    )
    this.pauseStdinParser(true)
    this.stdin.on("data", this.stdinListener)
    this.stdin.resume()
    this.startTerminalKeepAlive()

    this._useMouse = this._suspendedMouseEnabled

    if (this._screenMode === "split-footer" && this._splitHeight > 0) {
      this.syncSplitFooterState()
    }

    this.forceFullRepaintRequested = true
    this.startKittyTransportPolling()
    this.nativeSession.startKittyFileProbe()
    if (this.programResume) this.nativeSession.setProgramResume(this.programResumeToken(), this.programResume)
    this._controlState = this._previousControlState
    // Replies to batches written before suspension may still come; their batches keep their holds for one backstop.
    for (const batch of this.replyBatches) this.armReplyBackstop(batch)
    this.syncReplyContext(false)
    if (this.pixelResolutionRequeryPending) this.queryPixelResolution()

    if (
      this._previousControlState === RendererControlState.AUTO_STARTED ||
      this._previousControlState === RendererControlState.EXPLICIT_STARTED
    ) {
      this.internalStart()
    } else {
      this.requestRender()
    }
  }

  public stop(): void {
    this._controlState = RendererControlState.EXPLICIT_STOPPED
    this.ordinaryFrameWaitControlState = null
    this.halt(true)
  }

  // Pause, stop, and suspend drop queued frames; stopping a running loop also ends its memory snapshots.
  private halt(stopSnapshots: boolean): void {
    if (stopSnapshots && this._isRunning) this.stopMemorySnapshotTimer()
    this._isRunning = false
    this.immediateRerenderRequested = false
    this.cancelReadyFrame?.()
    this.cancelReadyFrame = null
    this.clearFrameTimer()
    if (!this.rendering) this.resolveIdleIfNeeded()
  }

  public destroy(): void {
    if (this._isDestroyed) return
    this.lib.getYogaHost().assertMutable()
    this._isDestroyed = true
    this._destroyPending = true
    this._palettePublishGeneration++

    this._cancelPaletteDetection?.(new Error("Cannot detect palette after renderer destruction"))

    const splitFlush = this.nativeSplitFlush
    const terminalTransition = this.nativeTerminalTransition
    // Scene hooks run between native calls with no borrowed pointers. Storage
    // scopes still unwind before this microtask releases the Context.
    queueMicrotask(async () => {
      try {
        if (
          splitFlush ||
          this.externalOutputQueue.size > 0 ||
          this.pendingNativeReplay ||
          this.syncPendingSplitClear()
        ) {
          this.nativeSession.armCloseTimeout()
          if (splitFlush) await splitFlush
          else if (terminalTransition) await terminalTransition
          if (this.syncPendingSplitClear() || this.externalOutputQueue.size > 0 || this.pendingNativeReplay) {
            await this.flushNativeSplitOutput()
          }
        }
        void this.nativeSession.close()
      } catch (error) {
        this.externalOutputQueue.clear()
        // A late close stops the flush and still restores (#1875).
        if (!this.nativeSession.isCloseInterruption(error)) {
          this.nativeSession.dispose()
          console.error("Native split output cancelled during close:", error)
        }
      }
    })
    // A refused writer wakes after the queued rows and the terminal restore, when stdout is no longer captured.
    const drain = () => this.externalOutputQueue.takeDrain(true) && this.stdout.emit("drain")
    void this.nativeClosed.then(drain, drain)
    this.finalizeDestroy()
  }

  private cleanupBeforeDestroy(): void {
    if (this._destroyCleanupPrepared) return
    this._destroyCleanupPrepared = true
    if (this.kittyTransportTimer !== null) {
      this.clock.clearInterval(this.kittyTransportTimer)
      this.kittyTransportTimer = null
      if (!this.nativeSession.disposed && !this.nativeSession.error) this.nativeSession.cancelKittyImageTransport(false)
    }
    this.pendingNativeResize = null
    this.cancelReadyFrame?.()
    this.cancelReadyFrame = null
    this.cancelFrameContinuation?.()
    this.animationRequest.clear()
    this.frameCallbacks = []
    this.liveRequestCounter = 0
    this.animationTickers.clear()
    this.scheduleAnimationTick()
    this.immediateRerenderRequested = false

    if (this._usesProcessStdout) {
      this.removeCleanupListener(process, "SIGWINCH", this.sigwinchHandler)
    }
    this.removeCleanupListener(process, "uncaughtException", this.handleError)
    this.removeCleanupListener(process, "unhandledRejection", this.handleError)
    this.removeCleanupListener(process, "warning", this.warningHandler)
    this.removeExitListeners()

    if (this.resizeTimeoutId !== null) {
      this.clock.clearTimeout(this.resizeTimeoutId)
      this.resizeTimeoutId = null
    }

    for (const batch of this.replyBatches) {
      if (batch.backstop !== null) this.clock.clearTimeout(batch.backstop)
    }
    this.replyBatches = []

    this.clearSplitStartupCursorSeed()

    if (this.memorySnapshotTimer) {
      this.clock.clearInterval(this.memorySnapshotTimer)
      this.memorySnapshotTimer = null
    }

    this.clearFrameTimer()

    this.themeModeState?.cancelRefresh()

    this._isRunning = false
    this.waitingForPixelResolution = false
    this.pixelResolutionRequeryPending = false
    try {
      this.syncReplyContext(true)
    } catch (error) {
      // Draining can run a user input handler. Reset its pending input, but do
      // not let that failure strand the remaining teardown or its completion.
      this.handleStdinParserFailure(error)
    }
    this._useMouse = false
    this.capturedRenderable = undefined

    this.removeCleanupListener(this.stdin, "data", this.stdinListener)
    this.stopTerminalKeepAlive()
    try {
      this.stdin.pause()
    } catch (e) {
      console.error("Error pausing stdin during destroy:", e)
    }

    this.flushStdoutDecoder()
    this.externalOutputMode = "passthrough"
  }

  private finalizeDestroy(): void {
    if (this._destroyFinalized) return
    if (this.root?._deferUntilCleanupComplete(() => this.finalizeDestroy())) {
      this.cleanupBeforeDestroy()
      return
    }

    this._destroyFinalized = true
    this._destroyPending = false

    this.cleanupBeforeDestroy()

    // Clean up palette detector
    if (this._paletteDetector) {
      this._paletteDetector.cleanup()
      this._paletteDetector = null
    }
    this._paletteCache.clear()
    this._paletteDetectionPromise = null
    this._paletteDetectionSize = 0
    this._paletteDetectionGeneration = 0
    this._nativePaletteSignature = null
    this._emittedPaletteSignature = null
    this._paletteEpoch = 0
    this.resolveXtVersionWaiters()

    this.themeModeState?.dispose()

    for (const destroy of this.detachedSurfaces) {
      try {
        destroy()
      } catch (error) {
        console.error("Error destroying detached surface:", error)
      }
    }
    try {
      this.emit(CliRenderEvents.DESTROY)
    } catch (error) {
      console.error("Error in native scene destroy listener:", error)
    } finally {
      try {
        destroyTimelineEngine(this)
      } catch (error) {
        console.error("Error releasing timeline engine:", error)
      }
    }

    try {
      this.root?.destroyRecursively()
    } catch (e) {
      console.error("Error destroying root renderable:", e instanceof Error ? e.stack : String(e))
    }

    this.stdinParser?.destroy()
    this.stdinParser = null
    this.oscSubscribers.clear()
    try {
      this._console?.destroy()
    } catch (error) {
      console.error("Error destroying console:", error)
    }

    try {
      this.nativeScene.destroy()
    } catch (error) {
      console.error("Error destroying native scene:", error)
    }

    this._externalOutputMode = "passthrough"
    this.pendingExternalOutputMode = null
    this.stdout.write = this.realStdoutWrite

    // A suspend that has not settled has not flushed, so the close flushes after restoration.
    const discardInput =
      this._terminalIsSetup &&
      (this._controlState !== RendererControlState.EXPLICIT_SUSPENDED || this.nativeTerminalTransition !== null)
    if (discardInput) {
      const bufferedInput = this.stdin.readableLength
      if (bufferedInput > 0) this.stdin.read(bufferedInput)
    }
    // The kernel queue is flushed after the Session writes restoration, which stops mouse reports.
    this.flushTerminalInputOnClose = discardInput && this.stdin === process.stdin
    rendererTracker.renderers.delete(this)
    if (rendererTracker.renderers.size === 0) {
      void destroyTreeSitterClient().catch((error) => {
        console.error("Failed to destroy tree-sitter client:", error)
      })
    }

    if (this._onDestroy) {
      try {
        this._onDestroy()
      } catch (e) {
        console.error("Error in onDestroy callback:", e instanceof Error ? e.stack : String(e))
      }
    }

    // Resolve any pending idle() calls
    this.nativeDestroyWait?.resolve()
    this.resolveIdleIfNeeded()
  }

  // Leave raw mode only after restoration stops mouse reports, so a cooked tty cannot echo them. The flush drops the
  // reports the terminal sent before, so the next program does not read them.
  private leaveRawMode(flushInput = false): void {
    try {
      this.stdin.setRawMode?.(false)
    } catch (e) {
      // A terminal that hung up fails with EIO: Node says "setRawMode EIO", Bun "setRawMode failed with errno: 5".
      if (!/\b(EIO|errno: 5)$/.test(String(e))) console.error("Error disabling raw mode:", e)
    }
    if (flushInput && this.stdin === process.stdin) this.lib.terminalFlushInput()
  }

  private releaseStreamLease(): void {
    if (!this._streamLeaseAcquired) return
    if (rendererTracker.streamOwners.get(this.stdin) === this) rendererTracker.streamOwners.delete(this.stdin)
    if (rendererTracker.streamOwners.get(this.stdout) === this) rendererTracker.streamOwners.delete(this.stdout)
    this._streamLeaseAcquired = false
  }

  private startRenderLoop(): void {
    if (!this._isRunning) return

    this.lastTime = this.normalizeClockTime(this.clock.now(), 0)
    this.frameCount = 0
    this.lastFpsTime = this.lastTime
    this.currentFps = 0
    this.renderStats.fps = 0

    // Starting continuous mode must not bypass an existing output-idle retry. Keep
    // _isRunning true, but let the idle callback schedule the first loop once the
    // Session is ready; a successful frame will then resume the normal cadence.
    if (this.outputIdleRenderScheduled) return

    this.queueFrame()
  }

  private async loop(waitForActive = false): Promise<void> {
    if (this.rendering) {
      if (!waitForActive) return
      this.renderingCompletion ??= Promise.withResolvers<void>()
      return this.renderingCompletion.promise
    }
    if (this._isDestroyed) return
    this.cancelReadyFrame?.()
    this.cancelReadyFrame = null
    this.clearFrameTimer()
    this.rendering = true
    this.ordinaryFrameWaitControlState = this._controlState
    let renderFailed = false
    try {
      if (!this.canRender) return
      if (this.nativeTerminalTransition && !(await this.waitForTerminalTransition())) return
      if (
        !this.canRender ||
        this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED ||
        this.isSplitCursorSeedFrameBlocked()
      )
        return
      // Bump before any work so all callers this iteration see the new id.
      this._frameId++

      const now = this.normalizeClockTime(this.clock.now(), this.lastTime)
      const elapsed = this.getElapsedMs(now, this.lastTime)

      const deltaTime = elapsed
      this.lastTime = now

      this.renderStats.frameCount++
      const overallStart = performance.now()

      // The paint below draws what tick callbacks change, so their requests need no extra frame.
      const requestedBeforeTicks = this.immediateRerenderRequested
      this.runAnimationTicks(now)
      this.immediateRerenderRequested = requestedBeforeTicks

      const animationFrameEnd = CliRenderer.animationFrameId
      const animationRequestStart = performance.now()
      for (const [id, callback] of this.animationRequest) {
        if (id >= animationFrameEnd) break
        if (!this.canRender || this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED) break
        this.animationRequest.delete(id)
        try {
          callback(deltaTime)
        } finally {
          this.dropLive()
        }
        await this.yieldFrame()
      }
      const animationRequestEnd = performance.now()
      const animationRequestTime = animationRequestEnd - animationRequestStart

      const start = performance.now()
      const frameCallbacks = this.frameCallbacks
      const callbackCount = frameCallbacks.length
      for (let index = 0; index < callbackCount; index++) {
        if (!this.canRender || this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED) break
        const frameCallback = frameCallbacks[index]
        if (this.frameCallbacks !== frameCallbacks && !this.frameCallbacks.includes(frameCallback)) continue
        try {
          await frameCallback(deltaTime)
        } catch (error) {
          console.error("Error in frame callback:", error)
        }
        await this.yieldFrame()
      }
      const end = performance.now()
      this.renderStats.frameCallbackTime = end - start

      // Callbacks can start terminal setup; a frame step is invalid until it settles.
      if (this.nativeTerminalTransition && !(await this.waitForTerminalTransition())) return
      if (!this.canRender || this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED) return
      // A held stdout row goes out with this frame. The paint below draws what its listeners change; a row they
      // write is held for the next frame.
      const requestedBeforeRow = this.immediateRerenderRequested
      if (this.stdoutRow) this.captureStdout("", false)
      this.immediateRerenderRequested = requestedBeforeRow || this.stdoutRow !== ""
      const sceneStart = performance.now()
      const requestedBeforeScene = this.immediateRerenderRequested
      try {
        this.nativeScene.paint(deltaTime, () => ({
          background: this.backgroundColor,
          useMouse: this._useMouse,
          excludedHitNum: 0,
        }))
      } catch (error) {
        // Failed feedback must not schedule its own retry. The error handler can request one explicitly.
        this.immediateRerenderRequested = requestedBeforeScene
        throw error
      } finally {
        this._lastSceneTimeMs = performance.now() - sceneStart
      }

      if (
        this._isDestroyed ||
        this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED ||
        !this.nativeScene.frame
      )
        return

      for (const postProcessFn of this.postProcessFns) {
        if (!this.canRender) break
        this.nextRenderBuffer._withNativePaint(() => postProcessFn(this.nextRenderBuffer, deltaTime))
      }

      if (this.canRender) this._console.renderToBuffer(this.nextRenderBuffer)

      // If destroy() was requested during this frame, skip native work and scheduling.
      if (this.canRender && !this.nativeSplitFlush) {
        const nativeStatus = await this.presentNativeScene()
        if (!this.canRender || this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED) return
        if (nativeStatus === "rendered") this.frameCount++
        if (this.getElapsedMs(now, this.lastFpsTime) >= 1000) {
          this.currentFps = this.frameCount
          this.frameCount = 0
          this.lastFpsTime = now
        }
        this.renderStats.fps = this.currentFps

        if (nativeStatus === "rendered") {
          // The presented frame's hits may have moved under the pointer.
          if (this._useMouse) {
            this.recheckHoverState()
          }
          if (!this.canRender) return

          const overallFrameTime = performance.now() - overallStart

          // TODO: Add animationRequestTime to stats
          this.lib.sessionUpdateStats(
            this.nativeSession.context,
            this.nativeSession.session,
            overallFrameTime,
            this.renderStats.fps,
            this.renderStats.frameCallbackTime,
          )

          if (this.listenerCount(CliRenderEvents.FRAME) > 0) {
            this.emit(CliRenderEvents.FRAME, {
              frameId: this.frameId,
            })
          }
          if (!this.canRender) return

          if (this.gatherStats) {
            this.collectStatSample(overallFrameTime)
          }

          if (this._isRunning || this.immediateRerenderRequested) {
            const immediate = this.immediateRerenderRequested
            const targetFrameTime = immediate ? this.minTargetFrameTime : this.targetFrameTime
            const remaining = targetFrameTime - this.getElapsedMs(this.normalizeClockTime(this.clock.now(), now), now)
            this.immediateRerenderRequested = false
            if (immediate && remaining <= 0) {
              // Hooks request renders during the frame. When that frame is already due, the ready
              // scheduler runs it on the next host turn instead of waiting for a timer.
              this.queueFrame()
            } else {
              this.scheduleFrame(Math.max(1, remaining))
            }
          } else {
            this.clearFrameTimer()
          }
        } else if (nativeStatus === "dropped" && (this._isRunning || this.immediateRerenderRequested)) {
          // The native renderer does not encode a dropped frame again until its content changes.
          const immediate = this.immediateRerenderRequested
          this.immediateRerenderRequested = false
          this.scheduleFrame(immediate ? this.minTargetFrameTime : this.targetFrameTime)
        } else {
          // Blocked frames resume on a cursor reply/timeout; skipped frames wait for output idle.
          this.immediateRerenderRequested = false
          this.clearFrameTimer()
        }
      }
    } catch (error) {
      renderFailed = true
      // Teardown and a late close abandon in-flight frames, and `closed` reports a Session failure once.
      if (this.canRender && !this.nativeSession.isCloseInterruption(error)) {
        const renderError = error instanceof Error ? error : new Error(String(error))
        const event: CliRendererErrorEvent = { error: renderError, renderable: this.root.takeCurrentRenderable() }
        const handled = this.emit(CliRenderEvents.RENDER_ERROR, event)
        if (!handled) this.handleError(renderError)
      }
    } finally {
      const completion = this.renderingCompletion
      this.renderingCompletion = null
      try {
        this.nativeScene.cancelFrame()
        this.rendering = false
        this.logNativeDiagnostics()
        if (!this.canRender && !this._isDestroyed) this.destroy()
        if (this._destroyPending) {
          this.finalizeDestroy()
        }
        if (renderFailed && (this._isRunning || this.immediateRerenderRequested) && !this._isDestroyed) {
          this.immediateRerenderRequested = false
          this.scheduleRenderTimer()
        }
        // Keep the old dimensions through FRAME publication, even if the output
        // driver completed its presentation and drain in the same turn.
        this.applyPendingNativeModeReported()
        this.applyPendingNativeResize()
        this.resolveIdleIfNeeded()
      } finally {
        completion?.resolve()
      }
    }
  }

  // Native code queues warnings in its Context. Drain them once per frame, outside frame and buffer lease scopes.
  private logNativeDiagnostics(): void {
    if (!this.canRender) return
    try {
      this.lib.logContextDiagnostics(this.nativeSession.context, LogLevel.Warn)
    } catch (error) {
      // A frame that ends inside a native call drains on the next frame.
      if (!(error instanceof NativeError) || error.status !== NativeStatus.ContextBusy) {
        this.handleError(error)
      }
    }
  }

  /** Waits for pending terminal transitions. False when one failed; its tracker already reported it. Callers check
   * `nativeTerminalTransition` first, so a frame without a transition does not yield. */
  private async waitForTerminalTransition(): Promise<boolean> {
    while (this.nativeTerminalTransition) {
      try {
        await this.nativeTerminalTransition
      } catch {
        return false
      }
    }
    return true
  }

  public intermediateRender(): void {
    this.immediateRerenderRequested = true
    this.ordinaryFrameWaitControlState = this._controlState
    this.loop()
  }

  /**
   * After a failed frame: false unless the frame was dropped for its size. A dropped scrollback batch goes again one
   * commit at a time, and a single commit is dropped. Each dropped content is reported once.
   */
  private handleDroppedFrame(commits: readonly QueuedCommit[] | null): boolean {
    const state = this.lib.sessionGetRendererState(this.nativeSession.context, this.nativeSession.session)
    if (state.droppedFrameBytes === 0) return false
    const counted = state.droppedFrames !== this.droppedFrames
    this.droppedFrames = state.droppedFrames
    if (commits && commits.length > 1) {
      this.splitCommitLimit = 1
      return true
    }
    if (!commits?.length) {
      if (!counted && !this.dropRetried) this.requestRender()
      this.dropRetried = true
    }
    if (commits?.length === 1) {
      this.externalOutputQueue.drop(1)
      // The dropped commit no longer sets where queued output ends.
      this.queuedSplitTail = null
      if (this.pendingNativeReplay) this.pendingNativeReplay.remaining -= 1
    }
    if (counted) {
      const event: CliRendererFrameDroppedEvent = {
        bytes: state.droppedFrameBytes,
        limit: Number(this.nativeSession.maxAtomicWriteBytes),
      }
      this.emit(CliRenderEvents.FRAME_DROPPED, event)
    }
    return true
  }

  private async presentNativeScene(): Promise<"rendered" | "retryable-skip" | "failed" | "dropped" | "blocked"> {
    if (this.isSplitCursorSeedFrameBlocked()) return "blocked"
    // A row a post-process hook wrote after paint goes out with this frame too.
    if (this.stdoutRow) this.captureStdout("", false)
    this.syncPendingSplitClear()
    const commits =
      this._splitHeight > 0 && this._externalOutputMode === "capture-stdout"
        ? this.pendingNativeReplay?.remaining === 0
          ? []
          : this.externalOutputQueue.batch(
              Math.min(this.splitCommitLimit, this.pendingNativeReplay?.remaining ?? Infinity),
              this.splitWriterLimit,
            )
        : null
    const split =
      commits === null
        ? null
        : this.nativeScene.commitSplit(
            commits.map((commit) => ({ ...commit, snapshot: commit.nativeSnapshot! })),
            this.getSplitPinnedRenderOffset(),
            this.forceFullRepaintRequested,
          )
    const status = split?.status ?? this.nativeScene.commit(this.forceFullRepaintRequested)
    if (status === NativeSessionRenderStatus.Pending || status === NativeSessionRenderStatus.Presented) {
      if (commits) this.nativeSplitAcceptedCount = commits.length
      this.pendingSplitClear = false
      this.splitWriterLimit = SPLIT_WRITERS_PER_FRAME
    }
    switch (status) {
      case NativeSessionRenderStatus.Pending:
        await this.nativeSession.whenPresented()
        break
      case NativeSessionRenderStatus.Presented:
        break
      case NativeSessionRenderStatus.Skipped:
        this.ordinaryFrameWaitingForOutput = true
        this.scheduleRenderAfterOutputIdle()
        return "retryable-skip"
      case NativeSessionRenderStatus.Failed:
        if (this.handleDroppedFrame(commits)) {
          if (commits?.length) this.requestRender()
          return "dropped"
        }
        console.error("[CliRenderer] Native frame render failed; waiting for the next render request to force repaint")
        return "failed"
      default:
        throw new Error("Unknown native scene presentation status")
    }
    if (this._isDestroyed || this.nativeSplitFlush) return "rendered"
    if (split && commits) {
      this.completeNativeSplitCommits(commits)
      if (this.externalOutputQueue.size > 0) this.requestRender()
      else this.applyPendingExternalOutputModeIfReady()
    }
    this.forceFullRepaintRequested = false
    this.dropRetried = false
    // Image uploads that did not fit this frame go out in the next ones. Such a frame has bytes, so it was pending.
    if (status === NativeSessionRenderStatus.Pending && this.nativeSession.imageUploadsPending) this.requestRender()
    return "rendered"
  }

  private completeNativeSplitCommits(commits: readonly QueuedCommit[], consumeTransition: boolean = true): void {
    if (!this._isDestroyed) {
      this.syncSplitScrollback()
      for (const commit of commits) this.recordSplitCommit(commit)
    }
    this.externalOutputQueue.drop(commits.length)
    if (this.pendingNativeReplay) this.pendingNativeReplay.remaining -= commits.length
    this.splitCommitLimit = nativeConstants.OT_SPLIT_SNAPSHOTS_MAX
    this.nativeSplitAcceptedCount = 0
    if (consumeTransition) this.pendingSplitFooterTransition = null
  }

  private async flushNativeSplitOutput(remaining: number = this.externalOutputQueue.size): Promise<void> {
    const driver = this.nativeSession
    await driver.whenPresented()
    this.nativeScene.cancelFrame()
    if (this.nativeSplitAcceptedCount > 0) {
      remaining -= this.nativeSplitAcceptedCount
      this.completeNativeSplitCommits(this.externalOutputQueue.peek(this.nativeSplitAcceptedCount))
    }
    while (remaining > 0 || this.pendingNativeReplay?.remaining === 0 || this.syncPendingSplitClear()) {
      if (this.pendingNativeReplay?.remaining === 0) {
        try {
          this.applySplitFooterReplayReset(this.pendingNativeReplay.options)
        } catch (error) {
          if (
            !(error instanceof NativeError) ||
            (error.status !== NativeStatus.OutputBackpressure && error.status !== NativeStatus.OutputBusy)
          ) {
            throw error
          }
          await driver.idle()
          continue
        }
      }
      // A collapse during the flush can shorten the queue below the count.
      remaining = Math.min(remaining, this.externalOutputQueue.size)
      if (!this.syncPendingSplitClear() && remaining === 0) break
      const commits =
        remaining === 0
          ? []
          : this.externalOutputQueue.batch(
              Math.min(remaining, this.splitCommitLimit, this.pendingNativeReplay?.remaining ?? Infinity),
              this.splitWriterLimit,
            )
      // A null-frame render also reports PENDING for an earlier frame, which would complete unsent commits.
      if (this.lib.sessionGetRendererState(driver.context, driver.session).framePending) {
        throw new Error("Native split output flush requires no pending frame presentation")
      }
      // Native skips deferred footer transitions during suspended snapshot drains.
      const consumeTransition =
        commits.length > 0 &&
        this.lib.sessionGetTerminalState(driver.context, driver.session) !== NativeSessionTerminalPhase.Suspended
      const result = driver.renderSplit(
        null,
        commits.map((commit) => ({ ...commit, snapshot: commit.nativeSnapshot! })),
        this.getSplitPinnedRenderOffset(),
        false,
      )
      if (result.status === NativeSessionRenderStatus.Failed) {
        if (commits.length === 0 || !this.handleDroppedFrame(commits)) {
          throw new Error("Native split output frame failed")
        }
        if (commits.length === 1) remaining -= 1
        continue
      }
      if (result.status === NativeSessionRenderStatus.Skipped) {
        await driver.idle()
        continue
      }
      this.nativeSplitAcceptedCount = commits.length
      this.pendingSplitClear = false
      this.splitWriterLimit = SPLIT_WRITERS_PER_FRAME
      await driver.whenPresented()
      remaining -= commits.length
      this.completeNativeSplitCommits(commits, consumeTransition)
    }
    if (!this._isDestroyed) this.applyPendingExternalOutputModeIfReady()
  }

  private collectStatSample(frameTime: number): void {
    this.frameTimes.push(frameTime)
    if (this.frameTimes.length > this.maxStatSamples) {
      this.frameTimes.shift()
    }
  }

  public getNativeStats(): NativeRenderStats {
    return this.lib.sceneGetStats(this.nativeSession.context, this.nativeSession.session)
  }

  public getStats(): CliRendererStats {
    const nativeStats = this.getNativeStats()
    const frameTimes = [...this.frameTimes]
    const sum = frameTimes.reduce((acc, time) => acc + time, 0)
    const avg = frameTimes.length ? sum / frameTimes.length : 0
    const min = frameTimes.length ? Math.min(...frameTimes) : 0
    const max = frameTimes.length ? Math.max(...frameTimes) : 0

    return {
      ...nativeStats,
      fps: this.renderStats.fps,
      frameCount: this.renderStats.frameCount,
      frameTimes,
      averageFrameTime: avg,
      minFrameTime: min,
      maxFrameTime: max,
      frameCallbackTime: this.renderStats.frameCallbackTime,
    }
  }

  public resetStats(): void {
    this.frameTimes = []
    this.renderStats.frameCount = 0
  }

  public setGatherStats(enabled: boolean): void {
    this.gatherStats = enabled
    if (!enabled) {
      this.frameTimes = []
    }
  }

  public getSelection(): Selection | null {
    return this.currentSelection
  }

  public get hasSelection(): boolean {
    return !!this.currentSelection
  }

  public getSelectionContainer(): Renderable | null {
    return this.selectionContainers.length > 0 ? this.selectionContainers[this.selectionContainers.length - 1] : null
  }

  public clearSelection(): void {
    this.clearSelectionState()
    this.lastClick = null
  }

  private clearSelectionState(): void {
    if (this.currentSelection) {
      for (const renderable of this.currentSelection.touchedRenderables) {
        if (renderable.selectable && !renderable.isDestroyed) {
          renderable.onSelectionChanged(null)
        }
      }
      this.currentSelection = null
    }
    this.selectionContainers = []
  }

  /**
   * Start a new selection at the given coordinates.
   * Used by both mouse and keyboard selection.
   */
  public startSelection(renderable: Renderable, x: number, y: number, behavior: SelectionBehavior = "cell"): void {
    if (!renderable.selectable) return

    this.clearSelectionState()
    this.selectionContainers.push(renderable.parent || this.root)
    this.currentSelection = new Selection(renderable, { x, y }, { x, y }, behavior)
    this.currentSelection.isStart = true

    this.notifySelectablesOfSelectionChange()
  }

  private nextClickBehavior(renderable: Renderable, x: number, y: number): SelectionBehavior {
    const now = this.clock.now()
    const last = this.lastClick
    const continued =
      last !== null &&
      renderable.num === last.renderableId &&
      now - last.time <= CLICK_REPEAT_INTERVAL_MS &&
      Math.max(Math.abs(x - last.x), Math.abs(y - last.y)) <= 1
    const count = continued ? Math.min(last.count + 1, 3) : 1
    this.lastClick = { count, time: now, x, y, renderableId: renderable.num }
    return count === 1 ? "cell" : count === 2 ? "word" : "line"
  }

  public updateSelection(
    currentRenderable: Renderable | undefined,
    x: number,
    y: number,
    options?: { finishDragging?: boolean },
  ): void {
    if (this.currentSelection) {
      this.currentSelection.isStart = false
      this.currentSelection.focus = { x, y }

      if (options?.finishDragging) {
        this.currentSelection.isDragging = false
      }

      if (this.selectionContainers.length > 0) {
        const currentContainer = this.selectionContainers[this.selectionContainers.length - 1]

        if (!currentRenderable || !this.isWithinContainer(currentRenderable, currentContainer)) {
          // Widen at once to the nearest ancestor that holds the renderable under the pointer, keeping each level for
          // narrowing back; the next update with a still pointer then finds it inside.
          let container = currentContainer
          do {
            container = container.parent || this.root
            this.selectionContainers.push(container)
          } while (
            container !== this.root &&
            !(currentRenderable && this.isWithinContainer(currentRenderable, container))
          )
        } else if (currentRenderable && this.selectionContainers.length > 1) {
          let containerIndex = this.selectionContainers.indexOf(currentRenderable)

          if (containerIndex === -1) {
            const immediateParent = currentRenderable.parent || this.root
            containerIndex = this.selectionContainers.indexOf(immediateParent)
          }

          if (containerIndex !== -1 && containerIndex < this.selectionContainers.length - 1) {
            this.selectionContainers = this.selectionContainers.slice(0, containerIndex + 1)
          }
        }
      }

      this.notifySelectablesOfSelectionChange()
    }
  }

  public requestSelectionUpdate(): void {
    if (this.currentSelection?.isDragging) {
      const pointer = this._latestPointer

      const maybeRenderableId = this.hitTest(pointer.x, pointer.y)
      const maybeRenderable = Renderable.renderablesByNumber.get(maybeRenderableId)

      this.updateSelection(maybeRenderable, pointer.x, pointer.y)
    }
  }

  private isWithinContainer(renderable: Renderable, container: Renderable): boolean {
    let current: Renderable | null = renderable
    while (current) {
      if (current === container) return true
      current = current.parent
    }
    return false
  }

  private finishSelection(): void {
    if (this.currentSelection) {
      this.currentSelection.isDragging = false
      this.emit(CliRenderEvents.SELECTION, this.currentSelection)
      this.notifySelectablesOfSelectionChange()
    }
  }

  private notifySelectablesOfSelectionChange(): void {
    const selectedRenderables: Renderable[] = []
    const touchedRenderables: Renderable[] = []
    const currentContainer =
      this.selectionContainers.length > 0 ? this.selectionContainers[this.selectionContainers.length - 1] : this.root

    if (this.currentSelection) {
      this.walkSelectableRenderables(
        currentContainer,
        this.currentSelection.bounds,
        selectedRenderables,
        touchedRenderables,
      )

      for (const renderable of this.currentSelection.touchedRenderables) {
        if (!touchedRenderables.includes(renderable) && !renderable.isDestroyed) {
          renderable.onSelectionChanged(null)
        }
      }

      this.currentSelection.updateSelectedRenderables(selectedRenderables)
      this.currentSelection.updateTouchedRenderables(touchedRenderables)
    }
  }

  private walkSelectableRenderables(
    container: Renderable,
    selectionBounds: ViewportBounds,
    selectedRenderables: Renderable[],
    touchedRenderables: Renderable[],
  ): void {
    const children = getObjectsInViewport<Renderable>(
      selectionBounds,
      container.getChildrenSortedByPrimaryAxis(),
      container.primaryAxis,
      0, // padding
      0, // minTriggerSize - always perform overlap checks for selection
    )

    for (const child of children) {
      if (child.selectable) {
        const hasSelection = child.onSelectionChanged(this.currentSelection)
        if (hasSelection) {
          selectedRenderables.push(child)
        }
        touchedRenderables.push(child)
      }
      if (child.getChildrenCount() > 0) {
        this.walkSelectableRenderables(child, selectionBounds, selectedRenderables, touchedRenderables)
      }
    }
  }

  public get paletteDetectionStatus(): "idle" | "detecting" | "cached" {
    if (this._paletteDetectionPromise) return "detecting"
    if (this._paletteCache.size > 0) return "cached"
    return "idle"
  }

  private getCachedPaletteBySize(size: number): TerminalColors | null {
    const exactMatch = this._paletteCache.get(size)
    if (exactMatch) {
      return exactMatch
    }

    const largerSize = [...this._paletteCache.keys()].sort((a, b) => a - b).find((candidate) => candidate >= size)
    if (largerSize === undefined) {
      return null
    }

    const source = this._paletteCache.get(largerSize)
    if (!source) {
      return null
    }

    const projected = {
      ...source,
      palette: source.palette.slice(0, size),
    }

    this._paletteCache.set(size, projected)
    return projected
  }

  private paletteTmux(): { isTmux: boolean; isLegacyTmux: boolean } {
    const name = this.capabilities?.terminal?.name?.toLowerCase()
    const version = this.capabilities?.terminal?.version
    return {
      isTmux: Boolean(this.capabilities?.multiplexer === "tmux" || name?.includes("tmux")),
      isLegacyTmux: Boolean(name?.includes("tmux") && version !== undefined && version.localeCompare("3.6") < 0),
    }
  }

  private ensurePaletteDetector(): TerminalPaletteDetector {
    if (!this._paletteDetector) {
      const { isTmux, isLegacyTmux } = this.paletteTmux()
      const detector = createTerminalPalette({
        stdin: this.stdin,
        stdout: this.stdout,
        writeFn: (data) => {
          if (this._isDestroyed || this._paletteDetector !== detector) {
            throw new Error("Palette detection was cancelled")
          }
          this.nativeSession.control({ kind: "palette-query", bytes: Buffer.from(data) })
          return true
        },
        isLegacyTmux,
        isTmux,
        oscSource: {
          subscribeOsc: this.subscribeOsc.bind(this),
        },
        clock: this.clock,
      })
      this._paletteDetector = detector
    }

    return this._paletteDetector
  }

  /**
   * Sentinel mode: one packet asks every color, and its DA1 reply ends the detection, capped by the caller's
   * timeout. Legacy tmux (< 3.6) keeps the detector's timers: its wrapped replies trail tmux's own DA1.
   */
  private queryPaletteBatch(
    size: number,
    timeoutMs: number | undefined,
    isTmux: boolean,
    cancelled: Promise<never>,
  ): { replies: PaletteReplies; done: Promise<TerminalColors> } {
    // tmux answers only OSC 10/11/12 of the special colors.
    const specials = isTmux ? [10, 11, 12] : [10, 11, 12, 13, 14, 15, 16, 17, 19]
    const queries = [...Array(size).keys()]
      .map((index) => `\x1b]4;${index};?\x07`)
      .concat(specials.map((osc) => `\x1b]${osc};?\x07`))
    const replies = { colors: emptyTerminalColors(size), generation: this._palettePublishGeneration, delivered: false }
    const done = new Promise<TerminalColors>((resolve) => {
      this.nativeSession.control({ kind: "palette-query", bytes: Buffer.from(queries.join("")), sentinel: true })
      this.paletteReplies = replies
      const cap = timeoutMs === undefined ? null : this.clock.setTimeout(() => resolve(replies.colors), timeoutMs)
      void cancelled.catch(() => cap !== null && this.clock.clearTimeout(cap))
      this.admitReplyBatch("palette", () => {
        if (cap !== null) this.clock.clearTimeout(cap)
        resolve(replies.colors)
      }).palette = replies
    })
    return { replies, done }
  }

  /**
   * An OSC reply belongs to the oldest batch still waiting for its DA1 reply; with none, it is a late reply to the newest
   * palette batch. A result not yet delivered takes every reply. A delivered one is revised in a copy, published on a
   * change, unless the cache was cleared since its batch began.
   */
  private applyPaletteReply(sequence: string): void {
    const waiting = this.replyBatches.filter((batch) => !batch.excused)
    const index = waiting.findIndex((batch) => batch.kind === "palette")
    // An OSC 10/11 reply belongs to a startup or theme batch ahead, which asked it.
    const ahead = index < 0 ? waiting : waiting.slice(0, index)
    if (/^\x1b\]1[01];/.test(sequence) && ahead.some((batch) => batch.kind === "startup" || batch.kind === "theme")) {
      return
    }
    const replies = index < 0 ? this.paletteReplies : waiting[index]!.palette
    if (!replies) return
    if (!replies.delivered) {
      applyPaletteReplies(replies.colors, sequence)
      return
    }
    if (replies.generation !== this._palettePublishGeneration) return
    const colors = { ...replies.colors, palette: [...replies.colors.palette] }
    if (!applyPaletteReplies(colors, sequence)) return
    replies.colors = colors
    this.publishPalette(colors)
    this.requestRender()
  }

  private publishPalette(colors: TerminalColors): void {
    // Smaller sizes project from the newest result.
    this._paletteCache.clear()
    if (this.shouldSyncNativePaletteState() && colors.palette.length >= NATIVE_PALETTE_QUERY_SIZE) {
      this.syncNativePaletteState(colors)
    }
    this._paletteCache.set(colors.palette.length, colors)
    this.emitPaletteChange(colors)
  }

  private syncNativePaletteState(colors: TerminalColors | null): void {
    const signature = buildTerminalPaletteSignature(colors)
    const epoch = this._nativePaletteSignature !== signature ? (this._paletteEpoch + 1) >>> 0 : this._paletteEpoch
    const normalized = normalizeTerminalPalette(colors)
    this.lib.sessionSetPaletteState(
      this.nativeSession.context,
      this.nativeSession.session,
      normalized.palette,
      normalized.defaultForeground,
      normalized.defaultBackground,
      epoch,
    )
    this._nativePaletteSignature = signature
    this._paletteEpoch = epoch
  }

  private emitPaletteChange(colors: TerminalColors): void {
    if (this.listenerCount(CliRenderEvents.PALETTE) === 0) return

    // Every published field: late replies may change only the cursor or highlight colors, or a null to its fallback.
    const signature = JSON.stringify(colors)
    if (this._emittedPaletteSignature === signature) return

    this._emittedPaletteSignature = signature
    this.emit(CliRenderEvents.PALETTE, colors)
  }

  private resolveXtVersionWaiters(): void {
    if (this.xtVersionWaiters.size === 0) return

    const resolvers = [...this.xtVersionWaiters]
    this.xtVersionWaiters.clear()
    for (const resolve of resolvers) {
      resolve()
    }
  }

  private waitForXtVersion(): Promise<void> {
    if (!this.startupRepliesPending || this._capabilities?.terminal?.from_xtversion) {
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      this.xtVersionWaiters.add(resolve)
    })
  }

  private shouldSyncNativePaletteState(): boolean {
    return Boolean(
      this._terminalIsSetup && !this._isDestroyed && this._capabilities?.ansi256 && !this._capabilities?.rgb,
    )
  }

  private refreshPalette(): void {
    const publishGeneration = this._palettePublishGeneration

    void this.getPalette({ size: NATIVE_PALETTE_QUERY_SIZE })
      .then(() => {
        if (this._isDestroyed) return
        if (this._palettePublishGeneration === publishGeneration) this.requestRender()
      })
      .catch(() => {})
  }

  public clearPaletteCache(): void {
    this._palettePublishGeneration++
    this._paletteCache.clear()
  }

  /**
   * Detects the terminal's color palette
   *
   * @returns Promise resolving to TerminalColors object containing palette and special colors
   * @throws Error if renderer is suspended
   */
  public async getPalette(options?: GetPaletteOptions): Promise<TerminalColors> {
    if (this._controlState === RendererControlState.EXPLICIT_SUSPENDED) {
      throw new Error("Cannot detect palette while renderer is suspended")
    }
    if (this._isDestroyed || !this._terminalIsSetup || this.nativeTerminalTransition) {
      throw new Error("Native palette detection requires an active terminal")
    }

    const requestedSize = options?.size ?? 16
    const detectionTimeout = options?.timeout
    if (!Number.isInteger(requestedSize) || requestedSize < 1 || requestedSize > 256) {
      throw new RangeError("Native palette size must be an integer from 1 to 256")
    }
    const requestedGeneration = this._palettePublishGeneration

    const cachedPalette = this.getCachedPaletteBySize(requestedSize)
    if (cachedPalette) {
      return cachedPalette
    }

    // tmux OSC 4 strategy depends on version. Env may provide it via
    // TERM_PROGRAM=tmux/TERM_PROGRAM_VERSION; otherwise wait for XTVERSION.
    const terminal = this._capabilities?.terminal
    const hasTmuxVersion = terminal?.name?.toLowerCase() === "tmux" && Boolean(terminal.version)
    if (this._capabilities?.multiplexer === "tmux" && !hasTmuxVersion) {
      await this.waitForXtVersion()
      if (
        this._isDestroyed ||
        !this._terminalIsSetup ||
        this.nativeTerminalTransition ||
        this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED
      ) {
        throw new Error("Palette detection was cancelled")
      }

      // Another caller may have populated the cache while this call waited.
      const afterCapabilityWait = this.getCachedPaletteBySize(requestedSize)
      if (afterCapabilityWait) {
        return afterCapabilityWait
      }
    }

    while (this._paletteDetectionPromise) {
      if (
        this._paletteDetectionSize >= requestedSize &&
        this._paletteDetectionGeneration === this._palettePublishGeneration
      ) {
        return this._paletteDetectionPromise.then((palette) => {
          const cached = this.getCachedPaletteBySize(requestedSize)
          if (cached) {
            return cached
          }

          const projected = {
            ...palette,
            palette: palette.palette.slice(0, requestedSize),
          }
          if (!this._isDestroyed && requestedGeneration === this._palettePublishGeneration) {
            this._paletteCache.set(requestedSize, projected)
          }
          return projected
        })
      }

      await this._paletteDetectionPromise
      if (
        this._isDestroyed ||
        !this._terminalIsSetup ||
        this.nativeTerminalTransition ||
        this.currentControlState === RendererControlState.EXPLICIT_SUSPENDED
      ) {
        throw new Error("Palette detection was cancelled")
      }

      const afterWait = this.getCachedPaletteBySize(requestedSize)
      if (afterWait) {
        return afterWait
      }
    }

    const { isTmux, isLegacyTmux } = this.paletteTmux()
    const batched = this.replySentinel && !isLegacyTmux && this.stdin.isTTY && this.stdout.isTTY
    const detector = batched ? null : this.ensurePaletteDetector()
    const release = () => {
      detector?.cleanup()
      if (detector && this._paletteDetector === detector) this._paletteDetector = null
    }
    const publishGeneration = this._palettePublishGeneration
    this._paletteDetectionSize = requestedSize
    this._paletteDetectionGeneration = publishGeneration
    let cancel: ((reason: Error) => void) | null = null
    const cancelled = new Promise<never>((_resolve, reject) => {
      cancel = (reason) => {
        release()
        reject(reason)
      }
    })
    this._cancelPaletteDetection = cancel
    // A clock-mode result is newer than any reply to an earlier batch.
    if (!batched) this.paletteReplies = null
    const batch = batched ? this.queryPaletteBatch(requestedSize, detectionTimeout, isTmux, cancelled) : null
    const detection = batch?.done ?? detector!.detect({ ...options, timeout: detectionTimeout })
    void detection.catch(release)
    const completion = Promise.race([detection, cancelled])
      .then((result) => {
        release()
        if (batch) batch.replies.delivered = true
        if (this._paletteDetectionPromise === pending) {
          this._paletteDetectionPromise = null
          this._paletteDetectionSize = 0
          this._paletteDetectionGeneration = 0
        }

        if (!this._isDestroyed && this._palettePublishGeneration === publishGeneration) {
          this.publishPalette(result)
          if (this.shouldSyncNativePaletteState() && !this._paletteCache.has(NATIVE_PALETTE_QUERY_SIZE)) {
            this.refreshPalette()
          }
        }

        return result
      })
      .catch((error) => {
        if (this._paletteDetectionPromise === pending) {
          this._paletteDetectionPromise = null
          this._paletteDetectionSize = 0
          this._paletteDetectionGeneration = 0
        }
        release()
        throw error
      })
    const pending: Promise<TerminalColors> = completion.finally(() => {
      if (this._cancelPaletteDetection === cancel) this._cancelPaletteDetection = null
    })
    this._paletteDetectionPromise = pending

    const detected = await this._paletteDetectionPromise
    const finalPalette = this.getCachedPaletteBySize(requestedSize) ?? detected
    return finalPalette
  }
}
