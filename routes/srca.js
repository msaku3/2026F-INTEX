// This module defines the main HTTP routes for the SR&C website: public pages and map data, member sign-in,
// donor/visitor inquiry creation, staff dashboard work, and public impact summaries. Each `router.get` handler
// answers a read/navigation request and each `router.post` handler processes a submitted form or API action.
// Helper functions above and between routes translate database rows into view models, check authorization,
// calculate display metrics, and build redirects. The file uses the shared Knex client from ../db so every route
// talks to the same configured PostgreSQL database. Some sample data and demo staff credentials remain for pilot
// presentation/sign-in behavior, so read the comments around those sections before treating them as production data.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const inquiryOptions = require('./inquiry-options');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const db = require('../db');
const fieldPhotos = require('../fieldPhotos');
const bcrypt = require('bcryptjs');

const ses = new SESClient({ region: process.env.SES_REGION || 'ap-southeast-2' });

// These hand-written records are fallback/demo data for a dashboard preview. They exist in this Node process's
// memory only, so they disappear when the server restarts and are not shared between deployment instances.
// The production path attempts to load field entries from PostgreSQL below; keeping this sample array as a
// fallback prevents an empty preview during local development but should not be confused with durable records.
const entries = [
  { id: 'E-101', project: 'Kukum Learning Centre', pillar: 'Education', type: 'People served', date: '2026-11-28', gps: '-9.4333, 159.9500', metricLabel: 'Learners', metricValue: 42, consent: true, submittedBy: 'M. Ramo', status: 'approved' },
  { id: 'E-102', project: 'Gizo Safe Water', pillar: 'Basic Human Needs', type: 'Households reached', date: '2026-11-30', gps: '-8.1030, 156.8419', metricLabel: 'Households', metricValue: 18, consent: true, submittedBy: 'L. Talo', status: 'pending' },
  { id: 'E-103', project: 'SoloSideQuests', pillar: 'Job Creation', type: 'Business activity', date: '2026-11-29', gps: '-9.4456, 159.9729', metricLabel: 'Local guides trained', metricValue: 6, consent: true, submittedBy: 'J. Kera', status: 'pending' },
  { id: 'E-104', project: 'Honiara Family Shelter', pillar: 'Basic Human Needs', type: 'People served', date: '2026-11-20', gps: '-9.4310, 159.9550', metricLabel: 'People', metricValue: 25, consent: false, submittedBy: 'P. Sade', status: 'pending' },
  { id: 'E-105', project: 'Malaita School Supplies', pillar: 'Education', type: 'People served', date: '2026-11-25', gps: '-9.4330, 160.0160', metricLabel: 'Students', metricValue: 31, consent: true, submittedBy: 'A. Rini', status: 'approved' }
];
const businesses = [
  { name: 'SoloSideQuests', status: 'active' }, { name: 'Gizo Coconut Crafts', status: 'active' },
  { name: 'Malaita Market Garden', status: 'active' }, { name: 'Honiara Weaving Circle', status: 'inactive' }
];
// This map is a demonstration-only staff directory used by the pilot login flow. It stores sample passwords in
// source code and therefore is not a production credential system. Production sign-in must use a managed identity
// provider or properly provisioned database accounts with password hashing, account lifecycle, and MFA controls.
const demoUsers = {
  'admin@srca.org': { password: 'admin123', role: 'admin', name: 'SR&C Administrator' },
  'editor@srca.org': { password: 'editor123', role: 'editor', name: 'Field Editor' },
  'viewer@srca.org': { password: 'viewer123', role: 'viewer', name: 'Read-only Viewer' }
};
const staffRoles = ['admin', 'editor', 'viewer'];
const pillars = ['Education', 'Basic Human Needs', 'Job Creation'];

