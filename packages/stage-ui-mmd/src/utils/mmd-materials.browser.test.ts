import { MMDToonMaterial } from '@moeru/three-mmd/materials/toon'
import { Color, DirectionalLight, Mesh, PerspectiveCamera, PlaneGeometry, Scene, Texture, WebGLRenderer } from 'three'
import { describe, expect, it, onTestFinished } from 'vitest'

import { MMDPhysicalLighting } from '../composables/mmd/physical-lighting'
import { DEFAULT_MMD_GRAPHICS_ADJUSTMENTS, resolveMMDLighting } from './mmd-graphics'
import { applyMMDRenderMode } from './mmd-materials'

/** Draws a flat piece of cloth under the default studio light. Returns the color of its middle, 0 to 255. */
function drawCloth(color: Color, sheen: number) {
  const renderer = new WebGLRenderer({ canvas: document.createElement('canvas'), alpha: true })
  renderer.setSize(32, 32, false)
  const scene = new Scene()
  const lighting = new MMDPhysicalLighting(renderer, scene, new DirectionalLight())
  const toon = new MMDToonMaterial({ ambient: new Color(0, 0, 0), color, name: 'スカート', opacity: 1, shininess: 16, specular: new Color(0, 0, 0), toonMap: new Texture(), transparent: false })
  // A plane has no SDEF weights.
  toon.defines = { ...toon.defines, MMD_USE_SDEF: 0 }
  const cloth = new Mesh(new PlaneGeometry(4, 4), [toon])
  cloth.geometry.addGroup(0, 6, 0)
  cloth.position.z = -2
  scene.add(cloth)
  onTestFinished(() => {
    lighting.dispose()
    renderer.dispose()
  })

  applyMMDRenderMode(cloth, 'hybrid', { 0: { sheen } })
  expect(cloth.material[0]).toHaveProperty('sheen', sheen)
  lighting.apply(resolveMMDLighting('hybrid', { ...DEFAULT_MMD_GRAPHICS_ADJUSTMENTS, shadows: false }))
  renderer.render(scene, new PerspectiveCamera())

  const gl = renderer.getContext()
  expect(gl.getError()).toBe(gl.NO_ERROR)
  const pixel = new Uint8Array(4)
  gl.readPixels(16, 16, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  return [...pixel]
}

describe('cloth under the studio light', () => {
  // ROOT CAUSE:
  //
  // The sheen of a physical material was white for each surface. It added the same light to black and to bright cloth,
  // so a black dress looked gray.
  //
  // We fixed this by tinting the sheen with the surface color in the shader.
  it('gets no light from its sheen when it is black', () => {
    expect(drawCloth(new Color(0, 0, 0), 1)).toEqual(drawCloth(new Color(0, 0, 0), 0))
  })

  it('gets light in its own color from its sheen', () => {
    const [plainRed, plainGreen, plainBlue] = drawCloth(new Color(0.3, 0, 0), 0)
    const [red, green, blue] = drawCloth(new Color(0.3, 0, 0), 1)

    expect(red).toBeGreaterThan(plainRed)
    expect(green).toBeLessThanOrEqual(plainGreen)
    expect(blue).toBeLessThanOrEqual(plainBlue)
  })
})
