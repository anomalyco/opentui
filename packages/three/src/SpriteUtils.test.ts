import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Jimp } from "jimp"
import { Group, Object3D, Scene, type Sprite } from "three"
import { SpriteUtils } from "./SpriteUtils.js"

function assertWorldMatrixUpdates(sprite: Sprite, aspectRatio: number): void {
  const scene = new Scene()
  const group = new Group()
  group.position.set(10, 20, 30)
  group.updateMatrix()
  group.matrixAutoUpdate = false
  scene.add(group)
  scene.updateMatrix()
  scene.matrixAutoUpdate = false

  const child = new Object3D()
  child.position.set(0, 1, 0)
  sprite.add(child)

  sprite.position.set(1, 2, 3)
  sprite.scale.set(2, 4, 1)
  group.add(sprite)

  scene.updateMatrixWorld()

  expect(sprite.matrixWorldNeedsUpdate).toBe(false)
  expect(sprite.matrixWorld.elements[12]).toBeCloseTo(11)
  expect(sprite.matrixWorld.elements[13]).toBeCloseTo(22)
  expect(sprite.matrixWorld.elements[14]).toBeCloseTo(33)
  expect(sprite.matrixWorld.elements[0]).toBeCloseTo(2 * aspectRatio)
  expect(sprite.matrixWorld.elements[5]).toBeCloseTo(4)
  expect(sprite.matrixWorld.elements[10]).toBeCloseTo(1)
  expect(child.matrixWorld.elements[13]).toBeCloseTo(26)

  sprite.position.set(4, 5, 6)
  sprite.scale.set(3, 5, 2)
  sprite.rotation.z = Math.PI / 2

  sprite.updateMatrix()
  expect(sprite.matrixWorldNeedsUpdate).toBe(true)

  scene.updateMatrixWorld()

  expect(sprite.matrixWorldNeedsUpdate).toBe(false)
  expect(sprite.matrixWorld.elements[12]).toBeCloseTo(14)
  expect(sprite.matrixWorld.elements[13]).toBeCloseTo(25)
  expect(sprite.matrixWorld.elements[14]).toBeCloseTo(36)
  expect(sprite.matrixWorld.elements[0]).toBeCloseTo(0)
  expect(sprite.matrixWorld.elements[1]).toBeCloseTo(3 * aspectRatio)
  expect(sprite.matrixWorld.elements[4]).toBeCloseTo(-5)
  expect(sprite.matrixWorld.elements[5]).toBeCloseTo(0)
  expect(sprite.matrixWorld.elements[10]).toBeCloseTo(2)
  expect(child.matrixWorld.elements[12]).toBeCloseTo(9)
  expect(child.matrixWorld.elements[13]).toBeCloseTo(25)
}

test("SpriteUtils.fromFile and sheetFromFile mark matrixWorldNeedsUpdate in overridden updateMatrix", async () => {
  const dir = mkdtempSync(join(tmpdir(), "opentui-sprite-test-"))
  const imagePath = join(dir, "sprite.png")
  try {
    const image = new Jimp({ width: 6, height: 2, color: 0xffffffff })
    await image.write(imagePath as `${string}.${string}`)

    const sprite = await SpriteUtils.fromFile(imagePath)
    assertWorldMatrixUpdates(sprite, 3)

    const sheetSprite = await SpriteUtils.sheetFromFile(imagePath, 2)
    assertWorldMatrixUpdates(sheetSprite, 1.5)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
