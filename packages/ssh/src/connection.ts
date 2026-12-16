import type { AuthContext, ClientInfo, Connection } from "ssh2"
import type { Authenticator } from "./auth.js"
import { createSessionBridge, DEFAULT_PTY, isClientEnvValue, type PtyInfo, type SessionBridge } from "./bridge.js"
import { type RuntimeMiddleware, runSession } from "./run-session.js"
import { ignoreErrors, type SafeInvoke } from "./safe.js"
import type { Identity, RemoteAddress, SessionHandler } from "./types.js"
import type { ResolvedSessionLimits } from "./runtime.js"

/** What the connection handler needs from the resolved runtime and sealed chain. */
export interface ConnectionDependencies {
  authenticator: Authenticator
  middlewares: RuntimeMiddleware[]
  handler: SessionHandler
  safe: SafeInvoke
  idleTimeoutMs: number | undefined
  maxTimeoutMs: number | undefined
  sessionLimits: ResolvedSessionLimits
}

// Client `env` requests that describe its terminal.
const CLIENT_ENV_KEYS = new Set(["COLORTERM", "OPENTUI_FORCE_TRUECOLOR", "TERM_PROGRAM", "TERM_PROGRAM_VERSION"])

const normalizeAddress = (address: string | undefined): string => {
  if (!address) return "unknown"
  return address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address
}

const toRemoteAddress = (address: string | undefined, port: number | undefined): RemoteAddress => ({
  address: normalizeAddress(address),
  ...(typeof port === "number" ? { port } : {}),
})

/**
 * The per-connection ssh2 authentication → session → shell lifecycle.
 * `onConnection` is the ssh2 `Server` connection listener; `closeAll` drains
 * tracked bridges then sockets for `Server.close()`. Bridge/client tracking
 * lives here because this is what spawns the sessions.
 */
