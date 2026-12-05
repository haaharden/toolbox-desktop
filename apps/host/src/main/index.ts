import { app } from 'electron'
import publicKey from '../../../../keys/plugin-signing-public.pem'
import { launch } from './host'

void launch(publicKey).catch(error => {
  console.error(error)
  app.exit(1)
})
