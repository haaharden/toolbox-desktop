import { useMemo } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import type { Platform } from '../shared/types'
import { Reader } from './Reader'
export default function ReaderPlugin({ invoke }: PluginUIProps) {
  const platform = useMemo<Platform>(() => {
    const rpc = <T,>(method: string, data?: unknown) => invoke(method, data) as Promise<T>
    return {
      mobile: false,
      read: (key) => rpc('read', key),
      write: (key, data, change) => rpc('write', { key, data, change }),
      cloudBook: (key) => rpc('cloudBook', key),
  cloudSync: () => rpc('cloudSync'),
  config: () => rpc('config'),
      configure: (s) => rpc('configure', s),
      request: (channel, request) => rpc('request', { channel, request }),
    }
  }, [invoke])
  return <Reader platform={platform} />
}
