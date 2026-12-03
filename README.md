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
- Admin dashboard with database-backed field entries, donor inquiries, and field-app questions.
- Admin and editor actions to approve or reject field entries, update inquiry statuses, and create a reply draft.
- Admin-only CSV export of inquiries.
- Inquiry filtering by status and pillar.
- Shared staff question inbox: field app questions are saved to PostgreSQL, and staff can answer them in the website admin dashboard.

## Field app

The field app is a mobile-first progressive web app (PWA) served at `/field/`; its files are in `public/field/`. It is designed for field staff using phones where internet access may be slow or unavailable.

### Open and install

For local testing, start the Express server and open [http://localhost:3000/field/](http://localhost:3000/field/). To use it offline on a phone, open the deployed HTTPS page once while connected so the service worker can cache the app shell. The app requests device permission when staff use GPS or the camera. When updating the app, change `CACHE_NAME` in `public/field/sw.js` so installed copies can refresh their cached files.

### Record updates

Staff can create, edit, and delete saved field updates. Each update records a project, pillar, type (visit, people served, business metrics, or story), date, and optional people-served, employee, hours-worked, monthly-revenue, and note fields. Staff can also add GPS coordinates and up to five photos; the app requires the photo-consent checkbox before saving an update that includes photos.

The home screen includes a daily checklist and notes. Staff can edit their checklist tasks. Questions are saved on the device for offline use, then synchronized to the website when online. The website admin dashboard provides the shared question inbox and response form.

### Offline storage and database sync

Updates are stored on the device in IndexedDB when available, with browser-storage fallbacks. When a connection returns, queued updates are sent to `POST /api/field-entries`. The server validates the entry and saves its data in PostgreSQL's `field_entry` table with `review_status` set to `pending`. The server uses the phone-generated client entry ID to avoid duplicate rows on retries. If an entry has already been reviewed, the server returns a conflict instead of overwriting the reviewed record. Photos upload to private S3 and their object keys are stored in the `photo` table.

Synced records and questions are credited to `FIELD_STAFF_ID` (defaults to `3`) until the field app is connected to real staff accounts. The project's list in the field form is currently defined in the app code and uses project IDs that must exist in the database.

### Pilot sign-in

The app displays local pilot credentials: staff `PILOT01` / `2468` and pilot admin `ADMIN01` / `8642`. These are demonstration credentials, not secure staff authentication. The sign-in check happens in the browser, and the sync endpoint does not verify the signed-in staff identity. Add server-side authentication before using the app with real staff data.

The server accepts photo files in the sync request, but `fieldEntries.js` does not yet store them in S3 or another server-side file store. Photos remain available only on the device.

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

Businesses, newly registered donor accounts, and sample field entries are stored in server memory. Donor/visitor inquiries and field-app questions are stored in PostgreSQL and are shared across staff admin sessions.

The app connects to PostgreSQL through Knex (`db.js`). `/health/db` checks the connection. Field questions use `staff_question`, created by `db/migrations/001_create_staff_question.sql`. Website inquiries use the existing `contact`, `inquiry`, `inquiry_pillar`, and `pillar` tables, with dashboard workflow and full form details added by `db/migrations/002_persist_website_inquiries.sql`. Field photo storage adds a general photo-consent flag to `field_entry` and a unique S3 key index to `photo` through `db/migrations/003_field_photo_storage.sql`. Apply all three migrations to RDS before deploying these changes. Set `FIELD_STAFF_ID` to an existing `staff_user.staff_id` and `FIELD_PHOTOS_BUCKET` to the private S3 bucket name. Donor-account routes still use in-memory records. The admin workflow does not provide CRUD management for projects.

The Field app keeps local photos and uploads a server copy when online. The Elastic Beanstalk role needs S3 `PutObject`, `GetObject`, and `DeleteObject` access scoped to the private bucket's `field-entries/*` prefix. Admin previews use short-lived signed URLs; bucket objects are not public. The field app's demo sign-in is not connected to staff accounts; synced records and questions are attributed to the staff ID configured by `FIELD_STAFF_ID`. This version also does not include online payment processing or a university application and scoring workflow. Treat sample dashboard totals and map/project information as demonstration data.

## Technology

- Node.js and Express for the server and routes.
- EJS for server-rendered pages.
- PostgreSQL (AWS RDS) through Knex.
- Offline field app (PWA) in `public/field/`. Bump `CACHE_NAME` in `public/field/sw.js` whenever the field app changes so phones get the new version.
- AWS SDK for Simple Email Service (SES) for a limited test acknowledgment workflow.
- AWS SDK for S3 for private Field app photo storage and temporary admin previews.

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
| `FIELD_PHOTOS_BUCKET` | Private S3 bucket name for Field app photo uploads and admin previews. |
| `FIELD_PHOTOS_REGION` | Optional S3 bucket region. Defaults to `AWS_REGION`, then `SES_REGION`, then `ap-southeast-2`. |
| `INQUIRY_EMAIL_PREVIEW` | Set to `1` in non-production to print an acknowledgment preview in the server output. |

The app does not load a `.env` file automatically. Set environment variables in your terminal or hosting environment. SES also requires valid AWS credentials and email verification in AWS. Never add AWS credentials or other secrets to source control.
