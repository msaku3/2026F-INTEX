const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const path = require('path');
const inquiryOptions = require('./routes/inquiry-options');
const srcaRoutes = require('./routes/srca');
const db = require('./db');
const fieldEntries = require('./fieldEntries');
const fieldQuestions = require('./fieldQuestions');

// This is the server's entry point and assembly file. Each require statement above loads a tool or a
// separate set of routes, and the variables keep those modules available so this file can connect them.
// Express is the framework that receives HTTP requests; the smaller modules below each handle a focused
// responsibility such as database access, page rendering, uploaded field entries, or field questions.
// Keeping this wiring in one place makes request order visible: Express middleware runs in the sequence
// registered below, and a route that sends a response ends the request before later handlers run.
const app = express();
// Hosting platforms set PORT when they start the service. The 3000 fallback gives developers a predictable
// local address when no deployment setting exists; this value controls the listening socket, not the URL paths.
const port = process.env.PORT || 3000;

// Tell Express to render templates with EJS, then point it to this project's views directory. __dirname is
// the location of this file, so path.join builds an absolute path that works on Windows, macOS, and Linux.
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// Expose files such as CSS, browser JavaScript, icons, and the Field PWA to the browser. Static serving only
// returns files; it does not render an EJS template or give the browser access to server-side source files.
app.use(express.static(path.join(__dirname, 'public')));
// Parse regular HTML form submissions. extended:false supports simple key/value fields without interpreting
// nested object syntax, and the limit stops unusually large form bodies being loaded into server memory.
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
// Parse JSON request bodies for APIs that send application/json. This has its own size limit for the same
// reason as the HTML-form parser: the server should accept the expected payload without buffering arbitrary data.
app.use(express.json({ limit: '20kb' }));
// Parse incoming cookies so middleware and routes can inspect cookie values through req.cookies.
app.use(cookieParser());
// Add server-side session support. The browser receives a session cookie that identifies a server session;
// application values such as req.session.user are associated with that session by this middleware.
// The secret is used to sign the session identifier cookie and must be changed to a private deployment value.
// resave:false avoids writing a session back when it was not changed, and saveUninitialized:false avoids
// creating an empty session for every anonymous visitor. Production also needs a session store that persists
// across server restarts and multiple instances; the default in-memory store is for development only.
app.use(session({
  // httpOnly prevents client-side JavaScript from reading the session cookie; sameSite=lax reduces cross-site
  // request submission in common navigation cases, while secure requires HTTPS in production. maxAge sets the
  // browser expiration interval. Authorization still comes from server-side session data checked by routes.
  secret: process.env.SESSION_SECRET || 'srca-demo-change-this-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 }
}));

// res.locals is a per-response bag of values made available to every EJS template rendered later in this request.
// This middleware does not grant access: it copies the current session user for display and records the path
// so templates can highlight navigation. Protected route handlers separately enforce staff/editor roles.
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.currentPath = req.path;
  next();
});

// These GET handlers map public URLs to EJS page templates. Rendering a page prepares HTML for the browser;
// it does not create or update a database row. The /home redirect keeps an older link working while making /
// the canonical home address. The contact page below has extra preparation because its form has defaults.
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
  // Build the public contact-person block from environment settings. A deployment can change the displayed
  // contact without editing source code, and an unset value stays undefined for the template to handle.
  const contact = {
    name: process.env.SRCA_CONTACT_NAME,
    role: process.env.SRCA_CONTACT_ROLE,
    email: process.env.SRCA_CONTACT_EMAIL
  };
  // The POST /inquiry handler places a one-time success flag in the session before redirecting here.
  // Strict comparison ensures only the boolean true triggers the confirmation state.
  const inquirySent = req.session.inquirySent === true;
  // Consume the success flag so the confirmation appears only after the redirect for a successful POST.
  delete req.session.inquirySent;
  // Some public links arrive with ?topic=... . Only accept a small known set so arbitrary URL text cannot
  // become an unexpected form value; an unsupported topic leaves the form's topic field blank.
  const inquiryTopic = ['donations', 'partnerships', 'university-project', 'business-opportunity', 'community-support'].includes(req.query.topic) ? req.query.topic : '';
  // Topic is the wording used in page links, while inquiry type is the stable category saved to the database.
  // This mapping bridges those two vocabularies; the POST route still validates the submitted category again.
  const inquiryTypeByTopic = {
    donations: 'donor', partnerships: 'other', 'university-project': 'university',
    'business-opportunity': 'business', 'community-support': 'volunteer-mentor',
    programs: 'other', general: 'other'
  };
  const inquiryType = inquiryTypeByTopic[req.query.topic] || '';
  // The `from` query value records where a visitor started the inquiry. Restrict it to known public pages so
  // saved reporting data uses consistent labels; unknown values are attributed to the contact page itself.
  const sourcePage = inquiryOptions.sources.includes(req.query.from) ? req.query.from : '/contact';
  // Supply every value the EJS template needs for defaults and conditionally expanded fields. This GET only
  // displays the form; persistence occurs in the separate POST /inquiry handler after validation.
  res.render('contact', {
    contact, inquirySent, inquiryTopic, inquiryType, sourcePage, inquiryOptions,
    inquiryOpen: Boolean(inquiryType || req.query.topic === 'partnerships')
  });
});

// Register the Field app APIs before the general website router. The app stores work locally while offline,
// then sends records and questions to these endpoints after connectivity returns. The two routers are separate
// because records include optional multipart photo files, while questions are small JSON messages with answers.
app.use(fieldEntries);
app.use(fieldQuestions);

// This health endpoint is an operational diagnostic: it makes a small read query rather than modifying data.
// A successful response demonstrates the server can reach PostgreSQL and the expected pillar table exists.
app.get('/health/db', (req, res) => {
  // COUNT gives a simple result without downloading all pillar rows. .first() returns one object containing
  // the alias `total`, which is then included in the plain-text response for an operator's quick check.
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
// Mount the main public and admin routes after the specialized Field APIs. Express tries routes in registration
// order, so the catch-all below must stay last; otherwise valid pages would be hidden by this not-found response.
app.use((req, res) => res.status(404).send('Page not found'));

// Start the network listener only when `node index.js` launches this file directly. Tests or other modules can
// require('./index') and receive the configured app without unexpectedly opening a port as a side effect.
if (require.main === module) {
  app.listen(port, () => console.log(`SR&C website is running at http://localhost:${port}`));
}

module.exports = app;
