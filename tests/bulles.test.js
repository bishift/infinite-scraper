// RD-0870 (his request of 25 Dec 2026): the browser's own tooltips are replaced by the styled bubbles of the 4321 server,
// on every page of every project. This page is served on port 4000, so it loads the shared module itself, with one line.
// Static check of the page: the line is there, as a module, and only once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'public', 'index.html'), 'utf8');

test('the main page loads the styled tooltips of the 4321 server, once, as a module', () => {
  const lignes = page.match(/<script type="module" src="http:\/\/localhost:4321\/dossiers\/Couche%20reflexe\/app\/bulles\.js"><\/script>/g) || [];
  assert.strictEqual(lignes.length, 1);
});
