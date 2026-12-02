const express = require('express');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));

app.get('/', (req, res) => res.render('home'));
app.get('/home', (req, res) => res.render('index'));
app.get('/about', (req, res) => res.render('about'));
app.get('/get-involved', (req, res) => res.render('get-involved'));
app.get('/donate', (req, res) => res.render('donate'));
app.get("/explore-map", (req, res) => {
  res.render("explore-map");
});

app.get('/explore', (req, res) => res.render('explore'));
app.get('/contact', (req, res) => {
  const contact = {
    name: process.env.SRCA_CONTACT_NAME,
    role: process.env.SRCA_CONTACT_ROLE,
    email: process.env.SRCA_CONTACT_EMAIL
  };

  res.render('contact', { contact, inquiryPath: null });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`SR&C website is running at http://localhost:${port}`);
  });
}

app.post("/inquiry", (req, res) => {
    const { topic, name, email, message } = req.body;

    if (!topic || !name?.trim() || !email?.trim() || !message?.trim()) {
        return res.status(400).send("Please fill out all fields.");
    }

    res.send("Form reached the server. This test did not save the inquiry.");
});

module.exports = app;
