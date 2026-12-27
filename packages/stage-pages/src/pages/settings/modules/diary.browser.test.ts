import messages from '@proj-airi/i18n/locales'

import { seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { createPinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import DiaryPage from './diary.vue'

describe('diary page', () => {
  it('shows the entries, and removes one', async () => {
    seedProfileSetting('diary.entries', [
      { characterId: 'airi', day: '2026-12-25', text: 'We talked about Osaka.', topic: 'the trip', writtenAt: 2 },
      { characterId: 'airi', day: '2026-12-24', text: 'We played a game.', writtenAt: 1 },
    ])
    const screen = render(DiaryPage, { global: { plugins: [createPinia(), createI18n({ legacy: false, locale: 'en', messages: messages as never })] } })

    await expect.element(screen.getByText('We talked about Osaka.')).toBeVisible()
    await expect.element(screen.getByText('Wants to talk about: the trip')).toBeVisible()
    await screen.getByRole('button', { name: 'Remove the entry of Thursday, December 24, 2026' }).click()
    await expect.element(screen.getByText('We played a game.')).not.toBeInTheDocument()
    await expect.element(screen.getByText('We talked about Osaka.')).toBeVisible()
  })
})
