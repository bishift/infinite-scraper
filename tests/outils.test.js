// Un MCP qui s'explique (lot 6, section 4 du rapport) : instructions du serveur qui donnent le parcours type, outils
// décrits par au moins une phrase et annotés, schémas de tableaux avec « items », ressources publiées.
// Demande node_modules et dist/, aucun navigateur.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { racine } = require('./aide/client.js');

const pret = fs.existsSync(path.join(racine, 'node_modules', '@modelcontextprotocol', 'sdk')) && fs.existsSync(path.join(racine, 'dist', 'mcp', 'agentServer.js'));

async function client() {
  const { creeServeur } = require(path.join(racine, 'dist', 'mcp', 'agentServer.js'));
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const serveur = creeServeur();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await serveur.connect(b);
  const c = new Client({ name: 'tests', version: '0' }, { capabilities: {} });
  await c.connect(a);
  return c;
}

function tableauxSansItems(schema, chemin, fautes) {
  if (!schema || typeof schema !== 'object') return;
  const types = [].concat(schema.type || []);
  if (types.includes('array') && !schema.items) fautes.push(chemin);
  for (const [k, v] of Object.entries(schema.properties || {})) tableauxSansItems(v, `${chemin}.${k}`, fautes);
  if (schema.items) tableauxSansItems(schema.items, `${chemin}[]`, fautes);
}

test('mcp-s-explique : instructions du serveur qui nomment le parcours type', async (t) => {
  if (!pret) { t.skip('non éprouvé : node_modules ou dist/ absent'); return; }
  const c = await client();
  const instructions = c.getInstructions();
  assert.ok(instructions && instructions.length > 200, 'instructions absentes ou trop courtes');
  for (const outil of ['agent_open', 'agent_snapshot', 'agent_wait_for_user', 'agent_wait_for_obstacle', 'agent_save_resource']) {
    assert.ok(instructions.includes(outil), `les instructions ne nomment pas ${outil}`);
  }
  await c.close();
});

test('mcp-s-explique : chaque outil a une description d au moins une phrase, des annotations et des tableaux typés', async (t) => {
  if (!pret) { t.skip('non éprouvé : node_modules ou dist/ absent'); return; }
  const c = await client();
  const { tools } = await c.listTools();
  assert.ok(tools.length >= 40, `${tools.length} outils seulement`);
  const fautes = [];
  for (const o of tools) {
    if (!o.description || o.description.length < 30 || !/[.)]\s*$/.test(o.description.trim())) fautes.push(`${o.name} : description trop courte ou sans phrase`);
    const a = o.annotations || {};
    for (const cle of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) if (typeof a[cle] !== 'boolean') fautes.push(`${o.name} : annotation ${cle} absente`);
    tableauxSansItems(o.inputSchema, o.name, fautes);
  }
  assert.deepStrictEqual(fautes, []);
  const lecture = tools.find((o) => o.name === 'agent_snapshot').annotations;
  assert.strictEqual(lecture.readOnlyHint, true);
  assert.strictEqual(tools.find((o) => o.name === 'agent_close').annotations.destructiveHint, true);
  await c.close();
});

test('les ressources publient le guide et la référence des macros', async (t) => {
  if (!pret) { t.skip('non éprouvé : node_modules ou dist/ absent'); return; }
  const c = await client();
  const { resources } = await c.listResources();
  const uris = resources.map((r) => r.uri);
  assert.ok(uris.includes('infinite-scraper://guide') && uris.includes('infinite-scraper://docs/macros'), uris.join(', '));
  const lu = await c.readResource({ uri: 'infinite-scraper://docs/macros' });
  assert.match(lu.contents[0].text, /forEachTableRow/);
  await c.close();
});
