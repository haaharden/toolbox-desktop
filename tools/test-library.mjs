import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {mkdtemp,mkdir,writeFile,readFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const root=await mkdtemp(join(process.env.READER_EVIDENCE||tmpdir(),'import-'))
const profile=join(root,'electron-profile'),data=join(profile,'plugins/reader/data'),inbox=join(data,'投递')
for (const category of ['书籍','小说','文章']) await mkdir(join(inbox,category),{recursive:true})
await writeFile(join(profile,'plugins-state.json'),JSON.stringify({todo:false,reader:true}))
await writeFile(join(data,'delivery-enabled'),'1')
const options={env:{...process.env,READER_EVIDENCE:root,APPDATA:join(root,'appdata'),LOCALAPPDATA:join(root,'local'),USERPROFILE:root},timeout:50000,encoding:'utf8'}
const exec=(bin,...args)=>{const result=spawnSync(bin,args,options);assert.equal(result.status,0,result.stderr || String(result.error))}
await build({entryPoints:['tests/fixtures/readerSamples.ts'],platform:'node',outfile:join(root,'fixture.mjs'),bundle:true,format:'esm'})
const {png}=await import((await import('node:url')).pathToFileURL(join(root,'fixture.mjs')).href)
await writeFile(join(root,'lake.png'),Buffer.from(png,'base64'))
await writeFile(join(root,'field.md'),'# 野外笔记\n![湖面](lake.png)\n## 说明\n插图保存在本机。')
for(let i=0;i<2;i++) {
  exec(process.platform==='win32'?'python':'python3','skills/toolbox-library/deliver.py',inbox,join(root,'field.md'),'--doc','field','--title','野外笔记','--category','文章')
  exec(process.execPath,'plugins/reader/tools/test-electron.mjs','--import-library')
  const books=Object.values(JSON.parse(await readFile(join(data,'shelf'),'utf8')).books)
  assert.equal(books.length,1)
  assert((await readFile(join(data,'b-'+books[0].id),'utf8')).includes(png))
  assert.equal((await readdir(join(inbox,'文章'))).filter(f=>f.includes('.done-')).length,i+1)
}
console.log('Two cold-start Electron imports, one article, embedded PNG decoded and preserved')
