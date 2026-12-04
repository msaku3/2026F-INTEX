const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const path = require('path');
const inquiryOptions = require('./routes/inquiry-options');
const srcaRoutes = require('./routes/srca');
const db = require('./db');
const fieldEntries = require('./fieldEntries');
const fieldQuestions = require('./fieldQuestions');

// This file is the web server's composition point: it connects middleware,
// page routes, API routes, and the database health check in one Express app.
const app = express();
const port = process.env.PORT || 3000;

// Keep the team's existing EJS pages and static assets available alongside the new SRCA module.
// EJS templates live in /views; everything under /public is served as a static asset.
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
// Parse regular HTML forms and JSON API bodies with modest request-size limits.
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
// The session stores the signed-in user and temporary sign-in state on the server.
// Production must supply a private secret and a persistent session store.
app.use(session({
  // The cookie points to server-side session data; it does not contain password or role authority by itself.
  secret: process.env.SESSION_SECRET || 'srca-demo-change-this-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 }
}));

// The role cookie is only a UI hint. Protected actions check the server-side session role.
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.currentPath = req.path;
  next();
});

// Use the team's new home page while preserving their public page routes.
// Public page routes render EJS views; the contact route also prepares form defaults.
app.get('/', (req, res) => res.render('home'));
app.get('/home', (req, res) => res.redirect('/'));
app.get('/about', (req, res) => res.render('about'));
app.get('/get-involved', (req, res) => res.render('get-involved'));
app.get('/donate', (req, res) => res.render('donate'));
app.get("/explore-map", (req, res) => {
  res.render("explore-map");
});

app.get('/explore', (req, res) => res.render('explore'));
app.get('/contact', (req, res) => {
  // Read optional contact information from deployment settings instead of hard-coding a person or mailbox here.
  const contact = {
    name: process.env.SRCA_CONTACT_NAME,
    role: process.env.SRCA_CONTACT_ROLE,
    email: process.env.SRCA_CONTACT_EMAIL
  };
  const inquirySent = req.session.inquirySent === true;
  // Consume the success flag so the confirmation appears only after the redirect for a successful POST.
  delete req.session.inquirySent;
  // Allow supported site links to preselect a topic, but discard arbitrary query values.
  const inquiryTopic = ['donations', 'partnerships', 'university-project', 'business-opportunity', 'community-support'].includes(req.query.topic) ? req.query.topic : '';
  // Convert the visitor-facing topic into one of the inquiry types accepted by the server validator.
  const inquiryTypeByTopic = {
    donations: 'donor', partnerships: 'other', 'university-project': 'university',
    'business-opportunity': 'business', 'community-support': 'volunteer-mentor',
    programs: 'other', general: 'other'
  };
  const inquiryType = inquiryTypeByTopic[req.query.topic] || '';
  // Accept only known source-page values so saved inquiry metadata stays consistent.
  const sourcePage = inquiryOptions.sources.includes(req.query.from) ? req.query.from : '/contact';
  // Render the form and its prefilled values; this GET request does not save an inquiry.
  res.render('contact', {
    contact, inquirySent, inquiryTopic, inquiryType, sourcePage, inquiryOptions,
    inquiryOpen: Boolean(inquiryType || req.query.topic === 'partnerships')
  });
});

// Field API routes accept offline submissions when the phone reconnects.
// Entries and questions use separate routers because their payloads, tables, and retry behavior differ.
app.use(fieldEntries);
app.use(fieldQuestions);

// Lightweight operational check used to confirm the server can query PostgreSQL.
app.get('/health/db', (req, res) => {
  // A lightweight read verifies connectivity and that the expected pillar table is available.
  db('pillar').count('* as total').first()
    .then((result) => {
      res.send('Database connected. Pillars: ' + result.total);
    })
    .catch((err) => {
      console.log('Error connecting to the database:', err);
      res.status(500).send('Database connection failed');
    });
});

app.use('/', srcaRoutes);
// The final catch-all runs only after every registered page and API route has had a chance to match.
app.use((req, res) => res.status(404).send('Page not found'));

// Start listening only when launched as the main program, so hosting tools can import the Express app directly.
if (require.main === module) {
  app.listen(port, () => console.log(`SR&C website is running at http://localhost:${port}`));
}

module.exports = app;
