//fieldEntries.js - saves entries from the field app (public/field/) to the database
//The phone saves entries offline and sends them here once it has signal
//Each entry has an ID made on the phone (client_entry_id), so if it gets sent twice we don't save it twice
//
//What we send back to the phone:
//201 or 200 = saved, the phone shows "Sent for review"
//409 = the office already approved or rejected it, so we don't change it.
//      The phone shows "Needs review" and keeps both versions
//400 = something is wrong with the data, the phone keeps it in the queue
//
//Everything gets saved as pending. Staff have to approve it in the admin site first

const express = require('express');
const multer = require('multer');
const db = require('./db');
const fieldPhotos = require('./fieldPhotos');

const router = express.Router();

// Multer keeps incoming image bytes in RAM only for the duration of this request; never depend on instance disk storage.
//Keep photos in memory, not on the server's disk (Beanstalk wipes the disk every deploy)
//The limits stop anyone from sending huge files
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 6 }
});

//Has to match the CHECK constraint on field_entry.entry_type
// Keep this allowlist synchronized with the database CHECK constraint and the field app's update-type controls.
const ENTRY_TYPES = ['visit', 'people served', 'business metrics', 'story'];

//For now every entry gets saved under staff_id 3 (Joseph Taro in the sample data)
//The field app login isn't connected to the database yet, so we can't tell who sent it
//Change this once field staff log in through the website
const FIELD_STAFF_ID = Number(process.env.FIELD_STAFF_ID || 3);

//Turns blanks into null, otherwise makes it a number
function toNumber(value) {
  // Empty form fields should become SQL NULL; non-empty values become numeric types for PostgreSQL columns.
  if (value === '' || value === null || value === undefined) return null;
  return Number(value);
}

//ROUTE: POST /api/field-entries (the phone sends saved entries here)
// Receives one offline-first field update. Multer reads uploaded images into
// memory so the app server never depends on temporary disk files.
router.post(
  '/api/field-entries',
  upload.fields([{ name: 'entry', maxCount: 1 }, { name: 'photos', maxCount: 5 }]),
  async (req, res) => {
    // The request is multipart because it may contain both JSON entry data and image files.
    //Step 1: read the entry (the app sends it as a file part called "entry")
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
    if (!fieldPhotos.validatePhotoFiles(photos)) {
      return res.status(400).json({ error: 'Photos must be JPEG, PNG, WebP, HEIC, or HEIF images.' });
    }
    if (photos.length && entry.photoConsent !== true) {
      return res.status(400).json({ error: 'Confirm photo consent before sending photos.' });
    }

    //Step 2: check the data before saving anything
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

    // Run all validation before the first INSERT/UPDATE so invalid phone data cannot create a partial entry.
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
      // READ before CREATE/UPDATE: the client UUID tells us whether this is a new phone submission or an offline retry.
      //Step 3: see if we already have this entry
      const existing = await db('field_entry')
        .where({ client_entry_id: row.client_entry_id })
        .first();

      if (!existing) {
        // CREATE the field_entry first so photo rows can reference its generated database primary key.
        //New entry, save it as pending
        const [saved] = await db('field_entry')
          .insert({ ...row, review_status: 'pending' })
          .returning('entry_id');
        // The entry must exist first because photo rows reference its database ID.
        await fieldPhotos.storeEntryPhotos(saved.entry_id, row.client_entry_id, photos, db);
        return res.status(201).json({ status: 'received', entryId: saved.entry_id });
      }

      if (existing.review_status === 'pending') {
        // UPDATE only entries still awaiting review; a phone edit must never silently change an admin's final decision.
        //Still pending, so the edit from the phone just updates it
        await db('field_entry')
          .where({ entry_id: existing.entry_id })
          .update(row);
        await fieldPhotos.storeEntryPhotos(existing.entry_id, row.client_entry_id, photos, db);
        return res.status(200).json({ status: 'updated', entryId: existing.entry_id });
      }

      // Once staff have reviewed an entry, a phone retry must not overwrite that decision.
      return res.status(409).json(existing);
    } catch (err) {
      //Two copies came in at the same time. The first one saved, so this is fine
      if (err.code === '23505') {
        return res.status(200).json({ status: 'duplicate ignored' });
      }
      //That project_id doesn't exist
      if (err.code === '23503') {
        return res.status(400).json({ error: 'That project does not exist.' });
      }
      console.log('Error saving field entry:', err);
      return res.status(500).json({ error: 'Could not save the entry.' });
    }
  }
);

module.exports = router;
