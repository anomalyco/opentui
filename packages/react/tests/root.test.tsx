import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { createTestRenderer, ManualClock } from "@opentui/core/testing"
import { act, memo, Suspense, use, useEffect, useState, useTransition } from "react"
import { useKeyboard } from "../src/hooks/use-keyboard.js"
import { createRoot, flushSync, type Root } from "../src/reconciler/renderer.js"
import { testRender } from "../src/test-utils.js"

let setup: Awaited<ReturnType<typeof createTestRenderer>>
let root: Root

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
  setup = await createTestRenderer({ width: 20, height: 6, clock: new ManualClock() })
  root = createRoot(setup.renderer)
})

afterEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
  return setup.dispose()
})

test.each(["unmount", "destroy"] as const)("rerenders preserve state and clean up effects on %s", async (teardown) => {
  const listeners = setup.renderer.listenerCount("destroy")
  const events: string[] = []
  let setCount!: (value: number) => void
  let keyRenders = 0
  const Keys = memo(() => {
    keyRenders++
    useKeyboard(() => events.push("key"))
    return null
  })
  function Counter({ label }: { label: string }) {
    const [count, update] = useState(0)
    setCount = update
    useEffect(() => {
      events.push(`mount:${label}`)
      return () => {
        events.push(`cleanup:${label}`)
        if (label === "third") root.render(<Counter label="fourth" />)
      }
    }, [])
    return (
      <text>
        {label}:{count}
        <Keys />
      </text>
    )
  }

  flushSync(() => root.render(<Counter label="first" />))
  expect(setup.renderer.listenerCount("destroy")).toBe(listeners + 1)
  flushSync(() => setCount(7))
  flushSync(() => root.render(<Counter label="second" />))
  await setup.renderOnce()
  expect(setup.captureCharFrame()).toContain("second:7")
  expect(performance.getEntriesByType("measure")).toEqual([])

  flushSync(() => root.render(<Counter key="replacement" label="third" />))
  setup.mockInput.pressKey("x")
  expect(keyRenders).toBe(2)
  if (teardown === "unmount") root.unmount()
  else setup.renderer.destroy()
  expect(events).toEqual(["mount:first", "cleanup:first", "mount:third", "key", "cleanup:third"])
  expect(setup.renderer.listenerCount("destroy")).toBe(teardown === "unmount" ? listeners + 1 : 0)

  flushSync(() => root.render(<Counter label="fourth" />))
  setup.renderer.destroy()
  expect(events.slice(5)).toEqual(teardown === "unmount" ? ["mount:fourth", "cleanup:fourth"] : [])
})

test("explicit renders retry a tree that failed on a later render", async () => {
  using errors = spyOn(console, "error").mockImplementation(() => {})
  let broken = false
  function App() {
    if (broken) throw new Error("root")
    return <text>healthy</text>
  }
  const element = <App />
  flushSync(() => root.render(element))
  broken = true
  flushSync(() => root.render(<App />))
  await setup.renderOnce()
  expect(setup.captureCharFrame()).toContain("Error: root")
  expect(errors).toHaveBeenCalledTimes(1)
  broken = false
  flushSync(() => root.render(element))
  await setup.renderOnce()
  expect(setup.captureCharFrame()).toContain("healthy")
})

test("render, render, and destroy in one tick log no error", async () => {
  using errors = spyOn(console, "error")
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // act() runs the work that the renders queued only after destroy(), when it leaves the callback.
  await act(async () => {
    root.render(<box />)
    root.render(<box />)
    setup.renderer.destroy()
  })
  expect(errors).not.toHaveBeenCalled()
})

// Tearing down a testRender() renderer, either way, unmounts inside act() and so logs no act warning.
test.each(["destroy", "dispose"] as const)("testRender %s logs no error", async (teardown) => {
  using errors = spyOn(console, "error")
  const rendered = await testRender(<text>static</text>, { width: 8, height: 1 })
  await (teardown === "destroy" ? rendered.renderer.destroy() : rendered.dispose())
  expect(errors).not.toHaveBeenCalled()
})

// A transition that suspends keeps the committed page on screen, marked pending, until its data arrives.
test("a suspending transition keeps the previous page visible", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const next = Promise.withResolvers<string>()
  let navigate!: () => void
  function Page() {
    const [pending, startTransition] = useTransition()
    const [page, setPage] = useState<Promise<string>>()
    navigate = () => startTransition(() => setPage(next.promise))
    return <text>{`${pending ? "pending " : ""}${page ? use(page) : "first"}`}</text>
  }
  await act(async () =>
    root.render(
      <Suspense fallback={<text>loading</text>}>
        <Page />
      </Suspense>,
    ),
  )
  await act(async () => navigate())
  await setup.renderOnce()
  expect(setup.captureCharFrame().trim()).toBe("pending first")
  await act(async () => next.resolve("second"))
  await setup.renderOnce()
  expect(setup.captureCharFrame().trim()).toBe("second")
})

test("handlers see the state the previous key of the same read set", () => {
  const submits: string[][] = []
  let state = ""
  // Registered before the root, as a keymap is: it must see the committed state too.
  setup.renderer.keyInput.on("keypress", (key) => key.name === "return" && submits.push([state]))
  function App() {
    const [value, setValue] = useState("")
    state = value
    return <input focused onInput={setValue} onSubmit={(next) => submits.at(-1)!.push(value, next)} />
  }
  flushSync(() => root.render(<App />))
  // Each read of 1..4 characters plus Enter: both handlers see the value Enter submits.
  for (let n = 1; n <= 4; n++) setup.renderer.stdin.emit("data", Buffer.from("x".repeat(n) + "\r"))
  expect(submits).toHaveLength(4)
  expect(submits).toEqual(submits.map(([, , next]) => [next, next, next]))
})
