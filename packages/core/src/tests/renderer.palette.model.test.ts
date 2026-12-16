import { spyOn, test } from "bun:test"
import { Buffer } from "node:buffer"
import { Readable, Writable } from "node:stream"
import type { TerminalColors } from "../lib/terminal-palette.js"
import { CliRenderEvents } from "../renderer.js"
import { ManualClock } from "../testing/manual-clock.js"
import { check, count, fail, rng } from "../testing/model.js"
import { createTestRenderer } from "../testing/test-renderer.js"

// Palette publication across query generations. The model is the terminal: it answers each sentinel packet in order,
// and the palette packets only when a command says so. Its oracle is the contract of renderer.ts: a generation begins
// when its packet is written and belongs to the publish generation (cache clear) current then; an OSC reply belongs to
// the oldest palette batch still waiting for its DA1 reply, or else to the newest; a generation completes at the DA1
// reply that ends its batch, its timeout or its backstop, and publishes once, only if no cache clear, suspension or
// destroy came first. A reply after completion revises the newest result while its publish generation is current.

type Depth = "truecolor" | "256" | "16"
const environments: Record<Depth, Record<string, string>> = {
  truecolor: { COLORTERM: "truecolor" },
  "256": { TERM: "xterm-256color", TERM_PROGRAM: "Apple_Terminal" },
  "16": { TERM: "xterm" },
}
const depths: Depth[] = ["truecolor", "256", "16"]
// Explicit requests ask 8 or 12 colors; a refresh (startup, resume, a 16-color follow-up) asks 16.
const sizes = [8, 12]
const CAP_MS = 100
const BACKSTOP_MS = 5000
const colors = ["#000000", "#ff0000", "#00ff00", "#0000ff", "#808080", "#ffffff"]

type Command =
  | { k: "setup"; depth: Depth; listener: boolean; cap: boolean }
  | { k: "get" | "refresh"; size: number }
  | { k: "reply"; picks: number[]; cuts: number[]; dup: boolean }
  | { k: "late"; at: number; stale: boolean }
  | { k: "recolor"; at: number; color: number }
  | { k: "da1" | "timeout" | "backstop" | "suspend" | "resume" | "read" | "destroy" }

function generate(seed: number): Command[] {
  const random = rng(seed)
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!
  const commands: Command[] = [{ k: "setup", depth: depths[seed % 3]!, listener: random() < 0.5, cap: random() < 0.5 }]
  const weighted: Command["k"][] = ["get", "get", "refresh", "refresh", "refresh", "reply", "reply", "reply", "reply"]
  weighted.push(
    "da1",
    "da1",
    "da1",
    "da1",
    "late",
    "late",
    "recolor",
    "recolor",
    "timeout",
    "timeout",
    "backstop",
    "backstop",
  )
  weighted.push("suspend", "resume", "resume", "read", "read")
  for (let i = 0; i < 40; i++) {
    const k = random() < 0.005 ? "destroy" : pick(weighted)
    if (k === "get" || k === "refresh") commands.push({ k, size: pick(sizes) })
    else if (k === "reply") {
      const picks = Array.from({ length: 1 + Math.floor(random() * 16) }, () => random())
      const cuts = Array.from({ length: Math.floor(random() * 3) }, () => random())
      commands.push({ k, picks, cuts, dup: random() < 0.2 })
    } else if (k === "late") commands.push({ k, at: random(), stale: random() < 0.5 })
    else if (k === "recolor") commands.push({ k, at: random(), color: Math.floor(random() * colors.length) })
    else commands.push({ k } as Command)
  }
  return commands
}

type Palette = (string | null)[]
interface Generation {
  size: number
  // The publish generation its packet was written in.
  epoch: number
  start: number
  cap: boolean
  colors: Palette
  completed: boolean
  cancelled: boolean
  resume: boolean
}
// A sentinel packet: the terminal's queue holds what it has not answered, the renderer's what it waits for.
interface Packet {
  generation: Generation | null
  excused: boolean
  start: number
}

