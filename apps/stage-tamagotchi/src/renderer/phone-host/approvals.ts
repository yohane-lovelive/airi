import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'

import type { TerminalApprovalView } from '../../shared/eventa/terminal-approval'
import type { PhoneApproval } from '../../shared/phone/live'

import { defineInvoke } from '@moeru/eventa'
import { computed, onScopeDispose, shallowReactive } from 'vue'

import { hostApprovalDecide, hostApprovalList, hostApprovalPresented, hostApprovalSettled } from '../../shared/eventa/terminal-approval'

function phoneApproval(view: TerminalApprovalView): PhoneApproval {
  switch (view.kind) {
    case 'hermes-agent':
      // hermes can ask about an action that is no command. Its reason then names the action.
      return { id: view.actionId, kind: 'hermes', action: view.command || view.description, reason: view.command ? view.description : undefined, request: view.request }
    case 'terminal':
      return { id: view.actionId, kind: 'command', action: view.snapshot.command }
    case 'confirmation':
      return { id: view.actionId, kind: 'computer', action: view.summary }
  }
}

/** The actions that wait for the owner, for the phone. The main process owns them, and the PC shows the same cards. */
export function usePhoneApprovals(app: ReturnType<typeof useElectronEventaContext>['value']) {
  const waiting = shallowReactive(new Map<string, PhoneApproval>())
  const decideInMain = defineInvoke(app, hostApprovalDecide)

  onScopeDispose(app.on(hostApprovalPresented, ({ body }) => {
    if (body)
      waiting.set(body.actionId, phoneApproval(body))
  }))
  onScopeDispose(app.on(hostApprovalSettled, ({ body }) => {
    if (body)
      waiting.delete(body.actionId)
  }))
  void defineInvoke(app, hostApprovalList)()
    .then(views => views.forEach(view => waiting.set(view.actionId, phoneApproval(view))))
    .catch(error => console.warn('[phone] Failed to read the waiting approvals:', error))

  return {
    approvals: computed(() => [...waiting.values()]),
    async decide(id: string, approved: boolean) {
      const approval = waiting.get(id)
      if (!approval)
        throw new Error('This action no longer waits.')
      // The owner agreed to decide about hermes on the phone. The rest acts on the desktop that the owner does not see.
      if (approved && approval.kind !== 'hermes')
        throw new Error('The owner can allow this action only on the PC.')
      await decideInMain({ actionId: id, approved })
    },
  }
}
