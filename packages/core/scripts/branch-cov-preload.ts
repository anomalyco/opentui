// Branch coverage preload for `bun test`, using the engine's own block coverage (no AST rewriting).
//
//   OT_BRANCH_COV=<out.json> bun test --preload ./scripts/branch-cov-preload.ts [test files]
//
// JavaScriptCore (Bun) and V8 (Node) implement the inspector protocol's
// `Profiler.startPreciseCoverage({ detailed: true })`: per function, byte ranges with execution
// counts, where each conditional arm (`if`/`else`, `?:`, `&&`, `||`, `??`, `switch` case, `catch`,
// early `return`) is its own range. `bun test --coverage` collapses these to lines when it writes
// lcov; this preload keeps the ranges. The offsets are into the JavaScript Bun ran, so the preload
// also records that text (`Debugger.getScriptSource`), which ends with Bun's source map back to the
// TypeScript. Only the open inspector's WebSocket has the Debugger domain; `inspector.Session` lacks it.
//
// `bun test` does not run `process.on("exit")` from a preload, but a preload's `afterAll` runs once
// after the last test file, and `takePreciseCoverage` is cumulative over the process.
import inspector from "node:inspector"
import { writeFileSync } from "node:fs"
import { afterAll } from "bun:test"

const out = process.env.OT_BRANCH_COV
if (out) {
  inspector.open(0, "127.0.0.1", false)
  const ws = new WebSocket(inspector.url()!)
  const pending = new Map<number, (msg: any) => void>()
  let id = 0
  const send = (method: string, params = {}) =>
    new Promise<any>((resolve) => {
      pending.set(++id, resolve)
      ws.send(JSON.stringify({ id, method, params }))
    })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data))
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  }
  await new Promise((resolve) => (ws.onopen = resolve))
  await send("Debugger.enable")
  await send("Debugger.setBreakpointsActive", { active: false }) // else a `debugger` statement hangs the run
  const session = new inspector.Session()
  session.connect()
  session.post("Profiler.enable")
  session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true })
  afterAll(async () => {
    const { result } = await new Promise<any>((resolve, reject) =>
      session.post("Profiler.takePreciseCoverage", (err, res) => (err ? reject(err) : resolve(res))),
    )
    const scripts = result.filter((s: any) => s.url.startsWith("file://") && !s.url.includes("/node_modules/"))
    for (const s of scripts)
      s.source = (await send("Debugger.getScriptSource", { scriptId: s.scriptId })).result.scriptSource
    writeFileSync(out, JSON.stringify(scripts))
    ws.close()
  })
}
