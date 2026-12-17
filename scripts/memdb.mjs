// A small stand-in database that speaks the MongoDB wire protocol and keeps everything in memory.
// It exists for two things only: running the automated tests, and `npm run demo` (try the app
// with no database installed). It is NOT for real use: all data is lost when the process stops.
import net from 'node:net';
import { serialize, deserialize, ObjectId, Long } from 'bson';
import { Query, Aggregator, find, update } from 'mingo';

const OID = /^oid:[0-9a-f]{24}$/;

function enc(v) {
  if (v == null || typeof v !== 'object') return v;
  if (v._bsontype === 'ObjectId') return 'oid:' + v.toHexString();
  if (Array.isArray(v)) return v.map(enc);
  if (v instanceof Date || v instanceof RegExp || v._bsontype) return v;
  const o = {};
  for (const k of Object.keys(v)) o[k] = enc(v[k]);
  return o;
}

function dec(v) {
  if (typeof v === 'string') return OID.test(v) ? new ObjectId(v.slice(4)) : v;
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(dec);
  if (v instanceof Date || v instanceof RegExp || v._bsontype) return v;
  const o = {};
  for (const k of Object.keys(v)) if (v[k] !== undefined) o[k] = dec(v[k]);
  return o;
}

const clone = (v) => {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(clone);
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof RegExp || v._bsontype) return v;
  const o = {};
  for (const k of Object.keys(v)) o[k] = clone(v[k]);
  return o;
};

const get = (doc, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), doc);

