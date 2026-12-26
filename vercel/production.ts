process.env.NODE_ENV = 'production'; // imported first, so the settings below see it
process.env.TRUST_PROXY ??= '1';     // Vercel sets the visitor's address itself
process.env.DB_POOL ??= '5';         // several copies of the function can run at once