// AUTHORIZATION helper for dashboard reads. Express calls this function before the protected route; it checks
// the server-side session for an allowed staff role. A member account has role `member` and is not an admin user.
// `next()` hands control to the requested route only after the role passes, while redirecting unauthenticated or
// unexpected roles back to the sign-in path. This protects the server response even if someone manually types a URL.
function requireStaff(req, res, next) {
  if (!req.session.user || !staffRoles.includes(req.session.user.role)) return res.redirect('/login');
  next();
}
// AUTHORIZATION helper for writes and other restricted actions. It first requires a recognized staff role, then
// allows only admin/editor to proceed. Viewers are allowed to read the dashboard but receive HTTP 403 when they
// attempt a mutation. This server check is essential because a browser can submit a POST directly even when the
// corresponding button is hidden in the EJS template; client-side visibility is not an authorization boundary.
function requireEditor(req, res, next) {
  if (!req.session.user || !staffRoles.includes(req.session.user.role)) return res.redirect('/login');
  if (!['admin', 'editor'].includes(req.session.user.role)) return res.status(403).send('Your viewer role cannot change records.');
  next();
}
// Create the session state for a supporter account after successful registration or password verification.
// The session stores only the account identifiers/display values and a `member` role, not the password or hash.
// The cookie repeats the role as a display hint, but protected routes use req.session.user as their authority.
// Saving the session before redirecting ensures the browser's next GET can read the newly created identity.
function setMemberSession(req, res, account) {
  req.session.user = { contactId: account.contactId, email: account.email, name: account.name, role: 'member' };
  res.cookie('srca_role', 'member', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 });
  req.session.save(() => res.redirect('/account'));
}
// Calculate the number of elapsed weekdays after a submitted date for the dashboard's overdue-inquiry badge.
// UTC date arithmetic avoids local daylight-saving changes altering the day count. Saturday and Sunday are
// skipped, but public holidays are not considered, so this is a simple weekday estimate rather than a calendar
// service-level agreement calculator. The caller compares the result with its five-business-day threshold.
function businessDaysBetween(startValue, end = new Date()) {
  const start = new Date(`${startValue}T00:00:00Z`);
  let count = 0;
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}
// Normalize JSON values from PostgreSQL. Depending on the column type and driver configuration, JSONB may already
// be an object/array or may arrive as a serialized string. Leave non-strings untouched; parse strings; and return
// a caller-supplied fallback for null or malformed data so one damaged optional field does not crash the whole page.
function parseJsonValue(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch (error) { return fallback; }
}
// Normalize a database Date, timestamp string, or date-like value into YYYY-MM-DD. HTML date inputs require this
// exact shape, and using it in view models avoids timezone text in date-only display. Invalid input falls back to
// its first ten characters so an unusual but recognizable database value can still be shown for manual correction.
function dateOnly(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : date.toISOString().slice(0, 10);
}
// MAP one joined database inquiry into the model consumed by admin.ejs. This is a presentation adapter: it gives
// database rows predictable names and defaults, but does not write anything back. The `db-` prefix distinguishes
// persisted IDs from the demo sample IDs, and optional JSON details are unpacked into fields the CRM can display.
// Explicit Boolean/array/string fallbacks keep templates from having to defend against null database columns.
function mapDatabaseInquiry(row, selectedPillars = []) {
  const details = parseJsonValue(row.details, {});
  return {
    id: `db-${row.inquiry_id}`,
    databaseInquiry: true,
    databaseId: row.inquiry_id,
    contactId: row.contact_id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    organizationAndRole: details.organizationAndRole || row.organization || '',
    country: details.country || '',
    state: details.state || '',
    support: Array.isArray(details.support) ? details.support : [],
    givingRange: details.givingRange || '',
    universityAndProgram: details.universityAndProgram || '',
    subject: inquiryOptions.types[row.inquiry_type] || row.inquiry_type,
    inquiryType: row.inquiry_type,
    pillars: selectedPillars,
    pillar: selectedPillars.join(', ') || 'General',
    status: row.status || 'New',
    createdAt: dateOnly(row.submitted_at),
    lastResponseAt: dateOnly(row.last_response_at || row.first_response_at),
    message: row.message,
    newsletterOptIn: Boolean(details.newsletterOptIn),
    contactConsent: Boolean(details.contactConsent),
    sourcePage: row.source_page || '',
    donationDetails: details.donationDetails || null,
    contactConsentAt: details.contactConsentAt || null,
    replies: parseJsonValue(row.replies, []),
    draft: row.reply_draft || ''
  };
}
// READ helper for the admin inquiry CRM. Contact details live in contact, inquiry workflow/message fields live in
// inquiry, and pillar labels use the many-to-many inquiry_pillar junction table. Two queries avoid repeating the
// main contact/inquiry columns once per pillar. `inquiryId` optionally narrows the result to a single item for a
// reply action; without it, the admin sees the full newest-first list.
async function loadDatabaseInquiries(inquiryId = null) {
  // Start with one row per inquiry by joining its required contact. Select only fields used by the CRM, then order
  // newest-first. Building a query object first lets the optional filter be attached before Knex executes it.
  const query = db('inquiry as inquiry')
    .join('contact as contact', 'contact.contact_id', 'inquiry.contact_id')
    .select('inquiry.inquiry_id', 'inquiry.contact_id', 'inquiry.inquiry_type', 'inquiry.message',
      'inquiry.source_page', 'inquiry.submitted_at', 'inquiry.first_response_at', 'inquiry.last_response_at',
      'inquiry.status', 'inquiry.details', 'inquiry.replies', 'inquiry.reply_draft',
      'contact.name', 'contact.email', 'contact.phone', 'contact.organization')
    .orderBy('inquiry.submitted_at', 'desc');
  if (inquiryId !== null) query.where('inquiry.inquiry_id', inquiryId);
  const rows = await query;
  if (!rows.length) return [];
  // Retrieve all pillar associations in one second query rather than issuing one extra query for each inquiry.
  // The result is grouped below by inquiry ID, then passed into the adapter alongside each base row.
  const pillarRows = await db('inquiry_pillar as link')
    .join('pillar as pillar', 'pillar.pillar_id', 'link.pillar_id')
    .select('link.inquiry_id', 'pillar.pillar_name')
    .whereIn('link.inquiry_id', rows.map(row => row.inquiry_id));
  const pillarNames = new Map();
  for (const row of pillarRows) {
    const names = pillarNames.get(String(row.inquiry_id)) || [];
    names.push(row.pillar_name);
    pillarNames.set(String(row.inquiry_id), names);
  }
  return rows.map(row => mapDatabaseInquiry(row, pillarNames.get(String(row.inquiry_id)) || []));
}
// Convert a template-facing `db-123` inquiry identifier back to its integer primary key. Reject non-database
// sample IDs, non-numeric suffixes, unsafe integers, and zero/negative values before building a database query.
// This prevents an arbitrary URL parameter from being treated as a trusted integer by downstream handlers.
function parseDatabaseInquiryId(id) {
  if (!String(id).startsWith('db-')) return null;
  const value = Number(String(id).slice(3));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
// Calculate summary values for the dashboard and public impact page. Only approved field entries contribute to
// reported impact totals, while pending counts and overdue inquiries are workflow indicators. The optional input
// arrays let the same function serve database-backed data and the small in-memory sample fallback.
function metrics(fieldEntries = entries, inquiries = []) {
  const approved = fieldEntries.filter(entry => entry.status === 'approved');
  return {
    peopleServed: approved.reduce((sum, e) => sum + Number(e.peopleServed ?? (e.type === 'People served' ? e.metricValue : 0) ?? 0), 0),
    activeBusinesses: businesses.filter(b => b.status === 'active').length,
    pendingEntries: fieldEntries.filter(e => e.status === 'pending').length,
    overdueInquiries: inquiries.filter(i => !i.lastResponseAt && businessDaysBetween(i.createdAt) > 5).length,
    approvedEntries: approved
  };
}

// GET /signin renders the combined account page for anonymous visitors. If a valid session already exists, route
// the staff user to the admin dashboard or a member to their own account instead of asking them to sign in again.
router.get('/signin', (req, res) => {
  if (req.session.user && staffRoles.includes(req.session.user.role)) return res.redirect('/admin');
  if (req.session.user && req.session.user.role === 'member') return res.redirect('/account');
  res.render('account', { title: 'Sign In', error: null, staffError: null, notice: null, user: null });
});
// GET /privacy renders the public privacy notice; no database record is changed here.
router.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy Policy' }));
// GET /accountability renders the static reporting and governance information page.
router.get('/accountability', (req, res) => res.render('accountability', { title: 'Accountability' }));
// Preserve older staff login links by sending them to the staff section of the combined sign-in page.
router.get('/login', (req, res) => res.redirect('/signin#staff-sign-in'));

// PUBLIC READ API for the map. The query deliberately limits results to approved entries with coordinates and
// selects only public project/metric fields. It does not return staff identities, consent names, inquiry data, or
// unapproved locations. Photo links are generated separately and only when photo consent is recorded. The final
// response is shaped for map markers rather than exposing raw database rows.
router.get('/api/public/impact-map', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const rows = await db('field_entry as entry')
      .join('project as project', 'project.project_id', 'entry.project_id')
      .leftJoin('pillar as pillar', 'pillar.pillar_id', 'project.pillar_id')
      .where('entry.review_status', 'approved')
      .whereNotNull('project.latitude')
      .whereNotNull('project.longitude')
      .select(
        'entry.entry_id', 'entry.project_id', 'entry.entry_type', 'entry.entry_date',
        'entry.people_served', 'entry.employees', 'entry.hours', 'entry.monthly_revenue',
        'entry.note', 'entry.photo_consent', 'project.project_name', 'project.latitude',
        'project.longitude', 'pillar.pillar_name'
      )
      .orderBy('entry.entry_date', 'desc')
      .orderBy('entry.entry_id', 'desc');

    const validRows = rows.filter(row => {
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
    });
    const photoRows = validRows.filter(row => row.photo_consent).map(row => row.entry_id);
    let photosByEntry = new Map();
    if (photoRows.length) {
      try {
        const photos = await db('photo').whereIn('entry_id', photoRows).select('entry_id', 's3_key');
        const publicPhotos = await Promise.all(photos.map(async photo => {
          try { return { entryId: photo.entry_id, url: await fieldPhotos.signedReadUrl(photo.s3_key) }; }
          catch (error) {
            console.warn('Could not create an approved map photo preview:', error.code || error.name);
            return { entryId: photo.entry_id, url: null };
          }
        }));
        photosByEntry = publicPhotos.reduce((byEntry, photo) => {
          if (!photo.url) return byEntry;
          const key = String(photo.entryId);
          const existing = byEntry.get(key) || [];
          existing.push(photo.url);
          byEntry.set(key, existing);
          return byEntry;
        }, new Map());
      } catch (error) {
        console.warn('Approved map records loaded without photos:', error.code || error.name);
      }
    }

    // Keep one current listing per project or business. A business listing is
    // identified by an approved business-metrics field entry for that project.
    const listings = new Map();
    for (const row of validRows) {
      const type = row.entry_type === 'business metrics' ? 'business' : 'project';
      const key = `${type}-${row.project_id}`;
      if (listings.has(key)) continue;
      const metrics = [];
      if (row.people_served != null) metrics.push(`${row.people_served} people served`);
      if (row.employees != null) metrics.push(`${row.employees} employees`);
      if (row.hours != null) metrics.push(`${row.hours} hours`);
      if (row.monthly_revenue != null) metrics.push(`SBD ${row.monthly_revenue} monthly revenue`);
      const date = row.entry_date instanceof Date ? row.entry_date.toISOString().slice(0, 10) : String(row.entry_date).slice(0, 10);
      listings.set(key, {
        id: key,
        title: row.project_name,
        type,
        pillar: row.pillar_name || 'Community work',
        date,
        detail: [row.note, metrics.join(' · ')].filter(Boolean).join(' · ') || 'SR&C field update approved for sharing.',
        lat: Number(row.latitude),
        lng: Number(row.longitude),
        photos: photosByEntry.get(String(row.entry_id)) || []
      });
    }
    return res.json({ listings: [...listings.values()] });
  } catch (error) {
    console.error('Could not load approved impact-map records:', error.code || error.name);
    return res.status(503).json({ error: 'Approved map records are temporarily unavailable.' });
  }
});
// Demo staff sign-in is a two-step flow: password first, then the fixed pilot code.
// POST /login handles the two steps of the demo staff flow: password verification, then the pilot verification code.
// This sample flow is not a replacement for production identity management.
router.post('/login', (req, res) => {
  // The form posts twice: first with an email/password, then with a verification code. If a code field is present,
  // treat the request as step two and require the pending user data previously saved in the server session.
  if (req.body.code !== undefined) {
    const pending = req.session.pendingMfa;
    if (!pending || req.body.code.trim() !== '123456') {
      return res.status(400).render('login', { title: 'Staff Sign In', error: 'That code didn\'t work. Try again.', pendingMfa: Boolean(pending) });
    }
    req.session.user = pending;
    delete req.session.pendingMfa;
    res.cookie('srca_role', pending.role, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 });
    return req.session.save(() => res.redirect('/admin'));
  }
  // Normalize the supplied email before object lookup so capitalization and surrounding spaces do not affect the
  // demo account match. This particular sample flow reads demoUsers; production should query a trusted identity
  // system and compare password hashes rather than using the in-source demonstration values.
  const email = String(req.body.email || '').trim().toLowerCase();
  const account = demoUsers[email];
  if (!account || account.password !== req.body.password) {
    return res.status(400).render('account', { title: 'Sign In', user: null, error: null, notice: null, staffError: 'That email or password isn\'t right.' });
  }
  req.session.pendingMfa = { email, role: account.role, name: account.name };
  res.render('login', { title: 'Verify sign in', error: null, pendingMfa: true });
});
// READ the signed-in member's account page. The session must exist before rendering; otherwise redirect to the
// combined sign-in page. The page receives only the user object already placed in the session, not a password.
router.get('/account', (req, res) => {
  if (!req.session.user) return res.redirect('/signin');
  res.render('account', { title: 'My Account', error: null, staffError: null, notice: null, user: req.session.user });
});
// CREATE /account/register creates a supporter identity. Validate and normalize user input first, require explicit
// privacy consent, hash the password with bcrypt, then use one database transaction so the contact and supporter
// account rows are committed together or rolled back together. Only after the transaction succeeds is a member
// session created. This workflow remains separate from staff/admin roles and their authorization checks.
router.post('/account/register', (req, res) => {
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const privacyAccepted = req.body.privacyConsent === 'accepted';
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!privacyAccepted) {
    return res.status(400).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'Please read and accept the Privacy Policy to create an account.' });
  }
  if (name.length < 2 || name.length > 100 || !validEmail || password.length < 10 || password.length > 200) {
    return res.status(400).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'Add your name, a valid email, and a password between 10 and 200 characters.' });
  }

  bcrypt.hash(password, 12)
    .then((passwordHash) => {
      // A transaction groups the contact and account operations into one all-or-nothing unit. If the account
      // insert fails after creating a contact, PostgreSQL rolls the transaction back so a partial registration
      // does not remain. `trx` is used instead of the shared db object to keep each query inside this transaction.
      return db.transaction((trx) => {
        // CREATE or update the matching contact using its unique email. The conflict clause reuses an existing
        // contact record and updates only its name, then returning() supplies the contact primary key needed by
        // the supporter_account foreign key. It intentionally does not overwrite unrelated contact information.
        return trx('contact')
          .insert({ name: name, email: email, contact_type: 'donor' })
          .onConflict('email')
          .merge(['name'])
          .returning('contact_id')
          .then((rows) => {
            const contactId = rows[0].contact_id;
            // READ to see whether this contact already owns a supporter account. The application treats one
            // contact as having at most one login, so an existing row becomes a controlled duplicate-registration
            // error and causes the surrounding transaction to roll back.
            return trx('supporter_account').where({ contact_id: contactId }).first()
              .then((existing) => {
                if (existing) {
                  throw new Error('ACCOUNT_EXISTS');
                }
                return trx('supporter_account').insert({ contact_id: contactId, password_hash: passwordHash });
              })
              .then(() => contactId);
          });
      });
    })
    .then((contactId) => {
      setMemberSession(req, res, { contactId: contactId, name: name, email: email });
    })
    .catch((err) => {
      // Handle both the explicit duplicate-account condition and PostgreSQL's unique-constraint code 23505.
      // The database constraint is the final protection against two sign-up requests racing between the earlier
      // existence check and insert. Other errors are logged server-side and shown as a generic message to avoid
      // exposing database internals to the public visitor.
      if (err.message === 'ACCOUNT_EXISTS' || err.code === '23505') {
        return res.status(409).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'An account with this email already exists.' });
      }
      console.log('Error creating account:', err);
      res.status(500).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'Something went wrong. Please try again.' });
    });
});
// AUTHENTICATE /account/login looks up the supporter account from the normalized email, uses bcrypt.compare to
// check the submitted password against its stored one-way hash, updates the login timestamp after success, then
// creates the member session. Invalid email/password combinations use a generic response so the page does not
// disclose whether a particular address has an account.
//ROUTE: POST /account/login (donor sign in)
router.post('/account/login', (req, res) => {
  // Stage 1: normalize the two credential values and prepare one generic error message. Returning the same
  // message for an unknown email and a wrong password avoids revealing which addresses have supporter accounts.
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const wrongLogin = 'Email or password was not recognized. New here? Create a donor account.';

  // READ the contact/account pair using the unique email. The join connects the public contact identity to its
  // separate password row; selecting only the needed columns avoids loading unrelated contact fields.
  db('contact')
    .join('supporter_account', 'contact.contact_id', 'supporter_account.contact_id')
    .select('contact.contact_id', 'contact.name', 'contact.email', 'supporter_account.account_id', 'supporter_account.password_hash')
    .where('contact.email', email)
    .first()
    .then((account) => {
      if (!account) {
        return null;
      }
      // COMPARE the submitted password with the saved bcrypt hash. bcrypt handles the salt and work factor stored
      // in that hash; the plaintext password is never written back to PostgreSQL. Return the account only when the
      // comparison succeeds, otherwise continue through the chain with null and show the generic error.
      return bcrypt.compare(password, account.password_hash)
        .then((matches) => (matches ? account : null));
    })
    .then((account) => {
      if (!account) {
        return res.status(400).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: wrongLogin });
      }
      // UPDATE the successful sign-in timestamp, then create a session from the account's public identity fields.
      // Waiting for the database update before redirecting ensures last_login_at reflects this successful login.
      return db('supporter_account')
        .where({ account_id: account.account_id })
        .update({ last_login_at: db.fn.now() })
        .then(() => {
          setMemberSession(req, res, { contactId: account.contact_id, name: account.name, email: account.email });
        });
    })
    .catch((err) => {
      console.log('Error signing in:', err);
      res.status(500).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'Something went wrong. Please try again.' });
    });
});
// LOG OUT either kind of signed-in user by destroying the server-side session and clearing the role hint cookie.
// The callback waits for session destruction before redirecting, so a later request cannot reuse the old session.
router.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('srca_role');
    res.redirect('/our-work');
  });
});

