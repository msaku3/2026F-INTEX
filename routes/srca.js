const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const inquiryOptions = require('./inquiry-options');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');

const ses = new SESClient({ region: process.env.SES_REGION || 'ap-southeast-2' });

// Structured in-memory demo data keeps every page usable while the schema is finalized.
// TODO: Replace with Knex PostgreSQL query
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
const inquiries = [
  { id: 'I-201', name: 'Pacific Learning Fund', email: 'hello@example.org', subject: 'Education partnership', pillar: 'Education', status: 'New', createdAt: '2026-11-18', lastResponseAt: null, message: 'We would like to learn about supporting rural learning centres.' },
  { id: 'I-202', name: 'Island Hotels Group', email: 'partner@example.org', subject: 'Tourism collaboration', pillar: 'Job Creation', status: 'In conversation', createdAt: '2026-11-27', lastResponseAt: '2026-11-28', message: 'Could we discuss local guide referrals for our guests?' },
  { id: 'I-203', name: 'Water for Communities', email: 'team@example.org', subject: 'Clean water project', pillar: 'Basic Human Needs', status: 'Contacted', createdAt: '2026-11-14', lastResponseAt: '2026-11-14', message: 'We are interested in the Gizo water project.' }
];

const demoUsers = {
  'admin@srca.org': { password: 'admin123', role: 'admin', name: 'SR&C Administrator' },
  'editor@srca.org': { password: 'editor123', role: 'editor', name: 'Field Editor' },
  'viewer@srca.org': { password: 'viewer123', role: 'viewer', name: 'Read-only Viewer' }
};
// Local demo member accounts live only for this server process. Passwords are
// hashed even in the prototype; replace this array with Knex-backed accounts.
// TODO: Replace with Knex PostgreSQL query
const memberAccounts = [];
const staffRoles = ['admin', 'editor', 'viewer'];
const pillars = ['Education', 'Basic Human Needs', 'Job Creation'];

function requireStaff(req, res, next) {
  if (!req.session.user || !staffRoles.includes(req.session.user.role)) return res.redirect('/login');
  next();
}
// RBAC is enforced on the server for every mutating endpoint and export. Hiding controls in EJS
// improves clarity, but does not replace these checks because clients can craft POST requests.
function requireEditor(req, res, next) {
  if (!req.session.user || !staffRoles.includes(req.session.user.role)) return res.redirect('/login');
  if (!['admin', 'editor'].includes(req.session.user.role)) return res.status(403).send('Your viewer role cannot change records.');
  next();
}
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}
function passwordsMatch(password, account) {
  const candidate = Buffer.from(hashPassword(password, account.salt).hash, 'hex');
  const stored = Buffer.from(account.passwordHash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}
function setMemberSession(req, res, account) {
  req.session.user = { email: account.email, name: account.name, role: 'member' };
  res.cookie('srca_role', 'member', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 });
  req.session.save(() => res.redirect('/account'));
}
function businessDaysBetween(startValue, end = new Date()) {
  const start = new Date(`${startValue}T00:00:00Z`);
  let count = 0;
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}
function metrics() {
  const approved = entries.filter(entry => entry.status === 'approved');
  return {
    peopleServed: approved.filter(e => e.type === 'People served').reduce((sum, e) => sum + Number(e.metricValue || 0), 0),
    activeBusinesses: businesses.filter(b => b.status === 'active').length,
    pendingEntries: entries.filter(e => e.status === 'pending').length,
    overdueInquiries: inquiries.filter(i => !i.lastResponseAt && businessDaysBetween(i.createdAt) > 5).length,
    approvedEntries: approved
  };
}

router.get('/signin', (req, res) => {
  if (req.session.user && staffRoles.includes(req.session.user.role)) return res.redirect('/admin');
  if (req.session.user && req.session.user.role === 'member') return res.redirect('/account');
  res.render('account', { title: 'Sign In', error: null, staffError: null, notice: null, user: null });
});
router.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy Policy' }));
router.get('/accountability', (req, res) => res.render('accountability', { title: 'Accountability' }));
router.get('/login', (req, res) => res.redirect('/signin#staff-sign-in'));
router.post('/login', (req, res) => {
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
  const email = String(req.body.email || '').trim().toLowerCase();
  const account = demoUsers[email];
  if (!account || account.password !== req.body.password) {
    return res.status(400).render('account', { title: 'Sign In', user: null, error: null, notice: null, staffError: 'That email or password isn\'t right.' });
  }
  req.session.pendingMfa = { email, role: account.role, name: account.name };
  res.render('login', { title: 'Verify sign in', error: null, pendingMfa: true });
});
router.get('/account', (req, res) => {
  if (!req.session.user) return res.redirect('/signin');
  res.render('account', { title: 'My Account', error: null, staffError: null, notice: null, user: req.session.user });
});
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
  if (memberAccounts.some(account => account.email === email)) {
    return res.status(409).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'An account already exists for that email. Please sign in instead.' });
  }
  const credentials = hashPassword(password);
  const privacyAcceptedAt = new Date().toISOString();
  const account = {
    id: crypto.randomUUID(), name, email, salt: credentials.salt, passwordHash: credentials.hash,
    createdAt: privacyAcceptedAt, privacyAcceptedAt, privacyPolicyVersion: '2026-12-02'
  };
  // TODO: Replace with Knex PostgreSQL query; persist privacyAcceptedAt and privacyPolicyVersion with the account.
  memberAccounts.push(account);
  setMemberSession(req, res, account);
});
router.post('/account/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  // TODO: Replace with Knex PostgreSQL query
  const account = memberAccounts.find(item => item.email === email);
  if (!account || !passwordsMatch(password, account)) {
    return res.status(400).render('account', { title: 'Sign In', user: null, notice: null, staffError: null, error: 'Email or password was not recognized. New here? Create a donor account.' });
  }
  setMemberSession(req, res, account);
});
router.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('srca_role');
    res.redirect('/our-work');
  });
});

