import { resolveSupportedLocale } from '@proj-airi/i18n'
import { bootstrapClientStorage } from '@proj-airi/stage-shared/storage'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'

import PhoneApp from './phone/phone-app.vue'

import '@unocss/reset/tailwind.css'
import './styles/main.css'
import 'uno.css'
import '@fontsource-variable/dm-sans/index.css'

/** A phone loads the page over the air, so it gets the texts of one language only. */
const languages = {
  en: () => import('@proj-airi/i18n/locales/en'),
  ja: () => import('@proj-airi/i18n/locales/ja'),
}

async function bootstrap() {
  // The model settings live in the storage of this page.
  await bootstrapClientStorage()
  const locale = resolveSupportedLocale(navigator.language, Object.keys(languages)) as keyof typeof languages
  document.documentElement.lang = locale
  const { default: messages } = await languages[locale]()

  createApp(PhoneApp)
    .use(createPinia())
    .use(createI18n({ legacy: false, locale, messages: { [locale]: messages } }))
    .mount('#app')
}

void bootstrap()
