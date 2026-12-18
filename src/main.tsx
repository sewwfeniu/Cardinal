import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthProvider } from './auth/AuthContext'
import { MusicProvider } from './lib/music'
import { StatusProvider } from './lib/status'
import { ToastProvider } from './lib/toast'
import { App } from './App'
import './styles/glass.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <StatusProvider>
        <ToastProvider>
          <MusicProvider>
          <App />
          </MusicProvider>
        </ToastProvider>
      </StatusProvider>
    </AuthProvider>
  </StrictMode>,
)
