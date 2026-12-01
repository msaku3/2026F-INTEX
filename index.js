const express = require('express');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => res.render('index'));
app.get('/home', (req, res) => res.render('index'));
app.get('/about', (req, res) => res.render('about'));
app.get('/get-involved', (req, res) => res.render('get-involved'));
app.get('/donate', (req, res) => res.render('donate'));

if (require.main === module) {
  app.listen(port, () => {
    console.log(`SR&C website is running at http://localhost:${port}`);
  });
}

module.exports = app;
