import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../out/core.js');

test('normalizeApiUrl and dashboardUrl', () => {
  assert.equal(core.normalizeApiUrl('http://localhost:8000/'), 'http://localhost:8000/api/v1');
  assert.equal(core.normalizeApiUrl('http://localhost:8000/api/v1/'), 'http://localhost:8000/api/v1');
  assert.equal(core.dashboardUrl('http://localhost:8000'), 'http://localhost:8000');
  assert.equal(core.dashboardUrl('https://api.flagsmith.com'), 'https://app.flagsmith.com');
});

test('findFlagRefs matches only exact quoted names, longest first', () => {
  const src = `if (flags.isFeatureEnabled("dark_mode")) {}\nconst x = 'dark_mode_v2'; get(\`beta\`); // dark_mode unquoted`;
  const refs = core.findFlagRefs(src, ['dark_mode', 'dark_mode_v2', 'beta']);
  assert.deepEqual(refs.map((r) => r.name), ['dark_mode', 'dark_mode_v2', 'beta']);
  assert.equal(src.slice(refs[0].index, refs[0].index + refs[0].length), 'dark_mode');
  assert.deepEqual(core.findFlagRefs(src, []), []);
  assert.deepEqual(core.findFlagRefs('"a.b"', ['a.b']).length, 1);
  assert.deepEqual(core.findFlagRefs('"axb"', ['a.b']).length, 0, 'regex chars in names are escaped');
});

test('findMissingFlagRefs flags unknown keys in SDK calls only', () => {
  assert.deepEqual(core.findMissingFlagRefs(`form.getValue('email'); config.getValue("timeout")`, new Set()), [],
    'files that never mention Flagsmith get no warnings');
  const src = `// flagsmith client\nflags.isFeatureEnabled('dark_mod'); flags.getFeatureValue("promo_banner"); flags.is_feature_enabled("ghost"); log("not_a_flag")`;
  const refs = core.findMissingFlagRefs(src, new Set(['promo_banner']));
  assert.deepEqual(refs.map((r) => r.name), ['dark_mod', 'ghost']);
  assert.equal(src.slice(refs[0].index, refs[0].index + refs[0].length), 'dark_mod');
});

test('isProtected: production guard', () => {
  assert.equal(core.isProtected('Production', 'prod'), true);
  assert.equal(core.isProtected('Development', 'prod'), false);
  assert.equal(core.isProtected('Production', ''), false, 'empty pattern turns the guard off');
  assert.equal(core.isProtected('Development', 'prod|('), true, 'broken pattern protects everything');
});

test('unusedFlags and formatValue', () => {
  const feats = [{ id: 1, name: 'a' }, { id: 2, name: 'b' }];
  assert.deepEqual(core.unusedFlags(feats, new Set(['a'])).map((f) => f.name), ['b']);
  assert.equal(core.formatValue(null), '');
  assert.equal(core.formatValue('hi'), '"hi"');
  assert.equal(core.formatValue(42), '42');
  assert.equal(core.formatValue('x'.repeat(50), 10).length, 10);
});

test('client: auth header, pagination, override filtering, snapshot, PATCH', async () => {
  const calls = [];
  const routes = {
    'GET /api/v1/projects/': [{ id: 7, name: 'Demo' }],
    'GET /api/v1/environments/?project=7': { results: [{ id: 1, name: 'Development', api_key: 'dev' }], next: 'http://fs/api/v1/environments/?project=7&page=2' },
    'GET /api/v1/environments/?project=7&page=2': { results: [{ id: 2, name: 'Production', api_key: 'prod' }], next: null },
    'GET /api/v1/projects/7/features/': { results: [{ id: 10, name: 'dark_mode' }], next: null },
    'GET /api/v1/environments/dev/featurestates/': { results: [
      { id: 100, feature: 10, enabled: true, feature_state_value: 'x', identity: null, feature_segment: null },
      { id: 101, feature: 10, enabled: false, identity: 5, feature_segment: null },
    ], next: null },
    'GET /api/v1/environments/prod/featurestates/': { results: [
      { id: 200, feature: { id: 10 }, enabled: false, feature_state_value: null, identity: null, feature_segment: null },
      { id: 201, feature: 10, enabled: true, identity: null, feature_segment: 3 },
    ], next: null },
    'PATCH /api/v1/environments/prod/featurestates/200/': { id: 200, enabled: true },
  };
  const fakeFetch = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method ?? 'GET'} ${u.pathname}${u.search}`;
    calls.push({ key, auth: init.headers.Authorization, body: init.body });
    if (!(key in routes)) return new Response('nope', { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  };

  const c = new core.FlagsmithClient('http://fs', 'ser.k', fakeFetch);
  const [project] = await c.projects();
  const snap = await c.snapshot(project);
  assert.equal(snap.environments.length, 2);
  assert.deepEqual(snap.states.get('1:10'), { id: 100, feature: 10, enabled: true, feature_state_value: 'x' });
  assert.equal(snap.states.get('2:10').id, 200, 'segment and identity overrides are ignored');
  assert.ok(calls.every((x) => x.auth === 'Api-Key ser.k'));

  await c.setEnabled('prod', 200, true);
  assert.equal(calls.at(-1).body, '{"enabled":true}');

  await assert.rejects(c.features(999), (e) => e.status === 404);
  const offline = new core.FlagsmithClient('http://fs', 'k', async () => { throw new Error('ECONNREFUSED'); });
  await assert.rejects(offline.projects(), /Cannot reach Flagsmith/);
});
