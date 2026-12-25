// Netlify Server entry. The database is prepared by server/src/prepare.ts during the build.
// The server sleeps after five idle minutes: queued jobs wait in the database and resume on the next visit.
import './production.ts';
import express from 'express';
import { createApp } from '../../server/src/app.ts';
import { startJobs } from '../../server/src/jobs.ts';
let lastRequest = Date.now();
startJobs(() => Date.now() - lastRequest < 60_000);
const app = express();
app.disable('x-powered-by');
app.use((_req, _res, next) => { lastRequest = Date.now(); next(); });
app.use(createApp());
export default app;
