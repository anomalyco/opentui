import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { BoxRenderable } from "../renderables/Box.js"
import { TextareaRenderable } from "../renderables/Textarea.js"
import { createTestRenderer, type TestRenderer } from "../testing.js"

describe("renderer cursor state", () => {
  let renderer: TestRenderer
  let renderOnce: () => Promise<void>
  let captureCharFrame: () => string

  beforeEach(async () => {
    ;({ renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 20, height: 10 }))
  })

  afterEach(() => {
    renderer.destroy()
  })

  test("setCursorPosition preserves the terminal cursor style by default", () => {
    expect(renderer.getCursorState().style).toBe("default")

    renderer.setCursorPosition(4, 2)

    const cursorState = renderer.getCursorState()
    expect(cursorState.x).toBe(4)
    expect(cursorState.y).toBe(2)
    expect(cursorState.visible).toBe(true)
    expect(cursorState.style).toBe("default")
  })

  test.each(["word", "char"] as const)("keeps the cursor inside a full %s-wrapped row", async (wrapMode) => {
    const box = new BoxRenderable(renderer, { width: 12, height: 5, border: true })
    const editor = new TextareaRenderable(renderer, { width: 10, height: 3, wrapMode })
    box.add(editor)
    renderer.root.add(box)
    editor.focus()
    await renderOnce()

    editor.insertText("0123456789")
    await renderOnce()
    expect(captureCharFrame()).toContain("│0123456789│")
    expect(renderer.getCursorState()).toMatchObject({ x: 11, y: 2, visible: true })

    editor.insertText("a")
    await renderOnce()
    expect(captureCharFrame()).toContain("│a         │")
    expect(renderer.getCursorState()).toMatchObject({ x: 3, y: 3, visible: true })
  })
})
