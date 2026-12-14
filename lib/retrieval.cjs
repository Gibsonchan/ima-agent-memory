'use strict';

// Optional first-line metadata belongs to reviewed documents, never to candidates.
function lifecycle(text, now = Date.now()) {
  const line = text.split('\n', 1)[0].trim();
  if (!line.startsWith('<!-- memory:')) return {status:'active'};
  const match = /^<!-- memory:(\{.*\}) -->$/.exec(line);
  if (!match) return {status:'invalid'};
  let meta;
  try { meta = JSON.parse(match[1]); } catch { return {status:'invalid'}; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {status:'invalid'};
  const {expires_at, superseded_by} = meta;
  if (superseded_by !== undefined) {
    return typeof superseded_by === 'string' && superseded_by.trim()
      ? {status:'superseded', superseded_by} : {status:'invalid'};
  }
  if (expires_at === undefined) return {status:'active'};
  if (typeof expires_at !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(expires_at) ||
      !Number.isFinite(Date.parse(expires_at))) return {status:'invalid'};
  return {status: Date.parse(expires_at) <= now ? 'expired' : 'active', expires_at};
}

function rank(text, query, groups = []) {
  const body = text.normalize('NFKC').toLowerCase();
  const needle = query.normalize('NFKC').trim().toLowerCase();
  if (!needle) return null;
  const exact = body.indexOf(needle);
  if (exact >= 0) return {index:exact, score:100};
  let index = Infinity, score = 80;
  for (const term of new Set(needle.split(/\s+/))) {
    const alternatives = groups.find(group => group.includes(term)) || [term];
    const positions = alternatives.map(word => body.indexOf(word)).filter(i => i >= 0);
    if (!positions.length) return null;
    if (!body.includes(term)) score = 60;
    index = Math.min(index, ...positions);
  }
  return {index, score};
}
module.exports = {rank, lifecycle};
