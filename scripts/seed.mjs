// Creates a demo project in your (self-hosted) Flagsmith so you can try Flagsmith Lens in a minute.
// Usage: FLAGSMITH_API_KEY=ser.xxx node scripts/seed.mjs   (optional FLAGSMITH_URL, default http://localhost:8000)
import { writeFileSync } from 'node:fs';

const base = (process.env.FLAGSMITH_URL ?? 'http://localhost:8000').replace(/\/+$/, '') + '/api/v1';
const key = process.env.FLAGSMITH_API_KEY;
if (!key) {
  console.error('Set FLAGSMITH_API_KEY to an Organisation API key (Organisation settings → API Keys).');
  process.exit(1);
}

async function api(path, method = 'GET', body) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Api-Key ${key}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
const list = (d) => (Array.isArray(d) ? d : d.results);

const orgs = list(await api('/organisations/'));
if (!orgs.length) throw new Error('No organisation found. Create one in the dashboard first.');
const PROJECT = 'Flagsmith Lens Demo';
let project = list(await api('/projects/')).find((p) => p.name === PROJECT);
project ??= await api('/projects/', 'POST', { name: PROJECT, organisation: orgs[0].id });

let envs = list(await api(`/environments/?project=${project.id}`));
for (const name of ['Development', 'Staging', 'Production']) {
  if (!envs.some((e) => e.name === name)) envs.push(await api('/environments/', 'POST', { name, project: project.id }));
}

const flags = [
  { name: 'new_checkout', description: 'One-page checkout flow', on: ['Development', 'Staging'] },
  { name: 'dark_mode', description: 'Dark theme for the storefront', on: ['Development', 'Staging', 'Production'] },
  { name: 'promo_banner', description: 'Homepage banner text', value: 'Black Friday: 30% off everything', on: ['Development'] },
  { name: 'beta_search', description: 'Typo-tolerant search', on: [] },
  { name: 'legacy_sidebar', description: 'Old sidebar, nobody uses this any more', on: ['Production'] },
];
const existing = list(await api(`/projects/${project.id}/features/`));
for (const f of flags) {
  const feature = existing.find((x) => x.name === f.name)
    ?? await api(`/projects/${project.id}/features/`, 'POST', { name: f.name, description: f.description, initial_value: f.value ?? null, default_enabled: false });
  for (const env of envs) {
    const state = list(await api(`/environments/${env.api_key}/featurestates/?page_size=999`))
      .find((s) => (s.feature?.id ?? s.feature) === feature.id && s.identity == null && s.feature_segment == null);
    if (state) await api(`/environments/${env.api_key}/featurestates/${state.id}/`, 'PATCH', { enabled: f.on.includes(env.name) });
  }
}

const dev = envs.find((e) => e.name === 'Development');
writeFileSync(new URL('../sample-app/.env', import.meta.url), `FLAGSMITH_URL=${base.replace(/\/api\/v1$/, '')}\nFLAGSMITH_ENVIRONMENT_KEY=${dev.api_key}\n`);
console.log(`✔ Project "${PROJECT}" (id ${project.id}) with ${envs.length} environments and ${flags.length} flags.`);
console.log('✔ Wrote sample-app/.env with the Development environment key. Run: node sample-app/server.mjs');
