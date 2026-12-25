// Netlify Server entry. The database is prepared by server/src/prepare.ts during the build.
// The server sleeps after five idle minutes: queued jobs wait in the database and resume on the next visit.
import './production.ts';
import { createApp } from '../../server/src/app.ts';
import { startJobs } from '../../server/src/jobs.ts';
startJobs();
export default createApp();
