import type { PhoneTask } from '../../shared/phone/live'

/** A task in one of these states still works or waits for the owner. */
export const runningTaskStatuses: PhoneTask['status'][] = ['running', 'approval', 'question']
