// Tamper-evident activity log: every record carries the hash of the one before it,
// so an edited or deleted record breaks the chain and shows up in the check.
import crypto from 'node:crypto';
import { AuditLog } from './models.js';
import { clientIp } from './auth.js';

let chain = Promise.resolve();
let last = null;

const canonical = (r) => [r.seq, new Date(r.at).toISOString(), r.userId, r.userName, r.role, r.action, r.entity, r.entityId, r.summary, r.dataJson, r.ip, r.prevHash].join('\u001f');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function write(entry) {
  if (!last) {
    const prev = await AuditLog.findOne().sort({ seq: -1 }).lean();
    last = prev ? { seq: prev.seq, hash: prev.hash } : { seq: 0, hash: 'GENESIS' };
  }
  const rec = { ...entry, seq: last.seq + 1, at: new Date(), prevHash: last.hash };
  rec.hash = sha(canonical(rec));
  await AuditLog.create(rec);
  last = { seq: rec.seq, hash: rec.hash };
}

/** Records an action. `who` is the request (for the user and IP) or { name } for the system. */
export function audit(who, action, entity, entityId, summary, data) {
  const u = who?.user;
  const entry = {
    userId: u ? String(u._id) : '',
    userName: u ? u.name : who?.name || 'System',
    role: u ? u.role : 'SYSTEM',
    action,
    entity: entity || '',
    entityId: entityId ? String(entityId) : '',
    summary: String(summary || '').slice(0, 500),
    dataJson: data ? JSON.stringify(data).slice(0, 4000) : '',
    ip: who?.headers ? clientIp(who) : '',
  };
  chain = chain.then(() => write(entry)).catch((e) => {
    last = null;
    console.error('[audit] could not write', e.message);
  });
  return chain;
}

export async function verifyChain() {
  await chain;
  const rows = await AuditLog.find().sort({ seq: 1 }).lean();
  let prev = 'GENESIS';
  let seq = 0;
  for (const r of rows) {
    seq++;
    if (r.seq !== seq) return { ok: false, count: rows.length, brokenAt: seq, reason: `Record ${seq} is missing.` };
    if (r.prevHash !== prev || sha(canonical(r)) !== r.hash) {
      return { ok: false, count: rows.length, brokenAt: r.seq, reason: `Record ${r.seq} was changed after it was written.` };
    }
    prev = r.hash;
  }
  return { ok: true, count: rows.length };
}
