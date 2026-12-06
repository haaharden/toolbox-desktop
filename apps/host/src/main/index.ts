import { app } from 'electron'
import { launch } from './host'

void launch().catch(error => {
  console.error(error)
  app.exit(1)
})
