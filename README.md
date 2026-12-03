# Solomon Rise & Care Association Website

Website project for Solomon Rise & Care Association (SR&C), a charitable association in the Solomon Islands. The site shares SR&C's work in education, basic human needs, and job creation, and gives donors, universities, businesses, and other partners a way to contact the organization.

## Features in this version

### Public website

- Home, About, Explore, Impact Map, Our Work, Get Involved, Donate, Contact, Accountability, and Privacy Policy pages.
- Inquiry forms for donors, universities, businesses, and other partners. Links from Get Involved and Donate preselect the relevant inquiry topic.
- Inquiry form validation for required details, areas of interest, support type, and consent to be contacted.
- Donor account registration and sign-in demonstration.

The Donate page collects donation preferences and directs visitors to contact SR&C about next steps. It does not process card or bank payments.

### Staff admin area

- Staff sign-in with a role-based demonstration for admin, editor, and viewer accounts, followed by a demo verification code.
- Admin dashboard with sample field entries and inquiries.
- Admin and editor actions to approve or reject field entries, update inquiry statuses, and create a reply draft.
- Admin-only CSV export of inquiries.
- Inquiry filtering by status and pillar.

## Field app

The field app is an installable, mobile-first progressive web app served at `/field/` (the files are in `public/field/`). Open it once while online on the device to cache the app shell for later offline use.

- Pilot staff can record project visits, people served, business metrics, and stories. Entries can include a date, GPS coordinates, a note, and up to five photos with consent.
- Entries are saved in the browser on the phone, using IndexedDB when available, so staff can create, edit, and delete their local records without a connection.
- When the phone reconnects, queued entries are sent to `POST /api/field-entries`. The API stores accepted field-entry data in PostgreSQL with a pending review status. Repeated uploads with the same client entry ID are ignored or updated instead of creating duplicate rows.
- The app includes a daily agenda, daily notes, saved-record list, and a pilot admin view for activity and staff questions. These app-side items are stored on the device.

Pilot field-app sign-ins are `PILOT01` / `2468` for staff and `ADMIN01` / `8642` for the pilot admin. These credentials are hard-coded in the app for demonstration and are not secure authentication.

For local testing, start the Express server and open [http://localhost:3000/field/](http://localhost:3000/field/). For offline use, load the page on the device while connected first; queued entries sync when a connection returns.

## Run locally

Requirements: Node.js and npm. From the project folder, run:

```powershell
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). The server uses port `3000` by default. To use another port, set `PORT` in your terminal before running `npm start`.

For local development, you can set a session secret in PowerShell:

```powershell
$env:SESSION_SECRET = "replace-with-a-long-random-value"
npm start
```

The app has a built-in demo fallback secret so it can start without this setting. Use a private secret and production-ready session storage before deployment. Do not commit real secrets to the repository.

## Demo staff sign-in

Use one of these local accounts. Each account uses the verification code `123456` after the password step.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@srca.org` | `admin123` |
| Editor | `editor@srca.org` | `editor123` |
| Viewer | `viewer@srca.org` | `viewer123` |

Go to `/signin` to sign in. Successful staff sign-in opens `/admin`. These accounts and the verification code are for demonstration only.

## Data and current limitations

Inquiry submissions, businesses, newly registered donor accounts, and the sample entries shown in the website admin dashboard are stored in server memory. They are lost when the server restarts. The field app separately saves records on the device and sends them to PostgreSQL when online.

The app connects to PostgreSQL through Knex (`db.js`). `/health/db` checks the connection, and the field app sync endpoint (`POST /api/field-entries`, in `fieldEntries.js`) saves field entries to the `field_entry` table as pending review. The website admin dashboard still reads its sample field entries from in-memory data; it does not yet display or review the rows synced by the field app. Inquiry and donor-account routes also still use in-memory records. The admin workflow does not provide CRUD management for projects.

Field photos are saved on the device, but the sync route does not yet store them in S3 or another server-side storage service. The field app's demo sign-in is not connected to staff accounts; synced records are attributed to the staff ID configured by `FIELD_STAFF_ID`. This version also does not include online payment processing or a university application and scoring workflow. Treat sample dashboard totals and map/project information as demonstration data.

## Technology

- Node.js and Express for the server and routes.
- EJS for server-rendered pages.
- PostgreSQL (AWS RDS) through Knex.
- Offline field app (PWA) in `public/field/`. Bump `CACHE_NAME` in `public/field/sw.js` whenever the field app changes so phones get the new version.
- AWS SDK for Simple Email Service (SES) for a limited test acknowledgment workflow.

## Optional settings

| Variable | Purpose |
| --- | --- |
| `PORT` | Web server port. Defaults to `3000`. |
| `SESSION_SECRET` | Secret for signing session cookies. |
| `SRCA_CONTACT_NAME` | Name shown for the public contact person. |
| `SRCA_CONTACT_ROLE` | Role shown for the public contact person. |
| `SRCA_CONTACT_EMAIL` | Public contact email address. |
| `SES_REGION` | AWS SES region. Defaults to `ap-southeast-2`. |
| `SES_TEST_EMAIL` | Test address for the optional SES acknowledgment. The current code only sends when the inquiry email matches this address. |
| `DB_SECRET` | On AWS: the Secrets Manager JSON (`srca/db-credentials`) with `username`, `password`, `host`, `port`, `dbname`. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Local database, used when `DB_SECRET` isn't set. Defaults: `localhost`, `5432`, `postgres`, none, `srca`. |
| `DB_SSL` | `true` or `false` to override the SSL guess (SSL is on for any non-local host). |
| `FIELD_STAFF_ID` | Staff ID credited for field app entries until field staff sign in. Defaults to `3`. |
| `INQUIRY_EMAIL_PREVIEW` | Set to `1` in non-production to print an acknowledgment preview in the server output. |

The app does not load a `.env` file automatically. Set environment variables in your terminal or hosting environment. SES also requires valid AWS credentials and email verification in AWS. Never add AWS credentials or other secrets to source control.
