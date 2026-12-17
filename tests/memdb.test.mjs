// Checks the in-memory stand-in database with the same Mongoose calls the app uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createMemDb } from '../scripts/memdb.mjs';

test('Mongoose works against the in-memory stand-in', async () => {
  const mem = createMemDb();
  const port = await mem.listen(0);
  const conn = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/t1`).asPromise();
  try {
    const Item = conn.model('Item', new mongoose.Schema({
      code: { type: String, unique: true },
      imei: { type: String, unique: true, sparse: true },
      owner: mongoose.Schema.Types.ObjectId,
      n: Number,
      tags: [String],
      flags: [{ at: Date, text: String }],
      pos: { lat: Number, lon: Number },
      blob: Buffer,
      at: Date,
    }, { timestamps: true }));
    const Counter = conn.model('Counter', new mongoose.Schema({ key: { type: String, unique: true }, seq: Number }));
    await Item.init();

    const owner = new mongoose.Types.ObjectId();
    const a = await Item.create({ code: 'A', owner, n: 1, tags: ['x'], pos: { lat: 1, lon: 2 }, blob: Buffer.from('hello'), at: new Date(1000) });
    await Item.create({ code: 'B', n: 5, at: new Date(2000) });
    await Item.create({ code: 'C', n: 9, imei: '123', at: new Date(3000) });
    await assert.rejects(Item.create({ code: 'A' }), (e) => e.code === 11000);
    await assert.rejects(Item.create({ code: 'D', imei: '123' }), (e) => e.code === 11000);

    assert.equal((await Item.findById(a._id)).blob.toString(), 'hello');
    assert.equal((await Item.findOne({ owner })).code, 'A');
    assert.equal((await Item.find({ owner: { $in: [owner] } })).length, 1);
    assert.deepEqual((await Item.find({ n: { $gte: 5 } }).sort({ at: -1 }).limit(5)).map((d) => d.code), ['C', 'B']);
    assert.equal(await Item.countDocuments({ n: { $lt: 9 } }), 2);
    assert.equal((await Item.find({ $or: [{ code: 'A' }, { imei: '123' }] })).length, 2);
    assert.equal((await Item.find({ code: /^[ab]$/i })).length, 2);
    assert.equal((await Item.find({}).select('-blob').lean())[0].blob, undefined);

    const doc = await Item.findOne({ code: 'A' });
    doc.flags = [...doc.flags, { at: new Date(), text: 'one' }];
    doc.pos.lat = 7;
    doc.tags.push('y');
    await doc.save();
    const again = await Item.findOne({ code: 'A' }).lean();
    assert.equal(again.flags.length, 1);
    assert.equal(again.pos.lat, 7);
    assert.deepEqual(again.tags, ['x', 'y']);

    await Item.updateOne({ code: 'B' }, { $set: { 'pos.lat': 3 }, $inc: { n: 2 } });
    assert.equal((await Item.findOne({ code: 'B' })).n, 7);
    const c1 = await Counter.findOneAndUpdate({ key: 'k' }, { $inc: { seq: 1 } }, { upsert: true, new: true });
    const c2 = await Counter.findOneAndUpdate({ key: 'k' }, { $inc: { seq: 1 } }, { upsert: true, new: true });
    assert.equal(c1.seq, 1);
    assert.equal(c2.seq, 2);
    assert.equal((await Item.deleteMany({ at: { $lt: new Date(2500) } })).deletedCount, 2);
    assert.equal(await Item.estimatedDocumentCount(), 1);
  } finally {
    await conn.close();
    await mem.close();
  }
});
