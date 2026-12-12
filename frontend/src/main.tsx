import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { installDesktopReloadShortcut } from './lib/desktopBridge'
import { installUploadImageRecovery } from './lib/avatarRecovery'
import { registerServiceWorker } from './lib/push'
import './index.css'
import { i18nReady } from './i18n'

installDesktopReloadShortcut()
installUploadImageRecovery()
registerServiceWorker()

// Wait for the active language JSON chunk (~40 KB gzip) before first paint so
// no raw translation keys flash on screen.
void i18nReady.finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  )
})
