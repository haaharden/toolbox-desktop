import { createRoot } from 'react-dom/client'
import { FocusHudView } from './FocusHudView'
import { GuardPromptView } from './GuardPromptView'
import './styles.css'

if (window.focusHud) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<FocusHudView />)
} else if (window.guardPrompt) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<GuardPromptView />)
} else {
  void import('./main')
}
