import { createRoot } from 'react-dom/client'
import { FocusHudView } from './FocusHudView'
import { GuardPromptView } from './GuardPromptView'
import { HealthPromptView } from './HealthPromptView'
import './styles.css'

if (window.recovery) {
  void import('./Recovery')
} else if (window.focusHud) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<FocusHudView />)
} else if (window.guardPrompt) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<GuardPromptView />)
} else if (window.healthPrompt) {
  createRoot(document.querySelector('[data-toolbox-root]')!).render(<HealthPromptView />)
} else {
  void import('./main')
}
