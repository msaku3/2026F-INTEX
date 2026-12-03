// fieldEntries.js - the sync endpoint for the SR&C Field app (public/field/).
//
// The phone saves entries offline, then POSTs each one here when it has
// signal. Each entry carries a UUID made on the phone (client_entry_id),
// so a retry never creates a duplicate.
//
// Responses the field app understands:
//   201 / 200 -> saved; the phone marks the entry "Sent for review"
//   409       -> the office already reviewed this entry, so the phone's
//                edit is NOT applied; the phone marks it "Needs review"
//                and keeps both versions (nothing is lost silently)
//   400       -> bad data; the phone keeps it queued
//
// Every entry lands as review_status = 'pending'. Nothing reaches the
// public site until staff approve it in the admin site.

const express = require('express');
const multer = require('multer');
const db = require('./db');
const fieldPhotos = require('./fieldPhotos');

const router = express.Router();

// Keep uploads in memory (Beanstalk servers are replaced on each deploy,
// so files must not be saved to their disk). Limits protect the server.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 6 }
});

// Must match the CHECK constraint on field_entry.entry_type
const ENTRY_TYPES = ['visit', 'people served', 'business metrics', 'story'];

// Pilot shortcut: the field app's demo sign-in isn't tied to a database
// user yet, so entries are credited to this staff account
// (staff_id 3 = Joseph Taro in the sample data). Replace with the real
// logged-in user once field staff sign in through the website.
const FIELD_STAFF_ID = Number(process.env.FIELD_STAFF_ID || 3);

// Turns '' / null into null, otherwise a number (NaN if it isn't one)
function toNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  return Number(value);
}

router.post(
  '/api/field-entries',
  upload.fields([{ name: 'entry', maxCount: 1 }, { name: 'photos', maxCount: 5 }]),
  async (req, res) => {
    // 1. Read the entry JSON (the app sends it as a file part named "entry")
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

    // 2. Validate before touching the database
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
      // 3. Have we seen this phone entry before?
      const existing = await db('field_entry')
        .where({ client_entry_id: row.client_entry_id })
        .first();

      if (!existing) {
        // New entry -> insert it as pending review
        const [saved] = await db('field_entry')
          .insert({ ...row, review_status: 'pending' })
          .returning('entry_id');
        await fieldPhotos.storeEntryPhotos(saved.entry_id, row.client_entry_id, photos, db);
        return res.status(201).json({ status: 'received', entryId: saved.entry_id });
      }

      if (existing.review_status === 'pending') {
        // Staff edited it on the phone before the office reviewed it -> update
        await db('field_entry')
          .where({ entry_id: existing.entry_id })
          .update(row);
        await fieldPhotos.storeEntryPhotos(existing.entry_id, row.client_entry_id, photos, db);
        return res.status(200).json({ status: 'updated', entryId: existing.entry_id });
      }

      // Already approved or rejected -> don't overwrite; send back the office copy
      return res.status(409).json(existing);
    } catch (err) {
      // Two copies arrived at the same moment: the first one won, which is fine
      if (err.code === '23505') {
        return res.status(200).json({ status: 'duplicate ignored' });
      }
      // project_id doesn't exist
      if (err.code === '23503') {
        return res.status(400).json({ error: 'That project does not exist.' });
      }
      console.error('Field entry sync failed:', err);
      return res.status(500).json({ error: 'Could not save the entry.' });
    }
  }
);

module.exports = router;
