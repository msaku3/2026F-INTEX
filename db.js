//db.js - connects the website to our Postgres database on RDS
//Every file that needs the database uses this one connection

// Export one shared Knex client so routes use the same PostgreSQL configuration and pool.
let knex = require('knex');

//On AWS, Beanstalk gives us DB_SECRET from Secrets Manager (srca/db-credentials)
//It's JSON with the username, password, host, port, and dbname
//On your laptop there's no DB_SECRET, so it uses DB_HOST, DB_USER, etc. instead
//DON'T put the real password in this file
let secret = {};
if (process.env.DB_SECRET) {
  try {
    // AWS gives the app one JSON secret; parsing it here lets those settings override local defaults below.
    secret = JSON.parse(process.env.DB_SECRET);
  } catch (err) {
    console.log('DB_SECRET is set but it is not valid JSON');
  }
}

//RDS needs SSL but Postgres on your laptop usually doesn't
//Set DB_SSL to true or false if you need to change that
const host = secret.host || process.env.DB_HOST || 'localhost';
const isLocal = ['localhost', '127.0.0.1'].includes(host) || host.startsWith('/');
const onAws = process.env.DB_SSL ? process.env.DB_SSL === 'true' : !isLocal;

// Knex creates one reusable PostgreSQL client for every route and manages a small connection pool.
const db = knex({
  client: 'pg',
  connection: {
    host: host,
    port: Number(secret.port || process.env.DB_PORT || 5432),
    user: secret.username || process.env.DB_USER || 'postgres',
    password: secret.password || process.env.DB_PASSWORD,
    database: secret.dbname || process.env.DB_NAME || 'srca',
    // Use TLS for RDS and no TLS for local PostgreSQL; DB_SSL can explicitly override the detection above.
    ssl: onAws ? { rejectUnauthorized: false } : false
  },
  pool: { min: 0, max: 5 }
});

module.exports = db;
