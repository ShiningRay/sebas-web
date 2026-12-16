import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from './App'
import './i18n' // side effect：i18next 初始化须在 AppShell 渲染前完成
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
)
