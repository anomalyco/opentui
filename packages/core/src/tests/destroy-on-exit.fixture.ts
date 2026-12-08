import { Readable } from "node:stream"
import { writeSync } from "node:fs"
import { CliRenderEvents, createCliRenderer } from "../renderer.js"

const code = parseInt(process.argv[2] ?? "0", 10)
const mode = process.argv[3] ?? "idle"
const terminateDuringCleanup = () => {
  writeSync(process.stdout.fd, "cleanup terminating\n")
  process.exit(code)
}

const stdin = new Readable({ read() {} }) as NodeJS.ReadStream & {
  setRawMode: (enabled: boolean) => NodeJS.ReadStream
}
// The resume row reports raw mode off only after its suspend.
let reportRawMode = mode !== "signal-during-resume"
let rawModeOn = (_: unknown) => {}
stdin.setRawMode = (enabled) => {
  if (enabled) rawModeOn(undefined)
  if (enabled && mode === "setup-throw-exit") throw new Error("raw mode failed")
  if (!enabled && reportRawMode) writeSync(process.stdout.fd, "raw mode disabled\n")
  return stdin
}

const renderer = await createCliRenderer({
  width: 20,
  height: 10,
  stdin,
  stdout: process.stdout,
  screenMode: "alternate-screen",
  bufferedOutput: "stdout",
  remote: true,
  onDestroy: mode === "on-destroy-exit" ? terminateDuringCleanup : undefined,
}).catch(() => process.exit(code))
// Every row reports from a destroy listener; the test's table says which exit paths deliver it.
renderer.on(CliRenderEvents.DESTROY, () => renderer.setProgramStatus({ state: "clear" }))
// A resume clear from a destroy listener never reaches the terminal: the listener also runs on SIGHUP and SIGTERM.
renderer.on(CliRenderEvents.DESTROY, () => renderer.clearProgramResume())
if (mode === "destroy-listener-exit") renderer.on(CliRenderEvents.DESTROY, terminateDuringCleanup)
if (mode === "root-destroyed-exit") renderer.root.on("destroyed", terminateDuringCleanup)
await renderer.idle()
renderer.setProgramResume({ argv: ["fixture"] })
if (mode === "session-error-exit") {
  renderer.on(CliRenderEvents.DESTROY, terminateDuringCleanup)
  process.stdout.emit("error", new Error("terminal gone"))
  await new Promise(() => {})
}

process.on("exit", () => {
  renderer.destroy()
})

if (mode === "during-render") {
  renderer.setFrameCallback(async () => {
    process.exit(code)
  })
  renderer.start()
} else if (mode === "signal" || mode === "signal-hangup") {
  process.kill(process.pid, mode === "signal" ? "SIGTERM" : "SIGHUP")
} else if (mode === "stop") {
  // The test runner shares this process group, so the group stop is written down instead, as an orphaned group drops it.
  const kill = process.kill.bind(process)
  process.kill = ((pid: number, signal?: NodeJS.Signals) =>
    pid === 0 ? writeSync(process.stdout.fd, `group ${signal}\n`) > 0 : kill(pid, signal)) as typeof process.kill
  for (const signal of ["SIGCONT", "SIGTSTP", "SIGTSTP"] as const) {
    const done = new Promise((resolve) =>
      signal === "SIGCONT" ? process.once(signal, resolve) : (rawModeOn = resolve),
    )
    kill(process.pid, signal)
    await done
    await renderer.idle()
  }
  process.exit(code)
} else if (mode === "signal-during-resume") {
  await renderer.suspend()
  reportRawMode = true
  void renderer.resume().catch(() => {})
  process.kill(process.pid, "SIGTERM")
} else {
  if (mode === "destroy-first") {
    renderer.clearProgramResume()
    renderer.destroy()
  }
  process.exit(code)
}