const donationInquiryOptions = {
  // These arrays are server-side allowlists for donor-intent fields. The form has matching labels in contact.ejs;
  // keeping validation values here means a crafted POST cannot submit unsupported gift ranges or methods.
  range: ['Under $100', '$100–$499', '$500–$999', '$1,000–$4,999', '$5,000 or more', 'Not sure yet'],
  frequency: ['One-time', 'Monthly', 'Yearly', 'Not sure yet'],
  focus: ['Education', 'Basic Human Needs', 'Job Creation', 'Where it is needed most', 'Not sure yet'],
  method: ['Card, when online giving is available', 'Check or money order', 'Bank transfer', 'Discuss options with SR&C', 'Not sure yet']
};

// CREATE /inquiry receives the public website contact form. It normalizes and validates the supplied contact
// fields, topic/type, message, consent, and optional details; then transactionally saves or reuses the contact,
// creates a distinct inquiry row, and writes any pillar junction rows. Donor/visitor inquiries are not the same
// records as Field app staff_question messages. Optional email acknowledgement is a later external action, so
// SMTP/SES trouble must not roll back a successfully saved inquiry or cause the visitor's message to disappear.
router.post('/inquiry', async (req, res) => {
  // Stage 1: normalize raw request-body fields. req.body comes from a browser and must be treated as untrusted;
  // text() accepts only strings and trims whitespace, while selections() normalizes one checkbox or many into a
  // deduplicated array. This lets later validation use one predictable data shape.
  const body = req.body || {};
  const text = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const selections = key => [...new Set([body[key]].flat().filter(Boolean))];
  const type = text('inquiryType');
  const name = text('name');
  const email = text('email');
  const phone = text('phone');
  const organizationAndRole = text('organizationAndRole');
  const country = text('country');
  const state = text('state');
  const selectedPillars = selections('pillars');
  const support = selections('support');
  const givingRange = type === 'funder' ? text('givingRange') : '';
  const universityAndProgram = type === 'university' ? text('universityAndProgram') : '';
  const message = text('message');
  const sourcePage = text('sourcePage');
  const isOrganization = body.representsOrganization === 'yes' || ['university', 'business'].includes(type);
  const contactConsent = body.contactConsent === 'yes' || body.contactConsent === 'agreed';
  const donationDetails = type === 'donor' ? {
    range: text('donationRange'), frequency: text('donationFrequency'),
    focus: text('donationFocus'), method: text('donationMethod')
  } : null;
  // Older website links used these labels in the query/form. Map those legacy topic names to current inquiry
  // categories so bookmarks remain usable; the resolved value is still checked against the canonical allowlist.
  const oldTopics = {
    donations: 'donor', partnerships: 'other', 'university-project': 'university',
    'business-opportunity': 'business', 'community-support': 'volunteer-mentor', programs: 'other', general: 'other'
  };
  const validType = Object.hasOwn(inquiryOptions.types, type);
  const resolvedType = validType ? type : oldTopics[type];
  const validSource = inquiryOptions.sources.includes(sourcePage);

  // Stage 2: validate every field again on the server. Browser `required`, select choices, and maxlength settings
  // improve usability but are editable by a client. These checks enforce known types/countries/pillars/support
  // values, email shape and length, conditional organization/giving/university data, message size, consent, and
  // source-page allowlisting before any database transaction starts. A rejected request therefore writes nothing.
  if (!resolvedType || !Object.hasOwn(inquiryOptions.types, resolvedType) || !name || name.length > 120 ||
      email.length > 254 || !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email) ||
      phone.length > 40 || (isOrganization && !organizationAndRole) ||
      organizationAndRole.length > 200 || !Object.hasOwn(inquiryOptions.countries, country) ||
      state.length > 100 || !selectedPillars.length ||
      selectedPillars.some(pillar => !inquiryOptions.pillars.includes(pillar)) ||
      !support.length || support.some(item => !inquiryOptions.support.includes(item)) ||
      (resolvedType === 'funder' && !inquiryOptions.givingRanges.includes(givingRange)) ||
      (resolvedType === 'university' && (!universityAndProgram || universityAndProgram.length > 200)) ||
      (donationDetails && Object.entries(donationDetails).some(([key, value]) =>
        typeof value !== 'string' || !donationInquiryOptions[key].includes(value))) ||
      !message || message.length > 3000 || !contactConsent || !validSource) {
    return res.status(400).send('Please go back and complete all required inquiry fields, including consent to be contacted.');
  }

  // Stage 3: freeze a single receipt time for all rows created below and convert optional form values into the
  // structured JSON details column. The inquiry table keeps stable core fields; less universal form answers live
  // in details so one inquiry schema can support donor, business, and university contacts.
  const submittedAt = new Date();
  const emailAddress = email.toLowerCase();
  const details = {
    organizationAndRole,
    country: inquiryOptions.countries[country],
    countryCode: country,
    state,
    support,
    givingRange,
    universityAndProgram,
    newsletterOptIn: body.newsletterOptIn === 'yes',
    contactConsent,
    contactConsentAt: submittedAt.toISOString(),
    representsOrganization: isOrganization,
    donationDetails
  };
  try {
    // Stage 4: persist contact, inquiry, and pillar associations atomically. If any insert/foreign-key check fails,
    // Knex rolls the whole transaction back, so the admin will not see a message without its required contact or
    // its selected pillars. `trx` must be used for every query inside this callback to keep them in one transaction.
    await db.transaction(async trx => {
      // READ first using case-insensitive email comparison so the same person does not become two contacts merely
      // because one submission used capital letters. Reuse updates basic contact details, while a new email gets
      // a new contact row and the resulting primary key is used by the inquiry foreign key below.
      let contact = await trx('contact').whereRaw('LOWER(email) = ?', [emailAddress]).first();
      if (contact) {
        await trx('contact').where({ contact_id: contact.contact_id }).update({
          name, phone: phone || null, organization: organizationAndRole || null
        });
      } else {
        [contact] = await trx('contact')
          .insert({
          name, email: emailAddress, phone: phone || null,
          organization: organizationAndRole || null,
          contact_type: resolvedType, status: 'active'
          })
          .returning(['contact_id']);
      }

      // CREATE one inquiry record for each submitted message, even when this person already has a contact row.
      // This preserves the history of multiple separate questions/approaches from the same organization instead
      // of overwriting an earlier conversation. The initial workflow state is New and the reply array starts empty.
      const [inquiry] = await trx('inquiry')
        .insert({
          contact_id: contact.contact_id,
          inquiry_type: resolvedType,
          message,
          source_page: sourcePage,
          submitted_at: submittedAt,
          status: 'New',
          details: JSON.stringify(details),
          replies: JSON.stringify([])
        })
        .returning(['inquiry_id']);

      // Resolve the selected human-readable pillar names to database IDs. Compare counts to detect a deleted or
      // misconfigured pillar; if any requested value is missing, throw so the contact and inquiry writes roll back.
      // Then CREATE one junction row per selected pillar to represent the many-to-many association.
      const pillarRows = await trx('pillar').select('pillar_id', 'pillar_name').whereIn('pillar_name', selectedPillars);
      if (pillarRows.length !== selectedPillars.length) throw new Error('One or more selected pillars are missing from the database.');
      await trx('inquiry_pillar').insert(pillarRows.map(pillar => ({ inquiry_id: inquiry.inquiry_id, pillar_id: pillar.pillar_id })));
    });
  } catch (error) {
    console.error('Could not save website inquiry:', error.code || error.message || error.name);
    return res.status(503).send('Your inquiry could not be saved right now. Please try again in a few minutes.');
  }
  // Optional local preview branch logs a fake acknowledgement for developers without sending external email.
  // It is explicitly limited to non-production and a separate opt-in flag so normal inquiry creation has no
  // accidental email side effect during local testing.
  if (process.env.NODE_ENV !== 'production' &&
    process.env.INQUIRY_EMAIL_PREVIEW === '1') {
  console.info('[Inquiry acknowledgment preview]', {
    to: email,
    subject: 'We received your SR&C inquiry',
    text: 'Thank you for contacting Solomon Rise & Care Association. We received your inquiry. Our team will review it and follow up by email.'
  });
}//Tell Contact to show the confirmation, then return the visitor there
  const testEmail = process.env.SES_TEST_EMAIL?.trim();
  const fromEmail = process.env.SES_FROM_EMAIL?.trim();

console.info('SES test check:', {
  configured: Boolean(testEmail),
  addressMatches: Boolean(testEmail && email.toLowerCase() === testEmail.toLowerCase())
});

if (fromEmail && testEmail &&
    email.toLowerCase() === testEmail.toLowerCase()) {
  try {
    await ses.send(new SendEmailCommand({
      Source: fromEmail,
      Destination: { ToAddresses: [testEmail] },
      Message: {
        Subject: { Data: 'We received your SR&C inquiry' },
        Body: {
          Text: {
            Data: 'Thank you for contacting Solomon Rise & Care Association. We received your inquiry. Our team will review it and follow up by email.'
          }
        }
      }
    }));
    console.info('SES accepted the acknowledgment.');
  } catch (error) {
    console.error('Inquiry saved, but SES could not send the acknowledgment:', error.name);
  }
}
  const staffEmail = process.env.SES_STAFF_EMAIL?.trim();

if (fromEmail && staffEmail) {
  try {
    await ses.send(new SendEmailCommand({
      Source: fromEmail,
      Destination: { ToAddresses: [staffEmail] },
      Message: {
        Subject: { Data: 'New SR&C inquiry to review' },
        Body: {
          Text: {
            Data: 'A new inquiry was received. Sign in to the SRCA staff dashboard to review it.'
          }
        }
      }
    }));
    console.info('SES accepted the staff notification.');
  } catch (error) {
    console.error('Inquiry saved, but SES could not notify staff:', error.name);
  }
}
  req.session.inquirySent = true;
  return res.redirect(303, '/contact#inquiry');
});

