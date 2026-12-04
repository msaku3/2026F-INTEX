// This router provides the server side of the Field app's question-and-answer workflow. The app can create a
// question without a network and stores it on the device; after reconnecting it sends the same UUID here and
// later fetches this route's list to discover an admin's answer. The database is authoritative once synced,
// while the browser keeps its local copy so temporary network failures do not erase a staff member's question.
const express = require('express');
const db = require('./db');

const router = express.Router();
// Pilot-only attribution: the current app does not send a trusted authenticated staff session to this API.
// Configure this ID to an existing staff_user row until real server-backed staff authentication is connected.
const FIELD_STAFF_ID = Number(process.env.FIELD_STAFF_ID || 3);
// The app makes UUIDs before storing questions locally. Requiring that format creates a stable, unique key for
// idempotent offline retries and prevents arbitrary malformed IDs from reaching the database.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ADAPT a PostgreSQL row into the Field app's portable JSON shape. Database names use snake_case while the
// browser model uses camelCase, so this mapper keeps that translation in one place for both GET and POST.
// Date objects are converted to epoch milliseconds because the PWA sorts and formats timestamps locally.
function mapQuestion(row) {
  return {
    id: row.client_question_id,
    staffId: row.staff_name || `Staff ${row.staff_id}`,
    text: row.question_text,
    createdAt: row.submitted_at instanceof Date ? row.submitted_at.getTime() : new Date(row.submitted_at).getTime(),
    answer: row.answer_text || '',
    answeredBy: row.answered_by || '',
    answeredAt: row.answered_at ? new Date(row.answered_at).getTime() : null
  };
}

// READ endpoint: return the configured pilot staff member's questions together with replies entered by admins.
// The join retrieves the staff display name; ordering newest-first matches the app's inbox presentation. In a
// multi-staff production deployment this filter must be tied to the authenticated staff identity, not a global
// pilot ID, so each person receives only their own private question thread.
router.get('/api/field-questions', async (req, res) => {
  try {
    // Build one read query joining the message to its staff record. The select list is explicit so the API does
    // not accidentally expose unrelated staff columns or internal database data. The where condition enforces
    // the current pilot's scope, and orderBy puts the latest message first for the PWA list.
    const rows = await db('staff_question as question')
      .join('staff_user as staff', 'staff.staff_id', 'question.staff_id')
      .select('question.client_question_id', 'question.staff_id', 'question.question_text',
        'question.submitted_at', 'question.answer_text', 'question.answered_by', 'question.answered_at',
        'staff.name as staff_name')
      .where('question.staff_id', FIELD_STAFF_ID)
      .orderBy('question.submitted_at', 'desc');
    res.json(rows.map(mapQuestion));
  } catch (error) {
    console.error('Could not load field questions:', error.code || error.name);
    res.status(503).json({ error: 'Questions are temporarily unavailable.' });
  }
});

// CREATE endpoint: accept one text question submitted by the phone. The client UUID is generated before the
// question is stored locally, so retries reuse the same primary client key. That lets the server acknowledge a
// retry without creating a duplicate, even if the first response was lost while the phone changed networks.
router.post('/api/field-questions', async (req, res) => {
  // Normalize untrusted request values before validation. String conversion gives the ID a predictable type;
  // the question must actually be text, is trimmed at both ends, and is limited to the database/app's 1,000
  // character maximum. Rejecting invalid input before the INSERT keeps bad requests out of the persisted table.
  const id = String(req.body?.id || '');
  const questionText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!UUID.test(id) || questionText.length < 1 || questionText.length > 1000) {
    return res.status(400).json({ error: 'Provide a valid question ID and a question of 1–1000 characters.' });
  }
  try {
    // Attempt CREATE with the stable client UUID. ON CONFLICT IGNORE lets PostgreSQL enforce uniqueness safely
    // even when two retry requests arrive at the same time. returning() tells us whether this request inserted a
    // new record; one returned row means this is the first successful submission.
    const [row] = await db('staff_question')
      .insert({ client_question_id: id, staff_id: FIELD_STAFF_ID, question_text: questionText })
      .onConflict('client_question_id').ignore()
      .returning(['client_question_id', 'staff_id', 'question_text', 'submitted_at', 'answer_text', 'answered_by', 'answered_at']);
    if (row) return res.status(201).json(mapQuestion({ ...row, staff_name: null }));
    // No returned row means the UUID already exists. Read that existing question so a legitimate retry can receive
    // the server's current saved version and answer. Comparing staff_id prevents an ID collision from revealing
    // a question that belongs to a different staff account; that case returns 409 instead.
    const existing = await db('staff_question as question')
      .join('staff_user as staff', 'staff.staff_id', 'question.staff_id')
      .select('question.client_question_id', 'question.staff_id', 'question.question_text',
        'question.submitted_at', 'question.answer_text', 'question.answered_by', 'question.answered_at',
        'staff.name as staff_name')
      .where('question.client_question_id', id).first();
    if (!existing || Number(existing.staff_id) !== FIELD_STAFF_ID) return res.status(409).json({ error: 'Question ID already exists.' });
    return res.json(mapQuestion(existing));
  } catch (error) {
    console.error('Could not save field question:', error.code || error.name);
    if (error.code === '23503') return res.status(400).json({ error: 'Configured field staff member does not exist.' });
    res.status(503).json({ error: 'Question could not be saved. It remains on this device.' });
  }
});

module.exports = router;
