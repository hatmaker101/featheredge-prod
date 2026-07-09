import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/vault.css'
import { queryClient } from './lib/queryClient'
import { applyStoredTheme } from './lib/theme'
import { router } from './app/routes'

applyStoredTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
