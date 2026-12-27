import { MMDToonMaterial } from '@moeru/three-mmd/materials/toon'
import { BoxGeometry, Mesh, Texture } from 'three'
import { describe, expect, it } from 'vitest'

import { chooseTextureLimit, shrinkMMDTextures } from './mmd-textures'

const MEGABYTE = 1024 * 1024

async function createImage(width: number, height: number, color: string) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const context = canvas.getContext('2d')!
  context.fillStyle = color
  context.fillRect(0, 0, width, height)
  const image = new Image()
  image.src = canvas.toDataURL()
  await image.decode()
  return image
}

describe('chooseTextureLimit', () => {
  it('keeps the size of textures that fit', () => {
    expect(chooseTextureLimit([{ width: 2048, height: 2048 }], 64 * MEGABYTE)).toBe(4096)
  })

  it('lowers the limit until all textures fit together', () => {
    const large = Array.from({ length: 4 }, () => ({ width: 4096, height: 4096 }))

    expect(chooseTextureLimit(large, 100 * MEGABYTE)).toBe(2048)
    expect(chooseTextureLimit(large, 30 * MEGABYTE)).toBe(1024)
    expect(chooseTextureLimit(large, MEGABYTE)).toBe(512)
  })
})

describe('shrinkMMDTextures', () => {
  it('makes only the largest textures smaller, keeps their shape, and treats a shared texture once', async () => {
    const large = new Texture(await createImage(2048, 1024, 'red'))
    const small = new Texture(await createImage(256, 256, 'blue'))
    const mesh = new Mesh(new BoxGeometry(), [
      new MMDToonMaterial({ map: large }),
      new MMDToonMaterial({ map: large, sphereMap: small }),
    ])
    const { version } = large

    await shrinkMMDTextures(mesh, 4 * MEGABYTE)

    expect(large.image).toMatchObject({ width: 1024, height: 512 })
    expect(large.version).toBe(version + 1)
    expect(small.image).toBeInstanceOf(HTMLImageElement)
    expect(small.image).toMatchObject({ width: 256, height: 256 })
  })

  it('leaves a texture whose file is missing', async () => {
    const mesh = new Mesh(new BoxGeometry(), new MMDToonMaterial({ map: new Texture() }))

    await expect(shrinkMMDTextures(mesh, 1)).resolves.toBeUndefined()
  })
})