function setPath(doc, path, value) {
  const parts = path.split('.');
  let o = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    if (o[parts[i]] == null || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = value;
}

export function createMemDb() {
  const dbs = new Map();
  const coll = (db, name) => {
    if (!dbs.has(db)) dbs.set(db, new Map());
    const d = dbs.get(db);
    if (!d.has(name)) d.set(name, { docs: [], indexes: [], ids: new Map(), ver: 0, lookups: new Map() });
    return d.get(name);
  };
  const idKey = (doc) => JSON.stringify(doc._id);
  // Every write bumps the collection's counter, so the field lookups below are rebuilt when next needed.
  const touched = (c) => { c.ver++; };
  const forget = (c, gone) => { for (const d of gone) if (c.ids.get(idKey(d)) === d) c.ids.delete(idKey(d)); touched(c); };

  function dupIndex(c, doc, ns, was = null) {
    const same = c.ids.get(idKey(doc));
    if (same && same !== doc && same !== was) {
      return { code: 11000, errmsg: `E11000 duplicate key error collection: ${ns} index: _id_ dup key: { _id: ${JSON.stringify(doc._id)} }`, keyPattern: { _id: 1 }, keyValue: { _id: dec(doc._id) } };
    }
    for (const ix of c.indexes) {
      if (!ix.unique) continue;
      const fields = Object.keys(ix.key);
      const vals = fields.map((f) => get(doc, f));
      if (ix.sparse && vals.every((x) => x === undefined)) continue;
      const mine = JSON.stringify(vals.map((x) => (x === undefined ? null : x)));
      for (const d of c.docs) {
        if (d === doc || d._id === doc._id) continue;
        const theirs = fields.map((f) => get(d, f));
        if (ix.sparse && theirs.every((x) => x === undefined)) continue;
        if (JSON.stringify(theirs.map((x) => (x === undefined ? null : x))) === mine) {
          const keyValue = Object.fromEntries(fields.map((f, i) => [f, dec(vals[i])]));
          return { code: 11000, errmsg: `E11000 duplicate key error collection: ${ns} index: ${ix.name} dup key: ${JSON.stringify(keyValue)}`, keyPattern: ix.key, keyValue };
        }
      }
    }
    return null;
  }

  function applyUpdate(doc, u, inserting) {
    const ops = Object.keys(u);
    if (!ops.some((k) => k.startsWith('$'))) {
      const id = doc._id;
      for (const k of Object.keys(doc)) delete doc[k];
      Object.assign(doc, clone(u));
      if (id !== undefined) doc._id = id;
      return;
    }
    const { $setOnInsert, ...rest } = u;
    if (inserting && $setOnInsert) for (const [k, v] of Object.entries($setOnInsert)) setPath(doc, k, clone(v));
    if (Object.keys(rest).length) update(doc, clone(rest));
  }

  function fromFilter(q) {
    const doc = {};
    for (const [k, v] of Object.entries(q || {})) {
      if (k.startsWith('$')) continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).some((x) => x.startsWith('$'))) {
        if ('$eq' in v) setPath(doc, k, clone(v.$eq));
        continue;
      }
      setPath(doc, k, clone(v));
    }
    return doc;
  }

  const newId = () => 'oid:' + new ObjectId().toHexString();
  const cursor = (ns, docs) => ({ cursor: { id: Long.fromNumber(0), ns, firstBatch: docs.map(dec) }, ok: 1 });

  // Documents that may match: for a filter on a field equal to a plain value (or $in plain values), only those
  // with that value, found through a lookup built the first time it is needed after a write.
  const plain = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
  function candidates(c, filter) {
    if (!filter || typeof filter !== 'object' || c.docs.length < 200) return c.docs;
    for (const [k, v] of Object.entries(filter)) {
      if (k.startsWith('$') || k === '_id' || k.includes('.')) continue; // a path into arrays of sub-documents: scan
      const vals = plain(v) ? [v] : v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && Array.isArray(v.$in) && v.$in.length && v.$in.every(plain) ? v.$in : null;
      if (!vals) continue;
      let lk = c.lookups.get(k);
      if (!lk || lk.ver !== c.ver) {
        const by = new Map();
        for (const d of c.docs) {
          const x = get(d, k);
          for (const y of Array.isArray(x) ? x : [x]) if (plain(y)) { const key = typeof y + ':' + y; if (!by.has(key)) by.set(key, []); by.get(key).push(d); }
        }
        lk = { ver: c.ver, by };
        c.lookups.set(k, lk);
      }
      const out = new Set();
      for (const y of vals) for (const d of lk.by.get(typeof y + ':' + y) || []) out.add(d);
      return c.docs.length === out.size ? c.docs : c.docs.filter((d) => out.has(d));
    }
    return c.docs;
  }
  const matching = (c, filter) => { const q = new Query(filter || {}); return candidates(c, filter).filter((d) => q.test(d)); };

  function query(c, filter, sort, skip, limit, projection) {
    let cur = find(candidates(c, filter), filter || {}, projection || {});
    if (sort && Object.keys(sort).length) cur = cur.sort(sort);
    if (skip) cur = cur.skip(skip);
    if (limit) cur = cur.limit(Math.abs(limit));
    return cur.all();
  }

  function run(db, raw) {
    const cmd = enc(raw);
    const name = Object.keys(cmd)[0];
    const ns = `${db}.${cmd[name]}`;
    switch (name) {
      case 'hello': case 'isMaster': case 'ismaster':
        return { ismaster: true, isWritablePrimary: true, helloOk: true, maxBsonObjectSize: 16777216, maxMessageSizeBytes: 48000000, maxWriteBatchSize: 100000, localTime: new Date(), minWireVersion: 0, maxWireVersion: 21, readOnly: false, ok: 1 };
      case 'ping': case 'endSessions': case 'killCursors': case 'create': case 'dropIndexes': return { ok: 1 };
      case 'buildInfo': case 'buildinfo': return { version: '7.0.0', versionArray: [7, 0, 0, 0], gitVersion: 'memdb', ok: 1 };
      case 'insert': {
        const c = coll(db, cmd.insert);
        const writeErrors = [];
        let n = 0;
        cmd.documents.forEach((d, index) => {
          const doc = clone(d);
          if (doc._id === undefined) doc._id = newId();
          const err = dupIndex(c, doc, ns);
          if (err) writeErrors.push({ index, ...err });
          else { c.docs.push(doc); c.ids.set(idKey(doc), doc); n++; }
        });
        touched(c);
        return writeErrors.length ? { n, writeErrors, ok: 1 } : { n, ok: 1 };
      }
      case 'find': {
        const c = coll(db, cmd.find);
        return cursor(ns, query(c, cmd.filter, cmd.sort, cmd.skip, cmd.limit, cmd.projection));
      }
      case 'aggregate': return cursor(ns, new Aggregator(cmd.pipeline).run(coll(db, cmd.aggregate).docs));
      case 'count': return { n: query(coll(db, cmd.count), cmd.query).length, ok: 1 };
      case 'distinct': {
        const vals = new Map();
        for (const d of query(coll(db, cmd.distinct), cmd.query)) {
          const v = get(d, cmd.key);
          for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined) vals.set(JSON.stringify(x), x);
        }
        return { values: [...vals.values()].map(dec), ok: 1 };
      }
      case 'update': {
        const c = coll(db, cmd.update);
        let n = 0, nModified = 0;
        const upserted = [], writeErrors = [];
        cmd.updates.forEach((u, index) => {
          const matched = matching(c, u.q);
          const targets = u.multi ? matched : matched.slice(0, 1);
          if (!targets.length && u.upsert) {
            const doc = fromFilter(u.q);
            applyUpdate(doc, u.u, true);
            if (doc._id === undefined) doc._id = newId();
            const err = dupIndex(c, doc, ns);
            if (err) return writeErrors.push({ index, ...err });
            c.docs.push(doc);
            c.ids.set(idKey(doc), doc);
            touched(c);
            upserted.push({ index, _id: dec(doc._id) });
            n++;
            return;
          }
          const pos = targets.length > 1 ? new Map(c.docs.map((d, i) => [d, i])) : null;
          for (const d of targets) {
            const copy = clone(d);
            applyUpdate(copy, u.u, false);
            const i = pos ? pos.get(d) : c.docs.indexOf(d);
            c.docs[i] = copy;
            const err = dupIndex(c, copy, ns, d);
            if (err) { c.docs[i] = d; writeErrors.push({ index, ...err }); continue; }
            if (c.ids.get(idKey(d)) === d) c.ids.delete(idKey(d));
            c.ids.set(idKey(copy), copy);
            touched(c);
            n++;
            if (JSON.stringify(copy) !== JSON.stringify(d)) nModified++;
          }
        });
        const out = { n, nModified, ok: 1 };
        if (upserted.length) out.upserted = upserted;
        if (writeErrors.length) out.writeErrors = writeErrors;
        return out;
      }
      case 'delete': {
        const c = coll(db, cmd.delete);
        let n = 0;
        for (const del of cmd.deletes) {
          const hit = matching(c, del.q);
          const gone = new Set(del.limit === 1 ? hit.slice(0, 1) : hit);
          if (!gone.size) continue;
          c.docs = c.docs.filter((d) => !gone.has(d));
          forget(c, gone);
          n += gone.size;
        }
        return { n, ok: 1 };
      }
      case 'findAndModify': case 'findandmodify': {
        const c = coll(db, cmd[name]);
        const found = query(c, cmd.query, cmd.sort, 0, 1)[0];
        const target = found ? c.ids.get(JSON.stringify(found._id)) || c.docs.find((d) => d._id === found._id) : null;
        const project = (d) => (d && cmd.fields && Object.keys(cmd.fields).length ? find([d], {}, cmd.fields).all()[0] : d);
        if (cmd.remove) {
          if (target) { c.docs.splice(c.docs.indexOf(target), 1); forget(c, [target]); }
          return { value: dec(project(target)) || null, lastErrorObject: { n: target ? 1 : 0 }, ok: 1 };
        }
        if (target) {
          const copy = clone(target);
          applyUpdate(copy, cmd.update, false);
          const i = c.docs.indexOf(target);
          c.docs[i] = copy;
          const err = dupIndex(c, copy, `${db}.${cmd[name]}`, target);
          if (err) { c.docs[i] = target; return { ok: 0, ...err, codeName: 'DuplicateKey' }; }
          c.ids.set(idKey(copy), copy);
          touched(c);
          return { value: dec(project(cmd.new ? copy : target)), lastErrorObject: { n: 1, updatedExisting: true }, ok: 1 };
        }
        if (cmd.upsert) {
          const doc = fromFilter(cmd.query);
          applyUpdate(doc, cmd.update, true);
          if (doc._id === undefined) doc._id = newId();
          const err = dupIndex(c, doc, `${db}.${cmd[name]}`);
          if (err) return { ok: 0, ...err, codeName: 'DuplicateKey' };
          c.docs.push(doc);
          c.ids.set(idKey(doc), doc);
          touched(c);
          return { value: cmd.new ? dec(project(doc)) : null, lastErrorObject: { n: 1, updatedExisting: false, upserted: dec(doc._id) }, ok: 1 };
        }
        return { value: null, lastErrorObject: { n: 0, updatedExisting: false }, ok: 1 };
      }
      case 'createIndexes': {
        const c = coll(db, cmd.createIndexes);
        const before = c.indexes.length + 1;
        for (const ix of cmd.indexes || []) {
          if (!c.indexes.some((x) => x.name === ix.name)) c.indexes.push({ name: ix.name, key: ix.key, unique: !!ix.unique, sparse: !!ix.sparse });
        }
        return { numIndexesBefore: before, numIndexesAfter: c.indexes.length + 1, createdCollectionAutomatically: false, ok: 1 };
      }
      case 'listIndexes': {
        const c = coll(db, cmd.listIndexes);
        return cursor(ns, [{ v: 2, key: { _id: 1 }, name: '_id_' }, ...c.indexes.map((x) => ({ v: 2, ...x }))]);
      }
      case 'listCollections':
        return cursor(`${db}.$cmd.listCollections`, [...(dbs.get(db) || new Map()).keys()].map((n) => ({ name: n, type: 'collection', options: {}, info: { readOnly: false } })));
      case 'drop': dbs.get(db)?.delete(cmd.drop); return { ok: 1 };
      case 'dropDatabase': dbs.delete(db); return { ok: 1 };
      default:
        return { ok: 0, errmsg: `no such command: '${name}'`, code: 59, codeName: 'CommandNotFound' };
    }
  }

  let nextId = 1;
  function handle(socket, msg) {
    const reqId = msg.readInt32LE(4);
    const op = msg.readInt32LE(12);
    let out;
    if (op === 2013) {
      const flags = msg.readUInt32LE(16);
      const end = msg.length - (flags & 1 ? 4 : 0);
      let pos = 20;
      let cmd = null;
      const seqs = {};
      while (pos < end) {
        const kind = msg[pos++];
        const size = msg.readInt32LE(pos);
        if (kind === 0) {
          cmd = deserialize(msg.subarray(pos, pos + size), { promoteBuffers: false });
          pos += size;
        } else {
          const secEnd = pos + size;
          let p = pos + 4;
          const z = msg.indexOf(0, p);
          const id = msg.toString('utf8', p, z);
          p = z + 1;
          seqs[id] = [];
          while (p < secEnd) {
            const ds = msg.readInt32LE(p);
            seqs[id].push(deserialize(msg.subarray(p, p + ds), { promoteBuffers: false }));
            p += ds;
          }
          pos = secEnd;
        }
      }
      Object.assign(cmd, seqs);
      let res;
      try { res = run(cmd.$db || 'test', cmd); } catch (e) { res = { ok: 0, errmsg: 'memdb: ' + e.message, code: 8, codeName: 'UnknownError' }; }
      const body = serialize(res, { ignoreUndefined: true });
      out = Buffer.alloc(21 + body.length);
      out.writeInt32LE(2013, 12);
      Buffer.from(body).copy(out, 21);
    } else if (op === 2004) {
      const z = msg.indexOf(0, 20);
      const db = msg.toString('utf8', 20, z).split('.')[0];
      const q = deserialize(msg.subarray(z + 9));
      const res = run(db, q.$query || q);
      const body = serialize(res, { ignoreUndefined: true });
      out = Buffer.alloc(36 + body.length);
      out.writeInt32LE(1, 12);
      out.writeInt32LE(8, 16);
      out.writeInt32LE(1, 32);
      Buffer.from(body).copy(out, 36);
    } else return;
    out.writeInt32LE(out.length, 0);
    out.writeInt32LE(nextId++, 4);
    out.writeInt32LE(reqId, 8);
    socket.write(out);
  }

  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 16) {
        const len = buf.readInt32LE(0);
        if (buf.length < len) break;
        handle(socket, buf.subarray(0, len));
        buf = buf.subarray(len);
      }
    });
    socket.on('error', () => {});
  });

  return {
    listen: (port = 27027, host = '127.0.0.1') => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve(server.address().port));
    }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 27027);
  await createMemDb().listen(port);
  console.log(`In-memory test database listening on mongodb://127.0.0.1:${port} (data is lost on exit)`);
}
