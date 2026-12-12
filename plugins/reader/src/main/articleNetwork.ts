import { lookup } from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'

const privateLink = '此链接指向本机或非公网地址。请粘贴公开网页的链接。'
const reservedResult = '当前网络将网站指向了非公网地址，无法安全提取文章。请检查代理设置或换个网络后重试。'
const unresolved = '找不到这个网站。请检查链接和网络后重试。'

function publicAddress(ip: string) {
  if (ip.includes(':')) return /^[23][0-9a-f]{3}:/i.test(ip) && !/^2001:db8:/i.test(ip)
  const [a = 0, b = 0, c = 0] = ip.split('.').map(Number)
  return (
    a > 0 &&
    a < 224 &&
    ![10, 127].includes(a) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && [0, 168].includes(b)) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 198 && [18, 19].includes(b)) &&
    !(a === 198 && b === 51 && c === 100) &&
    !(a === 203 && b === 0 && c === 113)
  )
}

// Validate the entire answer before handing it directly to the socket. With
// autoSelectFamily Node can try the next checked endpoint if the first fails.
// Doing DNS inside connect also puts it under the request's abort deadline.
const articleLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error || !addresses.length) return done(Error(unresolved), [])
    if (addresses.some(({ address }) => !publicAddress(address))) return done(Error(reservedResult), [])
    const first = addresses[0]!
    if (options.all) done(null, addresses)
    else done(null, first.address, first.family)
  })
}

export function articleNetwork(url: URL) {
  // Node skips its lookup callback for literals. Check them on every redirect too.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if ((isIP(host) && !publicAddress(host)) || /^localhost\.?$/i.test(host)) throw Error(privateLink)
  return { lookup: articleLookup, autoSelectFamily: true }
}
