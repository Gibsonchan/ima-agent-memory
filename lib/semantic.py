"""Offline dense + FTS5 retrieval. Only active, scoped document hashes enter a query."""
import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(sys.argv[1])
import os
import numpy as np
import onnxruntime as ort
import sqlite_vec
from tokenizers import Tokenizer

MODEL = Path(os.environ.get("AGENT_MEMORY_MODEL", ROOT / "model"))
version = (MODEL / "revision.txt").read_text().strip() + ":cls-240-v1"
db = sqlite3.connect(ROOT / "index.db", timeout=20)
db.enable_load_extension(True)
sqlite_vec.load(db)
db.enable_load_extension(False)
db.execute("pragma journal_mode=WAL")
db.executescript("""
create table if not exists chunks(hash text, part integer, vec blob, primary key(hash,part));
create virtual table if not exists terms using fts5(body,tokenize='trigram');
create table if not exists info(version text);
""")
model = None

def embed(texts):
    global model, tokenizer
    if model is None:
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 4
        opts.inter_op_num_threads = 1
        tokenizer = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
        tokenizer.enable_truncation(max_length=384)
        tokenizer.enable_padding(pad_id=tokenizer.token_to_id("<pad>"), pad_token="<pad>")
        model = ort.InferenceSession(str(MODEL / "model_quantized.onnx"), opts, providers=["CPUExecutionProvider"])
    batch = tokenizer.encode_batch(texts)
    ids = np.asarray([s.ids for s in batch], dtype=np.int64)
    mask = np.asarray([s.attention_mask for s in batch], dtype=np.int64)
    inputs = {"input_ids":ids, "attention_mask":mask, "token_type_ids":np.zeros_like(ids)}
    vectors = model.run(None, {x.name:inputs[x.name] for x in model.get_inputs()})[0]
    if vectors.ndim == 3:
        vectors = vectors[:,0,:]
    if vectors.shape != (len(texts),1024) or not np.isfinite(vectors).all():
        raise ValueError("Invalid embeddings")
    return (vectors / np.maximum(np.linalg.norm(vectors,axis=1,keepdims=True),1e-9)).astype("float32")

def rebuild(documents):
    with db:
        if db.execute("select version from info").fetchone() != (version,):
            db.executescript("delete from terms; delete from chunks; delete from info;")
            db.execute("insert into info values(?)", (version,))
    known = {r[0] for r in db.execute("select distinct hash from chunks")}
    added = 0
    for key,body in documents.items():
        if key in known:
            continue
        parts = [body[i:i+240] for i in range(0,len(body),200)]
        with db:
            for start in range(0,len(parts),6):
                batch = parts[start:start+6]
                for i,vec in enumerate(embed(batch),start):
                    row = db.execute("insert into chunks values(?,?,?)",(key,i,vec.tobytes()))
                    db.execute("insert into terms(rowid,body) values(?,?)",(row.lastrowid,parts[i]))
        added += 1
    with db:
        for old in known-set(documents):
            db.execute("delete from terms where rowid in (select rowid from chunks where hash=?)",(old,))
            db.execute("delete from chunks where hash=?", (old,))
    return {"updated":added, "documents":len(documents), "chunks":db.execute("select count(*) from chunks").fetchone()[0]}

def search(hashes, query):
    if db.execute("select version from info").fetchone() != (version,):
        raise ValueError("Build the current model index first")
    db.execute("create temp table allowed(hash text primary key)")
    db.executemany("insert or ignore into allowed values(?)",[(h,) for h in hashes])
    vector = embed([query])[0].tobytes()
    sql = """select c.hash,part,vec_distance_cosine(vec,?) distance
             from chunks c join allowed using(hash) order by distance"""
    hits = {}
    for key,part,distance in db.execute(sql,(vector,)):
        if key not in hits:
            hits[key]={"hash":key,"offset":part*200,"similarity":round(1-distance,5)}
    q = ' OR '.join('"'+word.replace('"','""')+'"' for word in query.split() if len(word)>=3)
    if q:
        for i,(key,) in enumerate(db.execute("""select c.hash from terms join chunks c on c.rowid=terms.rowid
            join allowed using(hash) where terms match ? order by rank limit 80""",(q,))):
            if key in hits:
                hits[key].setdefault("fts",i+1)
    return {"matches":list(hits.values())}

req=json.load(sys.stdin)
result=rebuild(req["documents"]) if req["action"]=="index" else search(req["hashes"],req["query"])
print(json.dumps(result))
