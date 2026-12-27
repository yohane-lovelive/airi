import type { Object3D, Texture } from 'three'

import { MMDToonMaterial } from '@moeru/three-mmd/materials/toon'
import { Mesh } from 'three'

/** One pixel holds four bytes, and the smaller copies for the distance add a third. */
const BYTES_PER_PIXEL = 4 * 4 / 3
/** The largest sides to try, from sharp to small. The last one applies also when it does not fit the budget. */
const SIDE_LIMITS = [4096, 2048, 1024, 512] as const

interface Size { width: number, height: number }

function fitted({ width, height }: Size, limit: number): Size {
  const scale = Math.min(1, limit / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * The largest side that a texture can keep, so that all textures together fit the video memory in `budget` bytes.
 *
 * One limit for all of them makes only the largest ones smaller. Those are the ones that a small screen cannot show.
 */
export function chooseTextureLimit(sizes: readonly Size[], budget: number): number {
  return SIDE_LIMITS.find((limit) => {
    const pixels = sizes.map(size => fitted(size, limit)).reduce((sum, { width, height }) => sum + width * height, 0)
    return pixels * BYTES_PER_PIXEL <= budget
  }) ?? SIDE_LIMITS.at(-1)!
}

/** The color and sphere textures of a model. Its toon ramps have only a few pixels. */
export function mmdTextures(root: Object3D): Texture[] {
  const textures = new Set<Texture>()
  root.traverse((object) => {
    if (!(object instanceof Mesh))
      return
    for (const material of [object.material].flat()) {
      if (!(material instanceof MMDToonMaterial))
        continue
      for (const texture of [material.map, material.sphereMap]) {
        if (texture)
          textures.add(texture)
      }
    }
  })
  return [...textures]
}

/**
 * Makes the largest textures of a model smaller until all fit the video memory in `budget` bytes.
 *
 * Call it before the first frame. A texture that reached the GPU keeps its size there. A texture without an image, after
 * a failed load, stays as it is.
 */
export async function shrinkMMDTextures(root: Object3D, budget: number): Promise<void> {
  // A TGA file gives raw pixels without an element, and few models have one. It counts, but it keeps its size.
  const textures = mmdTextures(root).filter(texture => texture.image)
  const limit = chooseTextureLimit(textures.map(texture => texture.image as Size), budget)
  // One at a time: each large image needs its full size in memory for a moment.
  for (const texture of textures) {
    const image: unknown = texture.image
    if (!(image instanceof HTMLImageElement) || Math.max(image.width, image.height) <= limit)
      continue
    const { width, height } = fitted(image, limit)
    // Without these options, the browser darkens the edges of transparent parts and changes the colors.
    texture.image = await createImageBitmap(image, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    texture.needsUpdate = true
  }
}
