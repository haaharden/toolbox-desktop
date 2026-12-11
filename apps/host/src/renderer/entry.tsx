import { createRoot } from 'react-dom/client'
import { FocusHudView } from './FocusHudView'
import './styles.css'

if (window.focusHud) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<FocusHudView />)
} else {
  void import('./main')
}
