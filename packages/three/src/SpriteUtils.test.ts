import { expect, spyOn, test } from "bun:test"
import { DataTexture } from "three"
import { SpriteUtils } from "./SpriteUtils.js"
import { TextureUtils } from "./TextureUtils.js"

// Without a parent, a sprite's world matrix is its own matrix.
test("a moved sprite updates its world matrix", async () => {
  using _ = spyOn(TextureUtils, "fromFile").mockResolvedValue(new DataTexture(null, 6, 2))
  for (const sprite of [await SpriteUtils.fromFile(""), await SpriteUtils.sheetFromFile("", 2)]) {
    sprite.position.x = 5
    sprite.updateMatrixWorld()
    expect(sprite.matrixWorld.elements).toEqual(sprite.matrix.elements)
  }
})
