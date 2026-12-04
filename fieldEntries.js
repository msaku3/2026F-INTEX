// This router receives field-entry submissions from the offline-first Field PWA. The browser creates a stable
// UUID before saving locally, so the same identifier is included when it retries after losing a network response.
// The endpoint uses that ID to distinguish CREATE from UPDATE and to prevent one offline retry from creating
// duplicate database rows. A new entry is always inserted with review_status='pending'; only an admin/editor's
// review action can approve or reject it and make it contribute to approved public impact totals.
// A 201 response means a new row was created, 200 means a pending row was updated or a duplicate retry was
// recognized, 409 means the office already reviewed that ID and the server version must not be overwritten,
// 400 means the request data needs correction, and 503 means photo storage is unavailable. Error responses
// allow the phone to keep its local copy rather than assuming that data reached the website.

const express = require('express');
const multer = require('multer');
const db = require('./db');
const fieldPhotos = require('./fieldPhotos');

const router = express.Router();

// Multer is the multipart/form-data parser used when the phone sends JSON and optional images together. Its
// memory storage keeps each uploaded buffer available to this handler without writing temporary files onto an
// Elastic Beanstalk instance, whose local disk may be replaced during deployment. The byte and file-count caps
// bound memory use. The durable image copy is written by fieldPhotos.js to S3, not kept in this temporary buffer.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 6 }
});

// These are the only entry categories accepted from the PWA. Keep the values exactly aligned with both the
// PostgreSQL CHECK constraint and the controls in public/field/index.html; disagreement at any one layer makes
// a legitimate submission fail validation or the database insert.
const ENTRY_TYPES = ['visit', 'people served', 'business metrics', 'story'];

// Pilot limitation: the current Field PWA's demo login is not a server-authenticated staff identity, so this
// endpoint cannot securely derive the submitting staff member from a trusted session. The environment setting
// lets deployment select one existing staff row for pilot testing; the fallback 3 must exist in staff_user.
// Production staff attribution requires a real authenticated identity and should not trust an ID sent by a client.
const FIELD_STAFF_ID = Number(process.env.FIELD_STAFF_ID || 3);

// HTML inputs commonly arrive as strings. Convert an empty optional input into SQL NULL, which represents
// “no measurement provided,” and convert non-empty text to a JavaScript number so PostgreSQL receives a numeric
// value. The caller validates the result next, because Number('abc') becomes NaN rather than throwing an error.
function toNumber(value) {
  // Empty form fields should become SQL NULL; non-empty values become numeric types for PostgreSQL columns.
  if (value === '' || value === null || value === undefined) return null;
  return Number(value);
}

