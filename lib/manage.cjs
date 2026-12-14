'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {safePath, readText} = require('./config.cjs');
const {hash, checkSecrets} = require('./events.cjs');

function edit(store, {document, version, text, base}) {
  const docs = Object.keys(store.snapshot().documents);
  if (document === undefined) return {docs};
  if (!docs.includes(document)) throw Error('未知文档');
  const file = safePath(store.root,document);
  const current = readText(file);
  const folder = 'state/history/'+hash(document);
  const dir = safePath(store.root,folder);
  const versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter(v=>/^\d{13}-[a-f0-9]{64}\.md$/.test(v)).sort().reverse() : [];
  if (version) {
    if (!versions.includes(version)) throw Error('未知版本');
    const previous = readText(safePath(store.root,folder+'/'+version));
    if (hash(previous)!==version.slice(14,-3)) throw Error('历史内容校验失败');
    return {text:previous};
  }
  if (text === undefined) return {versions,text:current,base:hash(current)};
  if (base !== hash(current)) throw Error('文档已变化，请复制草稿后重新加载');
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text)>1048576) throw Error('正文为空或超过 1 MiB');
  checkSecrets(text);
  if (text !== current) {
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(dir,Date.now()+'-'+base+'.md'),current,{mode:0o600,flag:'wx'});
    const temp = file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,text,{mode:0o600,flag:'wx'});
    try { fs.renameSync(temp,file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  return {saved:true};
}

function start(store) {
  const key = randomUUID();
  const server = http.createServer(async (req,res)=>{
    const host = '127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+key+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
    if (req.headers.host!==host) return res.writeHead(403).end();
    if (req.method==='GET' && req.url==='/') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.end(page.replaceAll('NONCE',key));
    }
    if (req.url!=='/api' || req.method!=='POST' || req.headers.origin!=='http://'+host || req.headers['x-editor']!==key) return res.writeHead(403).end();
    res.setHeader('Content-Type','application/json');
    try {
      let size=0;
      const chunks=[];
      for await (const chunk of req) {
        if ((size+=chunk.length)>3*1048576) throw Error('请求过大');
        chunks.push(chunk);
      }
      res.end(JSON.stringify(edit(store,JSON.parse(Buffer.concat(chunks).toString()))));
    } catch (err) { res.writeHead(400).end(JSON.stringify({error:err.message})); }
  });
  server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/'));
  return server;
}

const page = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>共享记忆 · 本机管理</title><style>
body{margin:5vh auto;padding:0 5%;max-width:980px;background:#f5f7fa;color:#153248;font:16px system-ui}
select,button,textarea{border:1px solid #b9cbd3;border-radius:8px;padding:10px;background:white;max-width:100%;margin:5px 0}
textarea{width:100%;box-sizing:border-box;height:52vh;font:16px/1.7 monospace}
button{cursor:pointer}#save{background:#04665b;color:white}output{margin-left:12px}
</style><h1>共享记忆</h1><p>编辑本机正式文档。保存时保留旧版，云端同步需单独执行。</p>
<label>文档 <select id="docs"></select></label> <label>历史 <select id="versions"></select></label>
<button id="load">载入预览</button>
<textarea id="body" aria-label="Markdown 正文"></textarea>
<button id="save">确认保存到本机</button> <button id="reset">重新加载</button><output id="msg" role="status"></output>
<script nonce="NONCE">
const by=id=>document.getElementById(id);
const docs=by('docs'),versions=by('versions'),area=by('body'),msg=by('msg');
let base,selected,original;
async function api(data){
 const res=await fetch('/api',{method:'POST',headers:{'X-Editor':'NONCE'},body:JSON.stringify(data)});
 const value=await res.json();
 if(!res.ok) throw Error(value.error);
 return value;
}
function run(fn){
 return async ()=>{
  const controls=document.querySelectorAll('button,textarea,select');
  controls.forEach(x=>x.disabled=true);
  msg.textContent='';
  try {await fn()} catch(e){msg.textContent=e.message;if(selected) docs.value=selected}
  finally{controls.forEach(x=>x.disabled=false)}
 };
}
async function read(){
 const r=await api({document:docs.value});
 selected=docs.value;base=r.base;area.value=r.text;original=area.value;
 versions.replaceChildren(...r.versions.map(v=>new Option(new Date(Number(v.slice(0,13))).toLocaleString()+' · '+v.slice(14,21),v)));
}
function discard(){return area.value===original||confirm('放弃未保存的修改？')}
docs.onchange=by('reset').onclick=run(async()=>{if(discard())await read();else docs.value=selected});
by('load').onclick=run(async()=>{
 if(!versions.value||!discard()) return;
 area.value=(await api({document:selected,version:versions.value})).text;
 msg.textContent='历史预览，保存后生效';
});
by('save').onclick=run(async()=>{
 if(!selected||!confirm('将当前正文写入 '+selected+' 并保留旧版？'))return;
 await api({document:selected,base,text:area.value});
 await read();msg.textContent='已保存';
});
run(async()=>{docs.replaceChildren(...(await api({})).docs.map(d=>new Option(d,d)));if(docs.length)await read()})();
</script></html>`;
module.exports={edit,start};
