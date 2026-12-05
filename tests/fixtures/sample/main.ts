import { HOST_API_LEVEL } from '@toolbox/sdk'
import type { DesktopPluginMain } from '@toolbox/sdk'

let activations = 0
export default {
  onActivate() { activations++ },
  actions: [{
    id: 'sample.inspect', title: 'Inspect', description: 'Report the number of activations.',
    paramsSchema: { type: 'object' }, execute: () => activations,
  }],
  rpc: {
    describe: (payload, ctx) => {
      ctx.emit('sample-reply', String(payload))
      ctx.emit('badge', 4)
      return { activations, api: HOST_API_LEVEL }
    },
  },
} satisfies DesktopPluginMain
