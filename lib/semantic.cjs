'use strict';
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {safePath} = require('./config.cjs');
const {hash} = require('./events.cjs');
const {lifecycle} = require('./retrieval.cjs');

function worker(root, input) {
  const dir = safePath(root, 'state/semantic');
  safePath(root, 'state/semantic/index.db');
  fs.mkdirSync(dir, {recursive:true, mode:0o700});
  const python = process.env.AGENT_MEMORY_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return new Promise((resolve,reject) => {
    const child = execFile(python, ['-I','-X','utf8',path.join(__dirname,'semantic.py'),dir], {
      windowsHide:true, timeout:input.action === 'index' ? 1800000 : 30000, maxBuffer:8*1024*1024
    }, (err,stdout) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.on('error',reject);
    child.stdin.end(JSON.stringify(input));
  });
}

async function index(store) {
  const documents = Object.create(null);
  for (const name of Object.keys(store.snapshot().documents)) {
    const text = await store.read(name);
    if (lifecycle(text).status === 'active') documents[hash(text)] = text;
  }
  return worker(store.root,{action:'index',documents});
}

async function augment(root, rows, query, results) {
  if (!rows.length || !fs.existsSync(safePath(root,'state/semantic/index.db'))) return 'keyword';
  let matches;
  try {
    ({matches} = await worker(root,{action:'search',hashes:rows.map(r=>r.hash),query}));
  } catch { return 'keyword-fallback'; }
  const scores = new Map(matches.map(m=>[m.hash,m]));
  const hits = new Map(results.map(r=>[r.document,r]));
  for (const {document,d,content,hash:key} of rows) {
    const m = scores.get(key);
    if (!m || (m.similarity < 0.42 && !m.fts)) continue;
    let hit = hits.get(document);
    if (!hit) {
      hit = {document,...d,score:0,excerpt:Array.from(content).slice(m.offset,m.offset+300).join('')};
      results.push(hit);
    }
    hit.similarity = m.similarity;
    hit.score += Math.max(0,m.similarity)*55 + (m.fts ? 15/m.fts : 0);
  }
  return scores.size ? 'hybrid' : 'keyword';
}
module.exports = {index,augment};
