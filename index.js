let express = require('express');
let session = require('express-session');
let multer = require('multer');
let path = require('path');

let app = express();
const port = 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, 'public')));

app.get('/explore', (req, res) => {
  res.render('explore');
});

app.get('/contact', (req, res) => {
  const contact = {
    name: process.env.SRCA_CONTACT_NAME,
    role: process.env.SRCA_CONTACT_ROLE,
    email: process.env.SRCA_CONTACT_EMAIL
  };

  res.render('contact', { contact, inquiryPath: null });
});

app.listen(port, () => console.log('Server is running.'));