const donationInquiryOptions = {
  range: ['Under $100', '$100–$499', '$500–$999', '$1,000–$4,999', '$5,000 or more', 'Not sure yet'],
  frequency: ['One-time', 'Monthly', 'Yearly', 'Not sure yet'],
  focus: ['Education', 'Basic Human Needs', 'Job Creation', 'Where it is needed most', 'Not sure yet'],
  method: ['Card, when online giving is available', 'Check or money order', 'Bank transfer', 'Discuss options with SR&C', 'Not sure yet']
};

router.post('/inquiry', async (req, res) => {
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
  const oldTopics = {
    donations: 'donor', partnerships: 'other', 'university-project': 'university',
    'business-opportunity': 'business', 'community-support': 'volunteer-mentor', programs: 'other', general: 'other'
  };
  const validType = Object.hasOwn(inquiryOptions.types, type);
  const resolvedType = validType ? type : oldTopics[type];
  const validSource = inquiryOptions.sources.includes(sourcePage);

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

  const submittedAt = new Date().toISOString();
  // TODO: Replace with Knex PostgreSQL query; preserve donationDetails and contact consent with the inquiry.
  inquiries.unshift({
    id: 'I-' + crypto.randomUUID(),
    name, email, phone, organizationAndRole, state, support, givingRange, universityAndProgram,
    country: inquiryOptions.countries[country],
    subject: inquiryOptions.types[resolvedType],
    pillars: selectedPillars,
    pillar: selectedPillars.join(', '),
    newsletterOptIn: body.newsletterOptIn === 'yes',
    contactConsent: true,
    sourcePage,
    status: 'New',
    createdAt: submittedAt.slice(0, 10),
    lastResponseAt: null,
    message,
    donationDetails,
    contactConsentAt: submittedAt
  });
  if (process.env.NODE_ENV !== 'production' &&
    process.env.INQUIRY_EMAIL_PREVIEW === '1') {
  console.info('[Inquiry acknowledgment preview]', {
    to: email,
    subject: 'We received your SRCA inquiry',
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
        Subject: { Data: 'We received your SRCA inquiry' },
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
        Subject: { Data: 'New SRCA inquiry to review' },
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

router.get('/admin', requireStaff, (req, res) => {
  // Remember the last viewed public pillar in a small preference cookie for the next visit.
  const selectedPillar = req.query.pillar || req.cookies.srca_last_pillar || '';
  const status = req.query.status || '';
  const visibleInquiries = inquiries.filter(i => (!status || i.status === status) && (!selectedPillar || (i.pillars || [i.pillar]).includes(selectedPillar)));
  res.render('admin', {
    title: 'Staff Dashboard', data: metrics(), entries, inquiries: visibleInquiries, allInquiries: inquiries,
    statuses: ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'], pillars: [...pillars, 'Unassigned'],
    status, selectedPillar, businessDaysBetween, draftFor: req.query.draft || null, notice: req.query.notice || null
  });
});
router.post('/admin/entries/:id/:action', requireEditor, (req, res) => {
  if (!['approve', 'reject'].includes(req.params.action)) return res.status(404).send('Action not found');
  const entry = entries.find(item => item.id === req.params.id);
  if (!entry) return res.status(404).send('Field entry not found');
  // TODO: Replace with Knex PostgreSQL query
  entry.status = req.params.action === 'approve' ? 'approved' : 'rejected';
  res.redirect('/admin?notice=Entry%20' + entry.status);
});
router.post('/admin/inquiries/:id/status', requireEditor, (req, res) => {
  const inquiry = inquiries.find(item => item.id === req.params.id);
  if (!inquiry) return res.status(404).send('Inquiry not found');
  const status = String(req.body.status || '');
  if (!['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'].includes(status)) return res.status(400).send('Invalid status');
  // TODO: Replace with Knex PostgreSQL query
  inquiry.status = status;
  res.redirect('/admin?notice=Inquiry%20updated');
});
router.post('/admin/inquiries/:id/draft-reply', requireEditor, (req, res) => {
  const inquiry = inquiries.find(item => item.id === req.params.id);
  if (!inquiry) return res.status(404).send('Inquiry not found');
  // This deterministic local draft demonstrates the review step without sending data to an AI service.
  // Staff must edit and explicitly submit the draft; generated text is never sent automatically.
  inquiry.draft = `Hello ${inquiry.name},\n\nThank you for contacting Solomon Rise & Care Association about ${inquiry.pillar}. We appreciate your interest and would be glad to continue the conversation. A member of our team will follow up with more details.\n\nKind regards,\nSRCA`; // TODO: Replace with a human-reviewed AI draft workflow
  res.redirect(`/admin?draft=${encodeURIComponent(inquiry.id)}`);
});
router.post('/admin/inquiries/:id/send-reply', requireEditor, (req, res) => {
  const inquiry = inquiries.find(item => item.id === req.params.id);
  const reply = String(req.body.reply || '').trim();
  if (!inquiry || !reply) return res.status(400).send('A reply is required');
  // TODO: Replace with Knex PostgreSQL query and a reviewed email delivery integration
  inquiry.lastResponseAt = new Date().toISOString().slice(0, 10);
  inquiry.status = 'Contacted';
  delete inquiry.draft;
  res.redirect('/admin?notice=Reply%20recorded');
});
router.get('/admin/inquiries.csv', requireStaff, (req, res) => {
  if (req.session.user.role !== 'admin') return res.status(403).send('Admin role required');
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
