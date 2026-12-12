import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import i18n from '../i18n'
import en from '../i18n/locales/en.json'
import fr from '../i18n/locales/fr.json'

// Preload both locale bundles synchronously for tests so assertions never race
// against the production dynamic import backend.
i18n.addResourceBundle('en', 'translation', en, true, true)
i18n.addResourceBundle('fr', 'translation', fr, true, true)
void i18n.changeLanguage('en')

// vitest.config's `test.globals` is left off (matches the rest of the repo's
// explicit-import style), so @testing-library/react's usual auto-cleanup
// (which hooks the `afterEach` *global*) never fires on its own — without
// this, every test's rendered output piles up in the same jsdom `document`
// and later tests see earlier tests' elements too.
afterEach(() => {
  cleanup()
})