async function run(commands: Command[]): Promise<void> {
  const setup = (commands.find((command) => command.k === "setup") ?? {
    depth: "256",
    listener: false,
    cap: false,
  }) as Extract<Command, { k: "setup" }>
  const clock = new ManualClock()
  const stdin = new Readable({ read() {} }) as any
  stdin.isTTY = true
  stdin.setRawMode = () => stdin
  const written: string[] = []
  const stdout = new Writable({
    write(chunk, _encoding, callback) {
      written.push(chunk.toString())
      callback()
    },
  }) as any
  stdout.isTTY = true
  stdout.columns = 40
  stdout.rows = 10
  const { renderer } = await createTestRenderer({
    stdin,
    stdout,
    clock,
    bufferedOutput: "stdout",
    remote: true,
    forwardEnvKeys: [],
    environment: environments[setup.depth],
  })
  const events: Palette[] = []
  if (setup.listener) {
    renderer.on(CliRenderEvents.PALETTE, (published: TerminalColors) => events.push([...published.palette]))
  }
  const requestRender = spyOn(renderer, "requestRender")

  const terminal = Array.from({ length: 16 }, (_, index) => colors[index % colors.length]!)
  const previous = [...terminal]
  const queue: Packet[] = []
  const waiting: Packet[] = []
  const generations: Generation[] = []
  const expected: Palette[] = []
  let emitted: string | null = null
  // Set inside closures, so declared wide: the commands below would narrow it to null.
  let cache = null as Palette | null
  let epoch = 0
  let suspended = false
  let destroyed = false
  let resumeExpected = false
  // A smaller result on 256 colors owes a 16-color query, so that the native palette takes the new colors.
  let followUp = false
  // What the current command saw the renderer keep silent: an unexpected event names the bug class by it.
  const silent = new Set<"partial" | "superseded">()

  const publish = (palette: Palette) => {
    count("publish")
    cache = [...palette]
    const signature = JSON.stringify(palette)
    if (setup.listener && signature !== emitted) expected.push([...palette])
    if (setup.listener) emitted = signature
  }
  const complete = (generation: Generation) => {
    if (generation.completed || generation.cancelled) return
    generation.completed = true
    if (destroyed || generation.epoch !== epoch) {
      silent.add("superseded")
      return count("superseded")
    }
    publish(generation.colors)
    if (setup.depth === "256" && generation.size < 16) followUp = true
  }
  const bump = () => {
    epoch++
    cache = null
  }
  // One OSC 4 reply, as the renderer attributes it.
  const reply = (index: number, color: string) => {
    if (suspended || destroyed) return count("lost")
    const target =
      waiting.find((packet) => packet.generation && !packet.excused)?.generation ?? generations[generations.length - 1]
    if (!target || index >= target.size) return
    if (!target.completed || target.cancelled) {
      silent.add(target.cancelled ? "superseded" : "partial")
      target.colors[index] = color
      return
    }
    if (target.epoch !== epoch) silent.add("superseded")
    if (target.epoch !== epoch || target.colors[index] === color) return
    count("revision")
    target.colors = [...target.colors]
    target.colors[index] = color
    publish(target.colors)
  }
  const emit = (data: string) => stdin.emit("data", Buffer.from(data))
  const settle = async () => {
    for (let pass = 0; pass < 4; pass++) {
      await Promise.resolve()
      if (!renderer.isDestroyed) await renderer.nativeScene!.driver.idle()
      clock.advance(0)
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }
  const da1 = () => {
    queue.shift()
    if (suspended || destroyed) return count("lost")
    emit("\x1b[?62c")
    const ended = waiting.shift()
    if (ended?.generation) complete(ended.generation)
  }
  // Takes the packets written since the last call, then answers every packet ahead of the first palette packet.
  const observe = async () => {
    for (;;) {
      await settle()
      const output = written.splice(0).join("")
      for (const segment of output.split("\x1b[c").slice(0, -1)) {
        const size = segment.match(/\x1b\]4;/g)?.length ?? 0
        const packet: Packet = {
          generation: null,
          excused: waiting.some((earlier) => earlier.excused),
          start: clock.now(),
        }
        if (size > 0) {
          if (destroyed) fail("destroy-publishes", "a palette packet after destroy")
          packet.generation = {
            size,
            epoch,
            start: clock.now(),
            cap: setup.cap && size !== 16,
            colors: Array(size).fill(null),
            completed: false,
            cancelled: false,
            resume: resumeExpected,
          }
          if (resumeExpected) count("resume-generation")
          resumeExpected = false
          if (size === 16 && followUp) count("follow-up")
          if (size === 16) followUp = false
          generations.push(packet.generation)
        }
        queue.push(packet)
        waiting.push(packet)
      }
      if (!queue[0] || queue[0].generation) return
      da1()
    }
  }
  const compare = () => {
    const actual = events.map((palette) => JSON.stringify(palette))
    const wanted = expected.map((palette) => JSON.stringify(palette))
    for (let i = 0; i < Math.max(actual.length, wanted.length); i++) {
      if (actual[i] === wanted[i]) continue
      if (actual[i] === undefined) fail("complete-not-published", `event ${i}: expected ${wanted[i]}, got none`)
      if (destroyed) fail("destroy-publishes", `event ${i} after destroy: ${actual[i]}`)
      if (silent.has("superseded")) fail("superseded-publishes", `event ${i}: ${actual[i]}`)
      if (silent.has("partial")) fail("partial-publishes", `event ${i}: ${actual[i]}`)
      fail("stale-publication", `event ${i}: expected ${wanted[i] ?? "none"}, got ${actual[i]}`)
    }
  }
  const deadline = () =>
    Math.min(...waiting.filter((packet) => !packet.excused).map((packet) => packet.start + BACKSTOP_MS))

  try {
    emit("\x1b]10;#ffffff\x07\x1b]11;#000000\x07")
    await renderer.setupTerminal()
    await observe()
    for (const command of commands) {
      silent.clear()
      const renders = requestRender.mock.calls.length
      const resuming = generations.filter((generation) => generation.resume && !generation.completed)
      switch (command.k) {
        case "setup":
          break
        case "get":
        case "refresh": {
          if (command.k === "refresh") {
            renderer.clearPaletteCache()
            bump()
          }
          let rejected = false
          renderer
            .getPalette({ size: command.size, timeout: setup.cap ? CAP_MS : undefined })
            .catch(() => (rejected = true))
          await observe()
          if ((suspended || destroyed) && !rejected) fail("throws", "getPalette did not reject")
          count(command.k)
          break
        }
        case "reply": {
          const head = queue[0]?.generation
          if (!head) break
          const sequences = command.picks.map((at) => {
            const index = Math.floor(at * head.size)
            return `\x1b]4;${index};${terminal[index]}\x07`
          })
          if (command.dup) sequences.push(sequences[0]!)
          const data = sequences.join("")
          const cuts = [...new Set(command.cuts.map((at) => Math.floor(at * data.length)))].sort((a, b) => a - b)
          let from = 0
          for (const cut of [...cuts, data.length]) {
            if (cut > from && !suspended && !destroyed) emit(data.slice(from, cut))
            from = Math.max(from, cut)
          }
          if (cuts.length > 0) count("reply-split")
          for (const sequence of sequences) {
            const [, index, color] = sequence.match(/4;(\d+);([^\x07]+)/)!
            reply(Number(index), color!)
          }
          await observe()
          count("reply")
          break
        }
        case "da1":
          if (!queue[0]?.generation) break
          da1()
          await observe()
          count("da1")
          break
        case "late": {
          const index = Math.floor(command.at * 16)
          const color = command.stale ? previous[index]! : terminal[index]!
          if (!suspended && !destroyed) emit(`\x1b]4;${index};${color}\x07`)
          reply(index, color)
          await observe()
          count(command.stale ? "late-stale" : "late")
          break
        }
        case "recolor": {
          const index = Math.floor(command.at * 16)
          previous[index] = terminal[index]!
          terminal[index] = colors[command.color]!
          count("recolor")
          break
        }
        case "timeout": {
          if (destroyed || suspended || clock.now() + CAP_MS >= deadline()) break
          clock.advance(CAP_MS)
          for (const generation of generations) {
            if (generation.cap && generation.start + CAP_MS <= clock.now()) complete(generation)
          }
          await observe()
          count("timeout")
          break
        }
        case "backstop": {
          if (destroyed || suspended || waiting.length === 0 || waiting.some((packet) => !packet.excused)) break
          clock.advance(BACKSTOP_MS)
          for (const generation of generations) {
            if (generation.cap && generation.start + CAP_MS <= clock.now()) complete(generation)
          }
          for (const packet of waiting.splice(0)) if (packet.generation) complete(packet.generation)
          await observe()
          count("backstop")
          break
        }
        case "suspend":
          if (destroyed || suspended) break
          await renderer.suspend()
          suspended = true
          for (const packet of waiting) packet.excused = true
          for (const generation of generations) if (!generation.completed) generation.cancelled = true
          await observe()
          count("suspend")
          break
        case "resume": {
          if (destroyed || !suspended) break
          await renderer.resume()
          suspended = false
          if (setup.depth === "256" || setup.listener) {
            bump()
            resumeExpected = true
          }
          await observe()
          if (resumeExpected) fail("resume-no-refresh", `resume on ${setup.depth} wrote no palette query`)
          count(`resume-${setup.depth}`)
          break
        }
        case "read": {
          if (destroyed || suspended || !cache) break
          const before = generations.length
          let palette: Palette | null = null
          void renderer.getPalette({ size: cache.length }).then((result) => (palette = [...result.palette]))
          await observe()
          if (generations.length !== before || JSON.stringify(palette) !== JSON.stringify(cache)) {
            fail("stale-cache", `cached read: expected ${JSON.stringify(cache)}, got ${JSON.stringify(palette)}`)
          }
          count("read")
          break
        }
        case "destroy":
          if (destroyed) break
          renderer.destroy()
          destroyed = true
          bump()
          for (const generation of generations) if (!generation.completed) generation.cancelled = true
          await observe()
          count("destroy")
          break
      }
      compare()
      if (suspended || destroyed) followUp = false
      if (followUp && !waiting.some((packet) => packet.generation && !packet.generation.completed)) {
        fail("follow-up-missing", "a smaller result on 256 colors wrote no 16-color query")
      }
      // A refresh's settle requests a frame: the native palette, or what a listener draws, changed.
      for (const generation of resuming) {
        if (!generation.completed || generation.cancelled || generation.epoch !== epoch || destroyed) continue
        count("resume-settled")
        if (requestRender.mock.calls.length === renders) {
          fail("resume-no-render", "the resume generation settled with no render request")
        }
      }
    }
  } finally {
    requestRender.mockRestore()
    if (!renderer.isDestroyed) renderer.destroy()
    await renderer.closed
  }
}

// CI runs 100 seeds of 40 commands; MODEL_SEEDS=10000 is the deep run.
test("only the newest complete palette generation publishes", async () => {
  await check(100, generate, run)
}, 600_000)
