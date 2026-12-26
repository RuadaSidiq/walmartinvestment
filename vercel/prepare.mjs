// Only a production build may touch the live database.
if (process.env.VERCEL_ENV === 'production') await import('../server/src/prepare.ts'); else console.log('Not production: the database is left alone');
