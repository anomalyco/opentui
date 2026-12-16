import { CliRenderEvents } from "@opentui/core"
import { createTestRenderer, type TestRendererOptions } from "@opentui/core/testing"
import { act, type ReactNode } from "react"
import { createRoot } from "./reconciler/renderer.js"

function setIsReactActEnvironment(isReactActEnvironment: boolean) {
  // @ts-expect-error - this is a test environment
  globalThis.IS_REACT_ACT_ENVIRONMENT = isReactActEnvironment
}

export async function testRender(node: ReactNode, testRendererOptions: TestRendererOptions) {
  setIsReactActEnvironment(true)

  const testSetup = await createTestRenderer({
    ...testRendererOptions,
    onDestroy() {
      testRendererOptions.onDestroy?.()
      setIsReactActEnvironment(false)
    },
  })

  const root = createRoot(testSetup.renderer)
  // Added before render() adds the root's own unmount, so the root unmounts inside act() and that one finds nothing.
  testSetup.renderer.once(CliRenderEvents.DESTROY, () => act(() => root.unmount()))
  act(() => root.render(node))

  return testSetup
}
