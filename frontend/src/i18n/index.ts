import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

const localeLoaders: Record<'en' | 'fr', () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('./locales/en.json'),
  fr: () => import('./locales/fr.json'),
}

function normalizeLang(lang: string | undefined): 'en' | 'fr' {
  return lang?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

// Loads only the active language's ~150 KB JSON chunk in production builds;
// Vitest preloads both bundles synchronously in `src/test/setup.ts`.
const lazyLocaleBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, _namespace, callback) {
    const code = normalizeLang(language)
    localeLoaders[code]()
      .then((mod) => callback(null, mod.default))
      .catch((err) => callback(err as Error, false))
  },
}

export const i18nReady = i18n
  .use(lazyLocaleBackend)
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: 'en',
    supportedLngs: ['en', 'fr'],
    load: 'languageOnly',
    partialBundledLanguages: true,
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'lpm_lang',
    },
    interpolation: {
      escapeValue: false,
    },
    react: {
      useSuspense: false,
    },
  })

function syncDocumentLang(lang: string | undefined) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = normalizeLang(lang)
}

syncDocumentLang(i18n.resolvedLanguage ?? i18n.language)
i18n.on('languageChanged', syncDocumentLang)

export default i18n
