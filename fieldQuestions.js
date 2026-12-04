// Shared questions from the SR&C Field app. Questions are mirrored locally by
// the PWA for offline use and synchronized here when the device has a network.
const express = require('express');
const db = require('./db');

const router = express.Router();
const FIELD_STAFF_ID = Number(process.env.FIELD_STAFF_ID || 3);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Convert database column names and timestamps to the shape expected by the PWA.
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

// The app fetches the configured pilot staff member's questions and any saved answers.
router.get('/api/field-questions', async (req, res) => {
  try {
    // Restrict this pilot endpoint to the configured staff account, then return its questions and saved replies newest first.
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

// Accept a question from the phone. The unique client UUID makes offline retries safe.
router.post('/api/field-questions', async (req, res) => {
  // Normalize and validate the phone payload before writing; stable client UUIDs make offline retries idempotent.
  const id = String(req.body?.id || '');
  const questionText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!UUID.test(id) || questionText.length < 1 || questionText.length > 1000) {
    return res.status(400).json({ error: 'Provide a valid question ID and a question of 1–1000 characters.' });
  }
  try {
    // Insert once. A repeated UUID usually means the phone retried after losing the original response.
    const [row] = await db('staff_question')
      .insert({ client_question_id: id, staff_id: FIELD_STAFF_ID, question_text: questionText })
      .onConflict('client_question_id').ignore()
      .returning(['client_question_id', 'staff_id', 'question_text', 'submitted_at', 'answer_text', 'answered_by', 'answered_at']);
    if (row) return res.status(201).json(mapQuestion({ ...row, staff_name: null }));
    // Return the original row for a valid retry instead of creating duplicate questions.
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
