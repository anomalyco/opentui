import type { RootRenderable } from "@opentui/core"
import ReactReconciler from "react-reconciler"
import { ConcurrentRoot } from "react-reconciler/constants.js"
import { hostConfig } from "./host-config.js"

// In development, react-reconciler 0.33 records performance measures and never clears them. It records none if
// console.timeStamp is missing when the reconciler is created. Delete this function with 0.34, which clears them.
function createReconciler() {
  const { timeStamp } = console
  console.timeStamp = undefined!
  try {
    return ReactReconciler(hostConfig)
  } finally {
    console.timeStamp = timeStamp
  }
}

export const reconciler = createReconciler()

if (process.env["DEV"] === "true") {
  try {
    await import("./devtools.js")
  } catch (error: any) {
    if (error.code === "ERR_MODULE_NOT_FOUND") {
      console.warn(
        `
The environment variable DEV is set to true, so opentui tried to import \`react-devtools-core\`,
but this failed as it was not installed. Debugging with React DevTools requires it.

To install use this command:

$ bun add react-devtools-core@7 -d
        `.trim() + "\n",
      )
    } else {
      throw error
    }
  }
}

// Inject into DevTools - this is safe to call even if devtools isn't connected
// @ts-expect-error the types for `react-reconciler` are not up to date with the library.
reconciler.injectIntoDevTools()

export function createContainer(root: RootRenderable) {
  return reconciler.createContainer(
    root,
    ConcurrentRoot,
    null,
    false,
    null,
    "",
    console.error,
    console.error,
    console.error,
    () => {},
  )
}
