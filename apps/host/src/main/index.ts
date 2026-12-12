import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { launch } from './host'

// Keep both the profile and the single-instance lock separate from earlier installations.
const profile = join(app.getPath('appData'), 'ToolboxNext')
mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
void launch().catch(error => {
  console.error(error)
  app.exit(1)
})
