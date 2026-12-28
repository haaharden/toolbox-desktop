// Regenerate the offline pair with node desktop/tools/build-workspace-pickers.mjs.
import { build } from 'esbuild'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const base=resolve(import.meta.dirname,'..')
const output=name=>resolve(base,'workspace-v2',name)
await build({absWorkingDir:base,entryPoints:['tools/workspace-pickers.jsx'],bundle:true,
  minify:true,target:'chrome105',jsx:'automatic',outfile:output('pickers.js'),legalComments:'inline'})
const scanner=new Scanner({sources:[]})
const files=await Promise.all(['pickers','popover'].map(async name=>({
  content:await readFile(resolve(base,'packages/ui/src/'+name+'.tsx'),'utf8'),extension:'tsx'
})))
const tw=await compile('@import "tailwindcss/theme.css"; @tailwind utilities;', {base,onDependency:()=>{}})
const css=tw.build(scanner.scanFiles(files))
await writeFile(output('pickers.css'),css)
