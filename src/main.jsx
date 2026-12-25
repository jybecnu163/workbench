import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { bootstrapAuth } from './api.js'
import { initToastBridge } from './store/toastStore.js'
import { useThemeStore } from './store/themeStore.js'
import './styles.css'

// 先完成本机鉴权握手，再渲染应用，确保后续所有请求与 SSE/WS 均带 token
document.documentElement.dataset.theme = useThemeStore.getState().theme
initToastBridge()
bootstrapAuth().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(<App />)
})