const adminStatuses = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];
const entryStatuses = ['pending', 'approved', 'rejected', 'all'];

// READ helper for the staff dashboard's field-entry queue. The main query joins each entry to its project and
// optional pillar/staff labels; follow-up queries collect consent presence and photo references in batches.
// Photo rows contain private S3 keys, so this helper exchanges those keys for short-lived signed preview URLs
// before returning them to the admin template. Each optional data source is isolated with a catch so missing
// consent/photo support can show a notice without discarding all otherwise-readable entry records.
async function loadDatabaseFieldEntries() {
  const rows = await db('field_entry as entry')
    .join('project as project', 'project.project_id', 'entry.project_id')
    .leftJoin('pillar as pillar', 'pillar.pillar_id', 'project.pillar_id')
    .leftJoin('staff_user as staff', 'staff.staff_id', 'entry.recorded_by')
    .select(
      'entry.entry_id', 'entry.client_entry_id', 'entry.project_id', 'entry.entry_type',
      'entry.recorded_by', 'entry.entry_date', 'entry.people_served', 'entry.employees', 'entry.hours',
      'entry.monthly_revenue', 'entry.note', 'entry.review_status', 'entry.photo_consent',
      'project.project_name', 'project.latitude', 'project.longitude',
      'pillar.pillar_name', 'staff.name as staff_name'
    )
    .orderBy('entry.entry_date', 'desc')
    .orderBy('entry.entry_id', 'desc');

  // Start with empty collections so the page can still render if the optional consent/photo tables are missing.
  // A Set makes checking whether an entry has at least one recorded consent row efficient during mapping.
  let consentEntryIds = new Set();
  let entryPhotos = new Map();
  if (rows.length) {
    try {
      const consents = await db('person_consent').distinct('entry_id').whereIn('entry_id', rows.map(row => row.entry_id));
      consentEntryIds = new Set(consents.map(row => String(row.entry_id)));
    } catch (error) {
      console.warn('Field-entry consent details are unavailable:', error.code || error.name);
    }
    try {
      const photos = await db('photo').whereIn('entry_id', rows.map(row => row.entry_id)).select('photo_id', 'entry_id', 's3_key');
      const withUrls = await Promise.all(photos.map(async photo => {
        try { return { ...photo, url: await fieldPhotos.signedReadUrl(photo.s3_key) }; }
        catch (error) { return { ...photo, url: null }; }
      }));
      for (const photo of withUrls) {
        const list = entryPhotos.get(String(photo.entry_id)) || [];
        list.push(photo);
        entryPhotos.set(String(photo.entry_id), list);
      }
    } catch (error) {
      console.warn('Field-entry photo records are unavailable:', error.code || error.name);
    }
  }

  // Convert every joined database row into the admin view model: format metrics into a summary, translate dates,
  // substitute safe display values, and attach consent/photo state. This transformation is read-only; review and
  // edit POST routes below are responsible for database changes.
  return rows.map(row => {
    const metrics = [];
    if (row.people_served !== null) metrics.push(`${row.people_served} people served`);
    if (row.employees !== null) metrics.push(`${row.employees} employees`);
    if (row.hours !== null) metrics.push(`${row.hours} hours`);
    if (row.monthly_revenue !== null) metrics.push(`SBD ${row.monthly_revenue} monthly revenue`);
    const date = row.entry_date instanceof Date ? row.entry_date.toISOString().slice(0, 10) : String(row.entry_date).slice(0, 10);
    return {
      id: `db-${row.entry_id}`, databaseEntry: true, databaseId: row.entry_id,
      clientEntryId: row.client_entry_id, projectId: row.project_id,
      project: row.project_name, pillar: row.pillar_name || 'Unassigned',
      type: row.entry_type, date, gps: row.latitude == null || row.longitude == null ? 'Not recorded' : `${row.latitude}, ${row.longitude}`,
      resultSummary: metrics.join(' · ') || 'No numeric result recorded',
      peopleServed: row.people_served, employees: row.employees, hours: row.hours,
      monthlyRevenue: row.monthly_revenue, note: row.note || '',
      photoConsent: Boolean(row.photo_consent), photos: entryPhotos.get(String(row.entry_id)) || [],
      metricLabel: 'Reported result', metricValue: metrics.length ? '' : '—',
      consent: consentEntryIds.has(String(row.entry_id)),
      submittedBy: row.staff_name || `Staff ${row.recorded_by}`, status: row.review_status
    };
  });
}

