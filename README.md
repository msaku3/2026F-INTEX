# 2026F-INTEX
# SRCA INTEX web module

Mobile-first Express and EJS demo for Solomon Rise & Care Association. Pages use compact server-rendered HTML and inline CSS, with no client-side JavaScript or external UI libraries. Route data is in memory so the work queue and public totals are usable while the PostgreSQL schema is being finalized.

## Run locally

```sh
npm install
SESSION_SECRET="replace-with-a-long-random-value" npm start
```

The app listens on port 3000 by default; set `PORT` to change it. Open `/our-work` for the public page and `/login` for staff access. Demo accounts (all use MFA code `123456`):

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@srca.org` | `admin123` |
| Editor | `editor@srca.org` | `editor123` |
| Viewer | `viewer@srca.org` | `viewer123` |

These credentials and the in-memory session store are for local demonstration only. Replace them with a credential store, production session store, HTTPS, and a managed secret before deployment. `srca_role` and `srca_last_pillar` demonstrate cookie use; authorization is enforced using the server-side session role.

Field entries, businesses, and inquiries live in `routes/srca.js`. Search that module for `TODO: Replace with Knex PostgreSQL query` when wiring the finalized schema. The public page requests a small current-weather payload from Open-Meteo server-side; it falls back to an offline message if the service is unavailable.

## Try the inquiry workflow

Open `/contact`, choose a topic, and submit a sample inquiry. Contact displays a
confirmation after the inquiry is added to the demo CRM. Open `/signin`, sign in
as staff, and check the CRM inquiry list on `/admin`. Use All pillars to see
new inquiries, or choose Unassigned. Donation and partnership links open the
public form with a topic selected.

The CRM uses in-memory demo records. New inquiries and their status changes
are cleared when the server restarts. Use sample contact information for local
testing. Durable storage and real staff sign-in are still needed before launch.
