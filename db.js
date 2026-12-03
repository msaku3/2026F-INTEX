// db.js - one shared Knex connection for the whole app.
//
// On AWS (Elastic Beanstalk): the login comes from the environment
// property DB_SECRET, which Beanstalk fills in from AWS Secrets Manager
// (secret "srca/db-credentials"). Its value is the secret's JSON text:
//   {"username":"...","password":"...","host":"...","port":"5432","dbname":"srca"}
//
// On your laptop: there is no DB_SECRET, so it falls back to separate
// variables (DB_HOST, DB_USER, ...) or local defaults. Never hard-code the
// real AWS password in this file.

const knex = require('knex');

// Read the Secrets Manager JSON if Beanstalk provided it
let secret = {};
if (process.env.DB_SECRET) {
  try {
    secret = JSON.parse(process.env.DB_SECRET);
  } catch (err) {
    console.error('DB_SECRET is set but is not valid JSON');
  }
}

// Use SSL when talking to RDS. Local Postgres (localhost, 127.0.0.1, or a
// socket folder) usually has no SSL. DB_SSL=true/false overrides the guess.
const host = secret.host || process.env.DB_HOST || 'localhost';
const isLocal = ['localhost', '127.0.0.1'].includes(host) || host.startsWith('/');
const onAws = process.env.DB_SSL ? process.env.DB_SSL === 'true' : !isLocal;

const db = knex({
  client: 'pg',
  connection: {
    host: host,
    port: Number(secret.port || process.env.DB_PORT || 5432),
    user: secret.username || process.env.DB_USER || 'postgres',
    password: secret.password || process.env.DB_PASSWORD,
    database: secret.dbname || process.env.DB_NAME || 'srca',
    // RDS requires an encrypted connection; local Postgres usually doesn't
    ssl: onAws ? { rejectUnauthorized: false } : false
  },
  pool: { min: 0, max: 5 }
});

module.exports = db;