// Build the dashboard's post/redirect/get destination after a successful or failed admin form action. Using a
// 303 tells the browser to follow with GET, which prevents accidental resubmission on refresh. The helper keeps
// validated filter state, anchor/scroll location, and one-time notice in the URL; unrecognized query values are
// discarded so they cannot become unchecked template state.
function redirectAdmin(req, res, notice, anchor, options = {}) {
  const query = new URLSearchParams();
  query.set('notice', notice);
  const returnStatus = String(req.body?.returnStatus || '');
  const returnPillar = String(req.body?.returnPillar || '');
  const returnEntryStatus = String(req.body?.returnEntryStatus || 'pending');
  if (!options.clearInquiryStatus && adminStatuses.includes(returnStatus) && returnStatus) query.set('status', returnStatus);
  if (pillars.includes(returnPillar)) query.set('pillar', returnPillar);
  const nextEntryStatus = options.entryStatus || returnEntryStatus;
  if (entryStatuses.includes(nextEntryStatus) && nextEntryStatus !== 'pending') query.set('entryStatus', nextEntryStatus);
  if (options.draftId) query.set('draft', options.draftId);
  const scrollY = String(req.body?.returnScrollY || '');
  const hasScrollPosition = /^\d{1,7}$/.test(scrollY);
  if (hasScrollPosition) query.set('scrollY', scrollY);
  const fragment = hasScrollPosition ? '' : `#${encodeURIComponent(anchor)}`;
  res.redirect(303, `/admin?${query.toString()}${fragment}`);
}

