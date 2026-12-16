import { EventEmitter } from "node:events"
import { expect, test } from "bun:test"
import type { TerminalCapabilities } from "@opentui/core"
import type { AuthContext, ClientInfo, Connection } from "ssh2"
import type { AuthOutcome } from "../../auth.js"
import { CLIENT_ENV_VALUE_BYTES_MAX } from "../../bridge.js"
import { createConnectionHandler } from "../../connection.js"
import { createSafeInvoke } from "../../safe.js"
import { deferred, TestChannel, waitFor } from "../support.js"

type HandlerOptions = Parameters<typeof createConnectionHandler>[0]

const clientInfo = { ip: "127.0.0.1", port: 1234 } as ClientInfo
const accept = async (): Promise<AuthOutcome> => ({ type: "accept", identity: { method: "none", username: "x" } })
const reject = async (): Promise<AuthOutcome> => ({ type: "reject", methods: ["none"] })

function testHandler(options: Partial<HandlerOptions> & { handle?: HandlerOptions["authenticator"]["handle"] } = {}) {
  const { handle = reject, ...rest } = options
  return createConnectionHandler({
    authenticator: { advertisedMethods: () => ["none"], authenticate: reject, handle },
    middlewares: [],
    handler: () => {},
    safe: createSafeInvoke(() => {}),
    idleTimeoutMs: undefined,
    maxTimeoutMs: undefined,
    sessionLimits: { perConnection: 1, global: 1 },
    ...rest,
  })
}

/** ssh2 client `Connection` stand-in that counts `end()` and socket destruction. */
function testClient(setNoDelay: (this: EventEmitter, enabled: boolean) => void = () => {}) {
  const calls = { end: 0, destroy: 0 }
  const client = Object.assign(new EventEmitter(), {
    setNoDelay,
    end: () => void calls.end++,
    _sock: Object.assign(new TestChannel(), { destroy: () => void calls.destroy++ }),
  }) as unknown as Connection
  return { client, calls }
}

/** Sends `shell`, `pty=TERM`, and `KEY=value` env requests on a new ssh2 session and counts the server's answers. */
function requestShell(client: Connection, channel: unknown = new TestChannel(), requests = "shell") {
  const result = { accepted: 0, rejected: 0 }
  const sshSession = new EventEmitter()
  client.emit("session", () => sshSession)
  for (const request of requests.split(" ")) {
    const [key, val = ""] = request.split("=")
    const type = key === "shell" || key === "pty" ? key : "env"
    sshSession.emit(
      type,
      () => {
        result.accepted++
        return channel
      },
      () => result.rejected++,
      type === "pty" ? { term: val, cols: 80, rows: 24 } : { key, val },
    )
  }
  return result
}

test("each accepted connection disables Nagle's algorithm", async () => {
  const errors: unknown[] = []
  const noDelay: boolean[] = []
  const { client } = testClient((enabled) => noDelay.push(enabled))
  const handler = testHandler({ safe: createSafeInvoke((error) => errors.push(error)) })
  try {
    handler.onConnection(client, clientInfo)
    expect(noDelay).toEqual([true])
    expect(errors).toEqual([])
  } finally {
    await handler.closeAll()
  }
})

test("a no-delay transport failure preserves connection cleanup", async () => {
  const failure = new Error("custom transport failure")
  const errors: unknown[] = []
  const { client, calls } = testClient(function () {
    this.emit("close")
    throw failure
  })
  const handler = testHandler({ safe: createSafeInvoke((error) => errors.push(error)) })
  try {
    expect(() => handler.onConnection(client, clientInfo)).not.toThrow()
    expect(errors).toEqual([failure])
  } finally {
    await handler.closeAll()
  }
  expect(calls).toEqual({ end: 0, destroy: 0 })
})