export function createConnectionHandler(dependencies: ConnectionDependencies): {
  onConnection: (client: Connection, info: ClientInfo) => void
  closeAll: () => Promise<void>
  setAccepting: (accepting: boolean) => void
} {
  const { authenticator, middlewares, handler, safe, idleTimeoutMs, maxTimeoutMs, sessionLimits } = dependencies
  const clients = new Set<Connection>()
  const bridges = new Map<SessionBridge, { client: Connection; release: () => void }>()
  let activeSessions = 0
  let acceptingSessions = false

  const onConnection = (client: Connection, info: ClientInfo) => {
    clients.add(client)
    let connected = true
    let connectionSessions = 0
    const socket = client._sock
    // ssh2 reads on while its answers wait. Before login, let the client read them first.
    const waitForClient = () => {
      if (socket.writableLength > 64 * 1024) socket.pause()
    }
    socket.on("data", waitForClient)
    socket.on("drain", () => socket.resume())
    socket.on("finish", () => socket.resume()) // An ending socket never drains.

    // Updated once authentication accepts a real identity.
    let identity: Identity = { method: "none", username: "unknown" }
    // Remote address from ssh2's public, typed `info`. (The local address isn't on
    // `ClientInfo` and ssh2 exposes no public accessor, so we don't surface it.)
    const remoteAddress = toRemoteAddress(info.ip, info.port)

    const answerLogin = async (ctx: AuthContext) => {
      const outcome = await authenticator.handle(ctx)
      if (!connected) return
      if (outcome.type === "reject") return ctx.reject(outcome.methods)
      if (outcome.type === "accept") identity = outcome.identity
      // ssh2 reads an offered `rsa-sha2-256` or `rsa-sha2-512` as `ssh-rsa` plus a hash, and would answer `ssh-rsa`.
      // The answer must name the offered algorithm (RFC 4252 section 7); OpenSSH 10.6 disconnects otherwise.
      if (outcome.type === "acceptProbe" && ctx.method === "publickey" && ctx.hashAlgo) {
        ctx.key.algo = ctx.hashAlgo.replace("sha", "rsa-sha2-")
      }
      return ctx.accept()
    }
    // ssh2 throws when it can't answer a malformed or out-of-order request. Only this client may be lost.
    client.on("authentication", (ctx) =>
      answerLogin(ctx).catch((err) => {
        safe.report(err)
        ignoreErrors(() => client.end())
      }),
    )

    client.on("ready", () => {
      socket.removeListener("data", waitForClient)
      client.on("session", (acceptSession) => {
        const sshSession = acceptSession()
        let pty: PtyInfo = DEFAULT_PTY
        const env: Record<string, string> = {}
        let activeBridge: SessionBridge | undefined

        // A request after the shell would miss the renderer environment, which the bridge copies at creation.
        sshSession.on("env", (accept, reject, info) => {
          if (activeBridge || !CLIENT_ENV_KEYS.has(info.key) || !isClientEnvValue(info.val)) return reject?.()
          env[info.key] = info.val
          accept?.()
        })

        sshSession.on("pty", (accept, _reject, info) => {
          // `term` typed via ssh2-augment.d.ts (@types/ssh2 omits it at this version).
          pty = {
            term: info.term ?? "",
            cols: info.cols,
            rows: info.rows,
            hasPty: true,
          }
          accept?.()
        })

        // SIGWINCH is process.stdout-only; forward ssh2 window-change manually.
        sshSession.on("window-change", (accept, _reject, info) => {
          accept?.()
          activeBridge?.resize(info.cols, info.rows)
        })

        sshSession.on("shell", (accept, reject) => {
          if (
            !connected ||
            !acceptingSessions ||
            connectionSessions >= sessionLimits.perConnection ||
            activeSessions >= sessionLimits.global
          ) {
            reject?.()
            return
          }

          connectionSessions++
          activeSessions++
          let released = false
          const release = () => {
            if (released) return
            released = true
            connectionSessions--
            activeSessions--
          }

          let channel: ReturnType<typeof accept> | undefined
          try {
            channel = accept()
            // ssh2 would never finish a write to this channel, and would block the whole server.
            if (channel.outgoing.packetSize === 0) throw new Error("the client's channel accepts no data")
            // Keep each shell's teardown tied to its own bridge; `activeBridge` may
            // be replaced if the client opens another shell on the same SSH session.
            const shellBridge = createSessionBridge(channel, {
              pty,
              env,
              identity,
              idleTimeoutMs,
              maxTimeoutMs,
              safe,
              remoteAddress,
            })
            activeBridge = shellBridge
            bridges.set(shellBridge, { client, release })
            // Session close precedes channel end/finish, which can be blocked in both directions.
            const onSessionClose = () => {
              void shellBridge.disconnect()
            }
            sshSession.once("close", onSessionClose)
            shellBridge.session.onClose(() => {
              void shellBridge.destroy().finally(() => {
                sshSession.removeListener("close", onSessionClose)
                bridges.delete(shellBridge)
                release()
              })
            })
            runSession(middlewares, handler, shellBridge, safe)
          } catch (error) {
            const acceptedChannel = channel
            if (acceptedChannel) ignoreErrors(() => acceptedChannel.close())
            release()
            safe.report(error)
          }
        })
      })
    })

    client.on("close", () => {
      connected = false
      clients.delete(client)
      for (const [bridge, owner] of bridges) {
        if (owner.client === client) void bridge.disconnect()
      }
    })
    client.on("error", (err: Error) => safe.report(err))
    // Nagle would hold a frame's later packets until the client's delayed ACK. Set it
    // after the close/error handlers so a failure takes the normal cleanup path.
    void safe(() => client.setNoDelay(true))
  }

  const closeAll = async () => {
    acceptingSessions = false
    await Promise.all([...bridges.keys()].map((bridge) => bridge.destroy()))
    for (const { release } of bridges.values()) release()
    bridges.clear()
    for (const client of clients) {
      ignoreErrors(() => client.end())
      // Force the socket shut: client.end() is a graceful half-close that hangs
      // net.Server.close() if the peer is already gone.
      ignoreErrors(() => client._sock.destroy())
    }
    clients.clear()
  }

  return {
    onConnection,
    closeAll,
    setAccepting(accepting) {
      acceptingSessions = accepting
    },
  }
}