// READ /admin: gather the field-entry queue, question inbox, project choices, donor/visitor inquiry CRM, summary
// metrics, and current filters, then render admin.ejs. Each source is fetched in its own try/catch so (for example)
// a missing question migration produces a section notice instead of blanking the field-entry and inquiry sections.
// The query string is validated against known workflow options before filtering, and the EJS template receives
// the pre-filtered lists plus original lists needed for counts and filter controls.
router.get('/admin', requireStaff, async (req, res) => {
  const selectedPillar = req.query.pillar || req.cookies.srca_last_pillar || '';
  const status = adminStatuses.includes(req.query.status) ? req.query.status : '';
  const entryStatus = entryStatuses.includes(req.query.entryStatus) ? req.query.entryStatus : 'pending';
  let allEntries = entries.map(entry => ({ ...entry, databaseEntry: false, resultSummary: `${entry.metricValue} ${entry.metricLabel}` }));
  let fieldProjects = [];
  let entryDataSource = 'sample';
  let entryDataNotice = '';
  let staffQuestions = [];
  let questionDataNotice = '';
  let allInquiries = [];
  let inquiryDataNotice = '';
  try {
    const [databaseEntries, databaseProjects] = await Promise.all([
      loadDatabaseFieldEntries(),
      db('project as project').leftJoin('pillar as pillar', 'pillar.pillar_id', 'project.pillar_id')
        .select('project.project_id', 'project.project_name', 'pillar.pillar_name').orderBy('project.project_name')
    ]);
    allEntries = databaseEntries;
    fieldProjects = databaseProjects;
    entryDataSource = 'database';
  } catch (error) {
    console.error('Could not load field entries for the staff dashboard:', error.code || error.name);
    entryDataNotice = 'The field-entry database could not be reached, so sample entries are shown.';
  }
  try {
    staffQuestions = await db('staff_question as question')
      .join('staff_user as staff', 'staff.staff_id', 'question.staff_id')
      .select('question.client_question_id', 'question.question_text', 'question.submitted_at',
        'question.answer_text', 'question.answered_by', 'question.answered_at', 'staff.name as staff_name')
      .orderByRaw('question.answered_at IS NULL DESC')
      .orderBy('question.submitted_at', 'desc');
  } catch (error) {
    console.error('Could not load staff questions for the dashboard:', error.code || error.name);
    questionDataNotice = 'The shared question inbox is unavailable. Apply db/migrations/001_create_staff_question.sql to enable it.';
  }
  try {
    allInquiries = await loadDatabaseInquiries();
  } catch (error) {
    console.error('Could not load website inquiries for the staff dashboard:', error.code || error.name);
    inquiryDataNotice = 'The donor inquiry inbox is unavailable. Apply db/migrations/002_persist_website_inquiries.sql and confirm database permissions.';
  }
  const visibleInquiries = allInquiries.filter(i => (!status || i.status === status) && (!selectedPillar || i.pillars.includes(selectedPillar)));
  const visibleEntries = entryStatus === 'all' ? allEntries : allEntries.filter(entry => entry.status === entryStatus);
  res.render('admin', {
    title: 'Staff Dashboard', data: metrics(allEntries, allInquiries), entries: visibleEntries, allEntries,
    fieldProjects, entryDataSource, entryDataNotice,
    staffQuestions, questionDataNotice,
    inquiries: visibleInquiries, allInquiries, inquiryDataNotice,
    statuses: adminStatuses, pillars: [...pillars, 'Unassigned'], entryStatuses,
    status, selectedPillar, entryStatus, businessDaysBetween, draftFor: req.query.draft || null,
    notice: req.query.notice || null, emailReplyConfigured: Boolean(process.env.SES_FROM_EMAIL)
  });
});

// UPDATE /admin/questions/:id/answer saves a staff reply to one Field app question. Validation requires a UUID
// and a trimmed 1–1,000-character answer. The WHERE answer_text IS NULL condition means an existing answer is
// not silently overwritten by a repeated submission. The Field app reads this saved text on its next sync.
router.post('/admin/questions/:id/answer', requireEditor, async (req, res) => {
  const id = String(req.params.id || '');
  const answer = typeof req.body.answer === 'string' ? req.body.answer.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || answer.length < 1 || answer.length > 1000) {
    return redirectAdmin(req, res, 'Add an answer of 1–1000 characters.', 'questions-title');
  }
  try {
    const updated = await db('staff_question')
      .where({ client_question_id: id })
      .whereNull('answer_text')
      .update({ answer_text: answer, answered_by: req.session.user.name, answered_at: db.fn.now() });
    return redirectAdmin(req, res, updated ? 'Answer saved. It will appear in the field app when it syncs.' : 'This question was not found or already has an answer.', 'questions-title');
  } catch (error) {
    console.error('Could not answer staff question:', error.code || error.name);
    return redirectAdmin(req, res, 'The answer could not be saved. Please try again.', 'questions-title');
  }
});