test("an authentication decision is ignored after the connection closes", async () => {
  const started = deferred<void>()
  const decision = deferred<void>()
  let accepts = 0
  let rejects = 0
  const { client } = testClient()
  const handler = testHandler({
    sessionLimits: { perConnection: 1, global: 100 },
    async handle() {
      started.resolve()
      await decision.promise
      return { type: "accept", identity: { method: "none", username: "late" } }
    },
  })
  handler.onConnection(client, clientInfo)
  handler.setAccepting(true)
  client.emit("authentication", {
    method: "none",
    username: "late",
    accept: () => accepts++,
    reject: () => rejects++,
  } as unknown as AuthContext)
  await started.promise
  client.emit("close")
  decision.resolve()
  await Promise.resolve()
  await Promise.resolve()

  expect(accepts).toBe(0)
  expect(rejects).toBe(0)
})

test("native closeAll force-closes a client that never drains", async () => {
  const errors: unknown[] = []
  const channel = new TestChannel()
  channel.hold()
  const { client, calls } = testClient()
  const handler = testHandler({
    handle: accept,
    middlewares: [(session) => session.write("never drains")],
    safe: createSafeInvoke((error) => errors.push(error)),
    sessionLimits: { perConnection: 1, global: 100 },
  })
  handler.onConnection(client, clientInfo)
  handler.setAccepting(true)
  client.emit("ready")
  requestShell(client, channel)
  await Promise.resolve()
  await Promise.resolve()

  await handler.closeAll()
  expect(calls.destroy).toBe(1)
  expect(channel.exits).toEqual([1])
  expect(errors.map((error) => (error as Error).message)).toEqual([
    "NativeSession graceful close timed out; output cancelled without restoration",
  ])
})

test("closeAll rejects late shells while waiting for a logically closed bridge's write acknowledgement", async () => {
  const channel = new TestChannel()
  channel.hold()
  const { client, calls } = testClient()
  const handler = testHandler({
    handle: accept,
    middlewares: [(session) => session.write("pending")],
    sessionLimits: { perConnection: 2, global: 2 },
  })
  handler.onConnection(client, clientInfo)
  handler.setAccepting(true)
  client.emit("ready")
  requestShell(client, channel)
  await waitFor(() => channel.pendingWrite)

  let closed = false
  const closing = handler.closeAll().then(() => {
    closed = true
  })
  await Promise.resolve()
  expect(requestShell(client, channel)).toEqual({ accepted: 0, rejected: 1 })
  expect(closed).toBe(false)
  expect(calls.end).toBe(0)
  channel.release()
  await closing
  expect(calls.end).toBe(1)
})

test("a shell that fails to start, or whose channel accepts no data, is refused and frees its slot", () => {
  const errors: unknown[] = []
  const { client } = testClient()
  const handler = testHandler({ handle: accept, safe: createSafeInvoke((error) => errors.push(error)) })
  handler.onConnection(client, clientInfo)
  handler.setAccepting(true)
  client.emit("ready")

  const broken = { outgoing: { packetSize: 1 } }
  const noData = new TestChannel()
  noData.outgoing.packetSize = 0
  for (const channel of [noData, broken, noData]) {
    expect(requestShell(client, channel)).toEqual({ accepted: 1, rejected: 0 })
  }
  expect(errors).toHaveLength(3)
  expect(noData.closeCalls).toBe(2)
})

test("per-connection and global limits reject before accepting a shell", async () => {
  const handler = testHandler({
    handle: accept,
    middlewares: [() => new Promise(() => {})],
    sessionLimits: { perConnection: 1, global: 2 },
  })
  handler.setAccepting(true)
  const connect = () => {
    const { client } = testClient()
    handler.onConnection(client, clientInfo)
    client.emit("ready")
    return client
  }

  const firstClient = connect()
  expect(requestShell(firstClient)).toEqual({ accepted: 1, rejected: 0 })
  expect(requestShell(firstClient)).toEqual({ accepted: 0, rejected: 1 })
  expect(requestShell(connect())).toEqual({ accepted: 1, rejected: 0 })
  expect(requestShell(connect())).toEqual({ accepted: 0, rejected: 1 })

  await handler.closeAll()
})

