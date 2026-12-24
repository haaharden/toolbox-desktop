import { useEffect, useState } from 'react'
import { HOST_API_LEVEL } from '@toolbox/sdk'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card } from '@toolbox/ui'

// Observe that the lazy module is evaluated before the host's activation gate opens.
const root = document.documentElement
root.dataset.sampleLoads = String(Number(root.dataset.sampleLoads ?? 0) + 1)

export function getBadge() { return 3 }

export default function Sample({ invoke, onEvent, theme }: PluginUIProps) {
  const [count, setCount] = useState(0)
  const [reply, setReply] = useState('')
  const [event, setEvent] = useState('')
  useEffect(() => onEvent('sample-reply', value => setEvent(String(value))), [onEvent])
  return <Card>
    <div data-sample className="-translate-y-[1px] p-3" data-theme={theme}>
      <Button tone="primary" onClick={async () => {
        setCount(count + 1)
        setReply(JSON.stringify(await invoke('describe', 'reply')))
      }}>Count {count}</Button>
      <output>{reply}{event}</output>
      <span>API {HOST_API_LEVEL}</span>
    </div>
  </Card>
}