// UPDATE /admin/entries/:id/:action handles approval or rejection. The `edit` case is deliberately passed to the
// more specific route below; this handler should not process its body as a review decision. Database and sample
// entries follow separate branches because only database records are durable. Stories require recorded consent
// before approval, and the status change is saved in PostgreSQL for database-backed entries.
router.post('/admin/entries/:id/:action', requireEditor, async (req, res, next) => {
  // This general route is registered first, so let the more specific edit route below handle it.
  if (req.params.action === 'edit') return next();
  if (!['approve', 'reject'].includes(req.params.action)) return res.status(404).send('Action not found');
  if (req.params.id.startsWith('db-')) {
    const databaseId = Number(req.params.id.slice(3));
    if (!Number.isInteger(databaseId) || databaseId < 1) return res.status(400).send('Invalid field entry ID');
    const entry = await db('field_entry').where({ entry_id: databaseId }).first();
    if (!entry) return res.status(404).send('Field entry not found');
    if (req.params.action === 'approve' && entry.entry_type === 'story') {
      const consent = await db('person_consent').where({ entry_id: databaseId }).first().catch(() => null);
      if (!consent) return redirectAdmin(req, res, 'This story has no recorded consent. Add consent details before approving it.', `entry-${req.params.id}`, { entryStatus: 'pending' });
    }
    const nextStatus = req.params.action === 'approve' ? 'approved' : 'rejected';
    await db('field_entry').where({ entry_id: databaseId }).update({ review_status: nextStatus });
    return redirectAdmin(req, res, `Entry ${nextStatus}. The pending review list is still open.`, 'entries-title', { entryStatus: 'pending' });
  }
  const entry = entries.find(item => item.id === req.params.id);
  if (!entry) return res.status(404).send('Field entry not found');
  if (req.params.action === 'approve' && !entry.consent) {
    return redirectAdmin(req, res, 'Consent is not verified. Review the consent details before approving this entry.', `entry-${entry.id}`, { entryStatus: 'pending' });
  }
  entry.status = req.params.action === 'approve' ? 'approved' : 'rejected';
  return redirectAdmin(req, res, `Entry ${entry.status}. The pending review list is still open.`, 'entries-title', { entryStatus: 'pending' });
});
// UPDATE /admin/entries/:id/edit persists editable details for a field entry. The database branch validates IDs,
// category, date, note length, and nonnegative numeric metrics before updating the row. Any edit to a previously
// approved/rejected database record returns it to pending review, so changed impact numbers are checked again.
// The separate sample-data branch maintains only in-memory fallback records and applies its own corresponding
// validation; those sample changes are not durable and disappear when Node restarts.
router.post('/admin/entries/:id/edit', requireEditor, async (req, res) => {
  if (req.params.id.startsWith('db-')) {
    const databaseId = Number(req.params.id.slice(3));
    const projectId = Number(req.body.projectId);
    const type = String(req.body.type || '').trim();
    const date = String(req.body.date || '').trim();
    const note = String(req.body.note || '').trim();
    const metricFields = ['peopleServed', 'employees', 'hours', 'monthlyRevenue'];
    const numericValues = Object.fromEntries(metricFields.map(field => {
      const value = String(req.body[field] ?? '').trim();
      return [field, value === '' ? null : Number(value)];
    }));
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
    if (!Number.isInteger(databaseId) || databaseId < 1 || !Number.isInteger(projectId) || projectId < 1 ||
        !['visit', 'people served', 'business metrics', 'story'].includes(type) || !validDate || note.length > 1000 ||
        Object.values(numericValues).some(value => value !== null && (!Number.isFinite(value) || value < 0))) {
      return redirectAdmin(req, res, 'Check the entry fields; no changes were saved.', `entry-${req.params.id}`);
    }
    const [entry, project] = await Promise.all([
      db('field_entry').where({ entry_id: databaseId }).first(),
      db('project').where({ project_id: projectId }).first()
    ]);
    if (!entry || !project) return res.status(404).send('Field entry or project not found');
    await db('field_entry').where({ entry_id: databaseId }).update({
      project_id: projectId, entry_type: type, entry_date: date,
      people_served: numericValues.peopleServed, employees: numericValues.employees,
      hours: numericValues.hours, monthly_revenue: numericValues.monthlyRevenue,
      note: note || null, review_status: 'pending'
    });
    const notice = entry.review_status === 'pending'
      ? 'Field entry changes saved.'
      : 'Changes saved. The reviewed entry returned to the pending queue.';
    return redirectAdmin(req, res, notice, `entry-${req.params.id}`, { entryStatus: 'pending' });
  }
  const entry = entries.find(item => item.id === req.params.id);
  if (!entry) return res.status(404).send('Field entry not found');
  const project = String(req.body.project || '').trim();
  const pillar = String(req.body.pillar || '').trim();
  const type = String(req.body.type || '').trim();
  const date = String(req.body.date || '').trim();
  const gps = String(req.body.gps || '').trim();
  const metricLabel = String(req.body.metricLabel || '').trim();
  const metricValue = Number(req.body.metricValue);
  const submittedBy = String(req.body.submittedBy || '').trim();
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
  if (!project || project.length > 160 || !pillars.includes(pillar) || !type || type.length > 80 ||
      !validDate || gps.length > 100 || !metricLabel || metricLabel.length > 80 ||
      !Number.isFinite(metricValue) || metricValue < 0 || !submittedBy || submittedBy.length > 100) {
    return redirectAdmin(req, res, 'Check the entry fields; no changes were saved.', `entry-${entry.id}`);
  }
  const wasReviewed = entry.status !== 'pending';
  Object.assign(entry, { project, pillar, type, date, gps, metricLabel, metricValue, submittedBy });
  if (wasReviewed) entry.status = 'pending';
  const notice = wasReviewed
    ? 'Changes saved. The entry returned to review because an approved or rejected entry was edited.'
    : 'Field entry updated.';
  return redirectAdmin(req, res, notice, `entry-${entry.id}`, { entryStatus: wasReviewed ? 'pending' : undefined });
});
// UPDATE /admin/inquiries/:id/status changes the donor/visitor inquiry's CRM workflow state. It accepts only
// one of the configured status labels and only IDs with the database view-model prefix. This route changes the
// inquiry row's status field; it does not send an email or alter the separate staff question inbox.
router.post('/admin/inquiries/:id/status', requireEditor, async (req, res) => {
  const inquiryId = parseDatabaseInquiryId(req.params.id);
  if (!inquiryId) return res.status(404).send('Inquiry not found');
  const status = String(req.body.status || '');
  if (!adminStatuses.includes(status)) return res.status(400).send('Invalid status');
  try {
    const updated = await db('inquiry').where({ inquiry_id: inquiryId }).update({ status });
    if (!updated) return res.status(404).send('Inquiry not found');
    return redirectAdmin(req, res, 'Inquiry status updated.', `inquiry-${req.params.id}`, { clearInquiryStatus: true });
  } catch (error) {
    console.error('Could not update inquiry status:', error.code || error.name);
    return redirectAdmin(req, res, 'The inquiry status could not be saved.', `inquiry-${req.params.id}`);
  }
});
// UPDATE /admin/inquiries/:id/draft-reply creates and saves suggested wording in reply_draft. The generated text
// is only a draft: this route does not contact the visitor and does not call SES. An admin/editor should review
// or edit the wording before the distinct send-reply route is used.
router.post('/admin/inquiries/:id/draft-reply', requireEditor, async (req, res) => {
  const inquiryId = parseDatabaseInquiryId(req.params.id);
  if (!inquiryId) return res.status(404).send('Inquiry not found');
  let inquiry;
  try { inquiry = (await loadDatabaseInquiries(inquiryId))[0]; }
  catch (error) {
    console.error('Could not load inquiry for a reply draft:', error.code || error.name);
    return redirectAdmin(req, res, 'The inquiry could not be loaded.', 'crm-title');
  }
  if (!inquiry) return res.status(404).send('Inquiry not found');
  const draft = `Hello ${inquiry.name},\n\nThank you for contacting Solomon Rise & Care Association about ${inquiry.pillar}. We appreciate your interest and would be glad to continue the conversation. A member of our team will follow up with more details.\n\nKind regards,\nSR&C`;
  try { await db('inquiry').where({ inquiry_id: inquiryId }).update({ reply_draft: draft }); }
  catch (error) {
    console.error('Could not save inquiry reply draft:', error.code || error.name);
    return redirectAdmin(req, res, 'The draft could not be saved.', `inquiry-${req.params.id}`);
  }
  return redirectAdmin(req, res, 'Draft ready. Review it before sending.', `inquiry-${inquiry.id}`, { draftId: inquiry.id });
});
// SEND + UPDATE /admin/inquiries/:id/send-reply sends the staff-reviewed text through AWS SES, then records the
// outgoing message and response timestamps in PostgreSQL. Since SES and PostgreSQL cannot share a transaction,
// the email call is handled first and the history write second; if the first succeeds but the second fails, the
// dashboard explicitly warns staff that email may have gone out without a saved history row. SES acceptance is
// not proof of final delivery, so the success notice carefully says “submitted to SES.”
router.post('/admin/inquiries/:id/send-reply', requireEditor, async (req, res) => {
  const inquiryId = parseDatabaseInquiryId(req.params.id);
  if (!inquiryId) return res.status(404).send('Inquiry not found');
  let inquiry;
  try { inquiry = (await loadDatabaseInquiries(inquiryId))[0]; }
  catch (error) {
    console.error('Could not load inquiry for reply:', error.code || error.name);
    return redirectAdmin(req, res, 'The inquiry could not be loaded.', 'crm-title');
  }
  const reply = String(req.body.reply || '').trim();
  if (!inquiry || !reply) return res.status(400).send('A reply is required');
  const fromEmail = process.env.SES_FROM_EMAIL?.trim();
  if (!fromEmail) {
    return redirectAdmin(req, res, 'Email is not configured, so nothing was sent. Your draft is still here.', `inquiry-${inquiry.id}`, { draftId: inquiry.id });
  }
  try {
    await ses.send(new SendEmailCommand({
      Source: fromEmail,
      Destination: { ToAddresses: [inquiry.email] },
      ReplyToAddresses: [process.env.SES_STAFF_EMAIL?.trim() || fromEmail],
      Message: {
        Subject: { Data: `Re: ${inquiry.subject}`.slice(0, 250) },
        Body: { Text: { Data: reply } }
      }
    }));
  } catch (error) {
    console.error('SES could not send the inquiry reply:', error.name);
    return redirectAdmin(req, res, 'The email could not be sent. Your draft is still here; check the SES setup and try again.', `inquiry-${inquiry.id}`, { draftId: inquiry.id });
  }
  const sentAt = new Date();
  const replyRecord = { direction: 'outgoing', body: reply, sentAt: sentAt.toISOString(), sentBy: req.session.user.name, to: inquiry.email };
  try {
    const persisted = await db('inquiry').where({ inquiry_id: inquiryId }).update({
      replies: db.raw("COALESCE(replies, '[]'::jsonb) || ?::jsonb", [JSON.stringify([replyRecord])]),
      first_response_at: db.raw('COALESCE(first_response_at, ?)', [sentAt]),
      last_response_at: sentAt,
      status: 'Contacted',
      reply_draft: null
    });
    if (!persisted) throw new Error('Inquiry disappeared after the email was sent.');
  } catch (error) {
    console.error('Email was sent, but inquiry reply history could not be saved:', error.code || error.name);
    return redirectAdmin(req, res, 'The email was sent, but its history could not be saved. Refresh before taking further action.', `inquiry-${inquiry.id}`);
  }
  return redirectAdmin(req, res, `Email submitted to SES for ${inquiry.email}. This confirms submission, not final delivery.`, `inquiry-${inquiry.id}`, { clearInquiryStatus: true });
});
// READ /admin/inquiries.csv exports a point-in-time snapshot of inquiry records for an administrator. The route
// first enforces staff sign-in, then separately requires the admin role. CSV cell quoting doubles embedded quote
// characters, and the q() helper prefixes cells that spreadsheet programs might interpret as formulas. The
// output remains a downloadable CSV and does not update or delete any inquiry rows.
router.get('/admin/inquiries.csv', requireStaff, async (req, res) => {
  if (req.session.user.role !== 'admin') return res.status(403).send('Admin role required');
  let inquiries;
  try { inquiries = await loadDatabaseInquiries(); }
  catch (error) {
    console.error('Could not export website inquiries:', error.code || error.name);
    return res.status(503).send('The inquiry database is unavailable.');
  }
  const q = value => {
    const text = String(value ?? '');
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const rows = [
    ['ID', 'Name', 'Email', 'Subject', 'Pillars', 'Status', 'Created', 'Message',
      'Phone', 'Organization and role', 'Country', 'State', 'Support', 'Giving range',
      'University and program', 'Newsletter opt-in', 'Contact consent', 'Source page',
      'Gift range', 'Gift frequency', 'Donation focus', 'Preferred payment method', 'Contact consent at'],
    ...inquiries.map(i => [i.id, i.name, i.email, i.subject, i.pillar, i.status, i.createdAt, i.message,
      i.phone, i.organizationAndRole, i.country, i.state, i.support?.join(', '), i.givingRange,
      i.universityAndProgram, i.newsletterOptIn, i.contactConsent, i.sourcePage,
      i.donationDetails?.range, i.donationDetails?.frequency, i.donationDetails?.focus,
      i.donationDetails?.method, i.contactConsentAt])
  ];
  res.type('text/csv').attachment('srca-inquiries.csv').send(rows.map(row => row.map(q).join(',')).join('\r\n'));
});

// READ /our-work assembles the public impact page. It optionally remembers a valid pillar filter, requests a small
// current-weather summary with a short timeout, and calculates impact counts from approved sample records. Weather
// is ancillary context: any timeout or remote API failure uses the fallback message and does not stop the page.
// The current metrics helper can receive database entries elsewhere, but this page currently calls its default
// sample-data source; changes to data sourcing should be reviewed separately from the view rendering.
router.get('/our-work', async (req, res) => {
  const selectedPillar = req.query.pillar || '';
  if (pillars.includes(selectedPillar)) res.cookie('srca_last_pillar', selectedPillar, { sameSite: 'lax', maxAge: 30 * 24 * 60 * 60 * 1000 });
  // Fetch one compact current-conditions response server-side. A short timeout and fallback keep
  // the page useful offline and avoid a client-side request or API key on low-bandwidth devices.
  let weather = { available: false, summary: 'Weather conditions are temporarily unavailable.' };
  try {
    const response = await fetch('https://api.open-meteo.com/v1/forecast?latitude=-9.4456&longitude=159.9729&current=temperature_2m,precipitation&timezone=Pacific%2FGuadalcanal', { signal: AbortSignal.timeout(2500) });
    if (response.ok) {
      const current = (await response.json()).current;
      weather = { available: true, summary: `Honiara area: ${current.temperature_2m}°C; precipitation ${current.precipitation} mm.` };
    }
  } catch (_) { /* Graceful fallback: weather is useful context, never a dependency for impact data. */ }
  const data = metrics();
  const approvedPeople = data.peopleServed;
  const approvedLearners = data.approvedEntries.filter(e => e.pillar === 'Education').reduce((s, e) => s + e.metricValue, 0);
  const approvedHouseholds = data.approvedEntries.filter(e => e.pillar === 'Basic Human Needs').reduce((s, e) => s + e.metricValue, 0);
  const approvedBusiness = data.approvedEntries.filter(e => e.pillar === 'Job Creation').reduce((s, e) => s + e.metricValue, 0);
  res.render('our-work', { title: 'Our Work', numbers: { approvedPeople, learners: approvedLearners, households: approvedHouseholds, businesses: approvedBusiness }, asOf: new Date().toLocaleDateString('en-SB', { year: 'numeric', month: 'long', day: 'numeric' }), weather, pillars });
});

module.exports = router;
