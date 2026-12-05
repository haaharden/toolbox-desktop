import { useEffect, useState } from 'react'
import { HOST_API_LEVEL } from '@toolbox/sdk'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card } from '@toolbox/ui'

export function getBadge() { return 3 }

export default function Sample({ invoke, onEvent, theme }: PluginUIProps) {
  const [count, setCount] = useState(0)
  const [reply, setReply] = useState('')
  const [event, setEvent] = useState('')
  useEffect(() => onEvent('sample-reply', value => setEvent(String(value))), [onEvent])
  return <Card>
    <div data-sample className="translate-x-[17px] p-[13px]" data-theme={theme}>
      <Button tone="primary" onClick={async () => {
        setCount(count + 1)
        setReply(JSON.stringify(await invoke('describe', 'reply')))
      }}>Count {count}</Button>
      <output>{reply}{event}</output>
      <span>API {HOST_API_LEVEL}</span>
    </div>
  </Card>
}
