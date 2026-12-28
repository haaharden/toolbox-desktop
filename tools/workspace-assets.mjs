// Copy only the production assets so either release channel builds independently.
import { readdirSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'

const from=resolve(import.meta.dirname,'../desktop/workspace-v2')
const to=resolve(import.meta.dirname,'../mobile/app/src/main/assets/workspace-v2')
const names=dir=>readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile() && /\.(js|html|css)$/.test(x.name)).map(x=>x.name).sort()
const write=process.argv.includes('--write')
const expected=names(from)
if(write) mkdirSync(to,{recursive:true})
for(const file of expected) {
  const content=readFileSync(join(from,file)), path=join(to,file)
  if(existsSync(path) && readFileSync(path).equals(content)) continue
  if(!write) throw Error('Asset drift: '+file+' — run npm run sync')
  writeFileSync(path,content)
}
if(names(to).join()!==expected.join()) throw Error('Unexpected Android assets, review before building')
console.log('OK: '+expected.length+' identical workspace assets')