// POST /api/field-entries accepts one saved Field PWA record. The first multipart part named `entry` contains
// JSON; optional repeated `photos` parts contain image bytes. Multer parses those parts before this callback.
// The handler then validates the complete payload, looks for an existing client UUID, and either inserts a
// new pending row or updates a still-pending row. Keeping these stages together makes the retry/review behavior
// visible, while fieldPhotos.js handles the separate S3 and photo-table operations.
router.post(
  '/api/field-entries',
  upload.fields([{ name: 'entry', maxCount: 1 }, { name: 'photos', maxCount: 5 }]),
  async (req, res) => {
    // The app sends FormData so it can attach images without base64-encoding them inside JSON. Depending on
    // browser behavior, the JSON entry part can be parsed as a file buffer or as a text body field, so support
    // both representations. The try/catch converts missing or malformed JSON into a client error instead of
    // letting JSON.parse throw through Express and become an opaque server error.
    let entry;
    try {
      const raw = req.files && req.files.entry
        ? req.files.entry[0].buffer.toString('utf8')
        : req.body.entry;
      entry = JSON.parse(raw);
    } catch (err) {
      return res.status(400).json({ error: 'Entry data is missing or not valid JSON.' });
    }
    const photos = req.files?.photos || [];
    // Validate file MIME types before S3 upload. This checks the browser-supplied content type; deployments
    // handling untrusted public uploads should also inspect file signatures/magic bytes before accepting files.
    if (!fieldPhotos.validatePhotoFiles(photos)) {
      return res.status(400).json({ error: 'Photos must be JPEG, PNG, WebP, HEIC, or HEIF images.' });
    }
    if (photos.length && entry.photoConsent !== true) {
      return res.status(400).json({ error: 'Confirm photo consent before sending photos.' });
    }

    // Step 2 creates the database-shaped object from the phone's camelCase field names. The UUID validator
    // below is intentionally applied to the client-generated ID because it is the idempotency key for retries.
    // This mapping also centralizes the pilot staff ID and truncates free-text notes before persistence.
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const row = {
      client_entry_id: entry.id,
      project_id: Number(entry.project),
      recorded_by: FIELD_STAFF_ID,
      entry_type: entry.type,
      entry_date: entry.visitDate,
      people_served: toNumber(entry.peopleServed),
      employees: toNumber(entry.employees),
      hours: toNumber(entry.hours),
      monthly_revenue: toNumber(entry.revenue),
      note: (entry.note || '').slice(0, 1000) || null,
      photo_consent: entry.photoConsent === true
    };

    // Validate the request before the first database write. Early returns send a clear 400 response and avoid
    // creating a row that is missing required information. This checks shape and simple ranges; foreign keys,
    // table constraints, and uniqueness are still enforced by PostgreSQL during the actual write.
    const numbers = [row.people_served, row.employees, row.hours, row.monthly_revenue];
    if (!isUuid.test(row.client_entry_id || '')) {
      return res.status(400).json({ error: 'Entry ID must be a UUID.' });
    }
    if (!Number.isInteger(row.project_id)) {
      return res.status(400).json({ error: 'Choose a project.' });
    }
    if (!ENTRY_TYPES.includes(row.entry_type)) {
      return res.status(400).json({ error: 'Unknown entry type.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.entry_date || '')) {
      return res.status(400).json({ error: 'Date must look like 2026-12-02.' });
    }
    if (numbers.some(n => n !== null && (Number.isNaN(n) || n < 0))) {
      return res.status(400).json({ error: 'Numbers must be 0 or more.' });
    }
    if (photos.length && !fieldPhotos.isConfigured()) {
      return res.status(503).json({ error: 'Photo storage is not ready. Your update is still queued on this phone.' });
    }

    try {
      // READ before CREATE/UPDATE. The stable UUID lets the server tell a first submission from a repeated
      // request after a timeout. This check makes retries safe in the ordinary case; the unique database
      // constraint is still required because two identical requests could reach this code at the same time.
      const existing = await db('field_entry')
        .where({ client_entry_id: row.client_entry_id })
        .first();

      if (!existing) {
        // CREATE the parent field_entry with pending review status. We need its generated entry_id before
        // inserting photo rows, because photo.entry_id is a foreign key to field_entry.entry_id.
        const [saved] = await db('field_entry')
          .insert({ ...row, review_status: 'pending' })
          .returning('entry_id');
        // Store image objects and matching photo-table references after the field row exists. The photo helper
        // writes durable bytes to S3 and records S3 keys in PostgreSQL; if it fails, this request is caught below.
        await fieldPhotos.storeEntryPhotos(saved.entry_id, row.client_entry_id, photos, db);
        return res.status(201).json({ status: 'received', entryId: saved.entry_id });
      }

      if (existing.review_status === 'pending') {
        // UPDATE only a row still waiting for office review. Reusing the same primary key means the admin sees
        // one current version of the pending submission rather than duplicate cards for every phone retry.
        await db('field_entry')
          .where({ entry_id: existing.entry_id })
          .update(row);
        await fieldPhotos.storeEntryPhotos(existing.entry_id, row.client_entry_id, photos, db);
        return res.status(200).json({ status: 'updated', entryId: existing.entry_id });
      }

      // A reviewed row is immutable to this offline endpoint. Return the server record with 409 so the client
      // can recognize a conflict and preserve its local copy rather than erasing the office's decision.
      return res.status(409).json(existing);
    } catch (err) {
      // PostgreSQL code 23505 is a uniqueness violation. It can happen when two retries pass the earlier READ
      // check simultaneously; the unique constraint chooses one winner, and the losing request is treated as a
      // successful duplicate rather than a data-loss error.
      if (err.code === '23505') {
        return res.status(200).json({ status: 'duplicate ignored' });
      }
      // PostgreSQL code 23503 is a foreign-key violation. In this request the likely cause is a project ID that
      // no longer exists; return a correctable client error while keeping the entry queued on the phone.
      if (err.code === '23503') {
        return res.status(400).json({ error: 'That project does not exist.' });
      }
      console.log('Error saving field entry:', err);
      return res.status(500).json({ error: 'Could not save the entry.' });
    }
  }
);

module.exports = router;