test("only before login, a client that leaves answers unread is not read from until it catches up", async () => {
  for (const state of ["connected", "ending", "logged in"]) {
    const { client } = testClient()
    const socket = client._sock as unknown as TestChannel
    testHandler().onConnection(client, clientInfo)
    if (state === "logged in") client.emit("ready")
    socket.hold()
    socket.write(Buffer.alloc(1 << 20))
    if (state === "ending") socket.end()
    socket.emit("data")
    expect(socket.isPaused()).toBe(state !== "logged in")
    client.emit("ready")
    socket.release()
    await waitFor(() => !socket.isPaused(), 1000)
  }
})

const wide = "é".repeat(CLIENT_ENV_VALUE_BYTES_MAX / 2)

test.each([
  ["a PTY sends its TERM", "pty=xterm-256color shell", "2/0", "none unicode ansi256"],
  ["a GNU screen TERM", "pty=screen-256color COLORTERM=truecolor shell", "3/0", "screen wcwidth ansi256"],
  ["forced truecolor", "pty=screen-256color OPENTUI_FORCE_TRUECOLOR=1 shell", "3/0", "screen wcwidth rgb ansi256"],
  ["a tmux TERM", "pty=tmux-256color shell", "2/0", "tmux wcwidth ansi256"],
  ["repeated COLORTERM", "COLORTERM=0 COLORTERM=truecolor pty=xterm-256color shell", "4/0", "none unicode rgb ansi256"],
  ["program", "pty=xterm TERM_PROGRAM=vscode TERM_PROGRAM_VERSION=1 shell", "4/0", "none wcwidth hyperlinks vscode/1"],
  ["Ghostty", "pty=xterm TERM_PROGRAM=ghostty TERM_PROGRAM_VERSION=1.3.1 shell", "4/0", "none unicode ghostty/1.3.1"],
  ["other keys", "pty=xterm TERM=xterm-kitty VTE_VERSION=7600 FORCE_HYPERLINK=1 shell", "2/3", "none unicode"],
  ["byte bound", `pty=${wide} TERM_PROGRAM=x${wide} COLORTERM=truecolor shell`, "3/1", "none unicode rgb ansi256"],
  ["TERM over the byte bound", `pty=x${wide} COLORTERM=truecolor shell`, "3/0", "none unicode"],
  ["no PTY", "COLORTERM=truecolor shell", "2/0", "none unicode"],
  ["a NUL in TERM", "pty=xterm-256color\0 COLORTERM=truecolor shell", "3/0", "none unicode"],
  ["a NUL in a value", "pty=xterm-256color COLORTERM=truecolor\0 shell", "2/1", "none unicode ansi256"],
  ["env after the shell", "pty=xterm-256color shell COLORTERM=truecolor", "2/1", "none unicode ansi256"],
])("client terminal environment: %s", async (_name, requests, replies, expected) => {
  let caps: TerminalCapabilities | undefined
  const { client } = testClient()
  const handler = testHandler({ handle: accept, handler: (session) => void (caps = session.renderer.capabilities!) })
  handler.onConnection(client, clientInfo)
  handler.setAccepting(true)
  client.emit("ready")
  try {
    const { accepted, rejected } = requestShell(client, new TestChannel(), requests)
    expect(`${accepted}/${rejected}`).toBe(replies)
    await waitFor(() => caps !== undefined)
    const { multiplexer, unicode, rgb, ansi256, hyperlinks, terminal } = caps!
    const enabled = Object.entries({ rgb, ansi256, hyperlinks }).filter(([, on]) => on)
    const program = terminal.name ? [`${terminal.name}/${terminal.version}`] : []
    const received = [multiplexer, unicode, ...enabled.map(([name]) => name), ...program].join(" ")
    expect(received).toBe(expected)
  } finally {
    await handler.closeAll()
  }
})
