import type { HandPropKind, PropBody } from '@proj-airi/stage-shared/body-motion'
import type { Bone, Scene, SkinnedMesh } from 'three'

import type { MorphController } from '../composables/mmd/morph'

import { GestureExtras, handPropParts } from '@proj-airi/stage-shared/body-motion'
import { BoxGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Vector3 } from 'three'

import { disposeMMDObject } from './mmd-materials'

function handPropGroup(kind: HandPropKind) {
  const group = new Group()
  group.matrixAutoUpdate = false
  for (const { size, position, turn, color } of handPropParts(kind)) {
    const part = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial({ color }))
    part.position.set(...position)
    part.rotation.y = MathUtils.degToRad(turn)
    group.add(part)
  }
  return group
}

/** Reads the points of the body that hold a thing. A model without one of the standard bones holds nothing. */
function propBodyOf(mesh: SkinnedMesh): () => PropBody | undefined {
  const find = (...names: string[]) => names.map(name => mesh.skeleton.bones.find(bone => bone.name === name)).find(bone => !!bone)
  // The first joint of the middle finger is the palm. A model without fingers holds the thing at its wrist.
  const bones = {
    leftHand: find('左中指１', '左手首'),
    rightHand: find('右中指１', '右手首'),
    head: find('頭'),
    leftShoulder: find('左腕'),
    rightShoulder: find('右腕'),
  }
  const point = new Vector3()
  const at = (bone: Bone) => bone.getWorldPosition(point).toArray()
  return () => {
    const { leftHand, rightHand, head, leftShoulder, rightShoulder } = bones
    if (!leftHand || !rightHand || !head || !leftShoulder || !rightShoulder)
      return undefined
    return { leftHand: at(leftHand), rightHand: at(rightHand), head: at(head), leftShoulder: at(leftShoulder), rightShoulder: at(rightShoulder) }
  }
}

/** The face and the held things of the gestures of one MMD model. They belong to the model, so dispose them with it. */
export function createMMDGestureExtras(scene: Scene, mesh: SkinnedMesh, morphs: MorphController) {
  return new GestureExtras<Group>({
    morphs: {
      eyesClosed: weight => morphs.set('blink', weight),
      mouthOpen: weight => morphs.set('vowelA', weight),
    },
    body: propBodyOf(mesh),
    addProp: (kind) => {
      const prop = handPropGroup(kind)
      scene.add(prop)
      return prop
    },
    moveProp: (prop, matrix) => {
      prop.matrix.fromArray(matrix)
      prop.matrixWorldNeedsUpdate = true
    },
    removeProp: (prop) => {
      scene.remove(prop)
      disposeMMDObject(prop)
    },
  })
}
