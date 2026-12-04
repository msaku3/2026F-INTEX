// This module is the one place where the application configures its PostgreSQL connection. Route modules import
// the exported `db` value and use Knex's query builder instead of opening independent database connections.
// A shared Knex client manages a bounded pool, which avoids creating a brand-new TCP connection for every query.
let knex = require('knex');

// In the deployed environment, DB_SECRET may contain the JSON value retrieved from AWS Secrets Manager.
// Keeping credentials in a deployment secret means passwords do not need to be committed to Git. Local
// development can instead provide DB_HOST, DB_USER, DB_PASSWORD, and DB_NAME individually as environment values.
// Never replace these fallbacks with a real shared password: source files are copied into version control.
let secret = {};
if (process.env.DB_SECRET) {
  try {
    // Parse the secret once at startup. If its value is malformed, the catch keeps the process alive so the
    // individual environment fallbacks can still be used; database connection attempts will reveal missing data.
    secret = JSON.parse(process.env.DB_SECRET);
  } catch (err) {
    console.log('DB_SECRET is set but it is not valid JSON');
  }
}

// Prefer connection details from the secret, then individual environment variables, then safe local defaults.
// The host is also used to guess whether a connection is local; DB_SSL can explicitly override that guess.
const host = secret.host || process.env.DB_HOST || 'localhost';
const isLocal = ['localhost', '127.0.0.1'].includes(host) || host.startsWith('/');
const onAws = process.env.DB_SSL ? process.env.DB_SSL === 'true' : !isLocal;

// Configure Knex for PostgreSQL. Each property below maps to the connection information understood by the `pg`
// driver. The pool permits zero idle connections when unused and caps simultaneous pooled connections at five.
const db = knex({
  client: 'pg',
  connection: {
    host: host,
    port: Number(secret.port || process.env.DB_PORT || 5432),
    user: secret.username || process.env.DB_USER || 'postgres',
    password: secret.password || process.env.DB_PASSWORD,
    database: secret.dbname || process.env.DB_NAME || 'srca',
    // RDS normally requires TLS, while a local Postgres process commonly accepts a direct connection. The
    // selected setting is based on the host heuristic above unless DB_SSL was explicitly provided. The
    // rejectUnauthorized:false choice accepts the managed database certificate chain configuration used here;
    // deployments with a configured CA bundle can tighten this by validating that certificate explicitly.
    ssl: onAws ? { rejectUnauthorized: false } : false
  },
  pool: { min: 0, max: 5 }
});

module.exports = db;
