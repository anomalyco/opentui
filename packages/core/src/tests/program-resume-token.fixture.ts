// Child of the program resume token test: a renderer over process.stdout, created without OSC7577_TOKEN in the
// environment, takes the token from argv. Each result goes to stderr; reports go to stdout.
import { Readable } from "node:stream"
import { writeSync } from "node:fs"
import { createCliRenderer } from "../renderer.js"

const stdin = new Readable({ read() {} }) as NodeJS.ReadStream & {
  setRawMode: (enabled: boolean) => NodeJS.ReadStream
}
stdin.setRawMode = () => stdin

const renderer = await createCliRenderer({
  width: 20,
  height: 10,
  stdin,
  stdout: process.stdout,
  bufferedOutput: "stdout",
  remote: true,
})
const results = [renderer.setProgramResume({ argv: ["unset"] })]
renderer.setProgramResumeToken(process.argv[2]!)
// An empty token is none, so it keeps the one above.
renderer.setProgramResumeToken("")
// The report made without a token was not kept: resume sends nothing.
await renderer.suspend()
await renderer.resume()
results.push(renderer.setProgramResume({ argv: ["fixture"] }))
await renderer.idle()
writeSync(process.stderr.fd, results.join(","))
renderer.destroy()
process.exit(0)
