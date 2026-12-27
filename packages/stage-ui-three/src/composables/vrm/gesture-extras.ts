import type { VRMCore, VRMHumanBoneName } from '@pixiv/three-vrm-core'
import type { HandPropKind, PropBody } from '@proj-airi/stage-shared/body-motion'
import type { Object3D } from 'three'

import { GestureExtras, handPropParts } from '@proj-airi/stage-shared/body-motion'
import { BoxGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Vector3 } from 'three'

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

function disposeHandProp(prop: Group) {
  prop.traverse((object) => {
    if (object instanceof Mesh) {
      object.geometry.dispose()
      object.material.dispose()
    }
  })
}

/** Reads the points of the body that hold a thing. A model without one of the bones holds nothing. */
function propBodyOf(vrm: VRMCore): () => PropBody | undefined {
  const find = (...names: VRMHumanBoneName[]) => names.map(name => vrm.humanoid.getRawBoneNode(name)).find(node => !!node)
  // The first joint of the middle finger is the palm. A model without fingers holds the thing at its wrist.
  const bones = {
    leftHand: find('leftMiddleProximal', 'leftHand'),
    rightHand: find('rightMiddleProximal', 'rightHand'),
    head: find('head'),
    leftShoulder: find('leftUpperArm'),
    rightShoulder: find('rightUpperArm'),
  }
  const point = new Vector3()
  const at = (node: Object3D) => node.getWorldPosition(point).toArray()
  return () => {
    const { leftHand, rightHand, head, leftShoulder, rightShoulder } = bones
    if (!leftHand || !rightHand || !head || !leftShoulder || !rightShoulder)
      return undefined
    return { leftHand: at(leftHand), rightHand: at(rightHand), head: at(head), leftShoulder: at(leftShoulder), rightShoulder: at(rightShoulder) }
  }
}

/** The face and the held things of the gestures of one VRM model. They belong to the shown model, so dispose them with it. */
export function createVrmGestureExtras(scene: Object3D, vrm: VRMCore) {
  return new GestureExtras<Group>({
    morphs: {
      eyesClosed: weight => vrm.expressionManager?.setValue('blink', weight),
      mouthOpen: weight => vrm.expressionManager?.setValue('aa', weight),
    },
    body: propBodyOf(vrm),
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
      disposeHandProp(prop)
    },
  })
}
