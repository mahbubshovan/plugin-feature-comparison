require('dotenv').config();

const path = require('path');
const express = require('express');

const db = require('./db');
const flash = require('./lib/flash');
const helpers = require('./lib/helpers');
const search = require('./services/search');
const youtube = require('./services/youtube');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use('/static', express.static(path.join(__dirname, '..', 'public')));

// Everything views need, on every render.
app.use((req, res, next) => {
  res.locals = {
    ...res.locals,
    ...helpers,
    currentPath: req.path,
    flash: flash.take(req.query.f),
    integrations: {
      search: search.isConfigured(),
      searchProvider: search.provider(),
      youtube: youtube.isConfigured(),
    },
  };
  next();
});

app.use('/', require('./routes/dashboard'));
app.use('/plugins', require('./routes/plugins'));
app.use('/features', require('./routes/features'));
app.use('/comparisons', require('./routes/comparisons'));
app.use('/research', require('./routes/research'));

app.use((req, res) => {
  res.status(404).render('error', { title: 'Not found', message: `No page at ${req.path}` });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Something broke', message: err.message || String(err) });
});

const PORT = Number(process.env.PORT || 3000);

if (require.main === module) {
  app.listen(PORT, () => {
    const counts = db.prepare('SELECT (SELECT COUNT(*) FROM plugins) p, (SELECT COUNT(*) FROM features) f').get();
    console.log(`Plugin Comparison App → http://localhost:${PORT}`);
    console.log(`  db: ${db.DB_PATH}  (${counts.p} plugins, ${counts.f} features)`);
    const off = [
      !search.isConfigured() && 'web search',
      !youtube.isConfigured() && 'YouTube',
    ].filter(Boolean);
    if (off.length) console.log(`  optional integrations not configured: ${off.join(', ')} (see .env.example)`);
  });
}

module.exports = app;
