import express from 'express';
import { loadUser, HttpError } from '../auth.js';
import authRouter from './auth.js';
import adminRouter from './admin.js';
import tripsRouter from './trips.js';
import alertsRouter from './alerts.js';
import miscRouter from './misc.js';
import insightRouter from './insight.js';
import moreRouter from './more.js';
import analysisRouter from './analysis.js';
import viewsRouter from './views.js';
import v4Router from './v4.js';
import v5Router, { publicV5 } from './v5.js';
import brainRouter from './brain.js';
import reports2Router from './reports2.js';
import blacklistRouter from './blacklist.js';
import stopsRouter from './stops.js';
import fullReportRouter from './fullreport.js';
import patternsRouter from './patterns.js';
import engineRouter from './engine.js';
import publicRouter from './public.js';
import { ingestRouter, hooksRouter } from './ingest.js';
import { Idem } from '../models.js';

export function buildApi() {
  const api = express.Router();
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // Trackers, phone apps and calling services post here with their own key, not a login.
  api.use('/ingest', ingestRouter);
  api.use('/hooks', hooksRouter);

  api.use('/photos', express.json({ limit: '8mb' }));
  api.use(['/briefing', '/public/snap'], express.json({ limit: '9mb' }));
  api.use(express.json({ limit: '400kb' }));
  // Changes must come from our own screens: the custom header cannot be sent by another website's form.
  api.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-vigilode'] !== '1') return res.status(403).json({ error: 'Request blocked.' });
    next();
  });
  // No sign-in: the police live link and the anonymous tip form.
  api.use('/public', publicRouter);
  api.use('/public', publicV5);
  api.use(loadUser);
  // Changes that waited in a phone's outbox carry their own id. The same id twice gets the first answer again.
  api.use(async (req, res, next) => {
    const key = String(req.headers['x-idem'] || '');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.user || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) return next();
    const id = `${req.user._id}:${key}`;
    try {
      const seen = await Idem.findOne({ key: id }).lean();
      if (seen) return res.status(seen.status).json({ ...(seen.body || {}), repeated: true });
    } catch { /* carry on */ }
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 300) Idem.create({ key: id, userId: req.user._id, status: res.statusCode, body: body && JSON.stringify(body).length < 200000 ? body : { ok: true } }).catch(() => {});
      return json(body);
    };
    next();
  });
  api.use('/auth', authRouter);
  api.use('/admin', adminRouter);
  api.use('/trips', tripsRouter);
  api.use('/', alertsRouter);
  api.use('/', miscRouter);
  api.use('/', insightRouter);
  api.use('/', moreRouter);
  api.use('/', analysisRouter);
  api.use('/', viewsRouter);
  api.use('/', v4Router);
  api.use('/', v5Router);
  api.use('/', brainRouter);
  api.use('/', reports2Router);
  api.use('/', blacklistRouter);
  api.use('/', stopsRouter);
  api.use('/', fullReportRouter);
  api.use('/', patternsRouter);
  api.use('/', engineRouter);
  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  api.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That is too large to upload.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request could not be read.' });
    if (err?.code === 11000) {
      const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'value';
      const names = { plate: 'vehicle number', username: 'username', imei: 'IMEI', code: 'code', tripNo: 'trip number' };
      return res.status(409).json({ error: `That ${names[field] || field} is already in the system.` });
    }
    if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: 'Some of the details are missing or not valid.' });
    console.error('[api]', req.method, req.originalUrl, err);
    res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
  });
  return api;
}
