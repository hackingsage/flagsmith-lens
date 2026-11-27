// Tiny storefront that reads its flags from Flagsmith. Open it in VS Code with Flagsmith Lens
// installed to see live flag states above every flag in this file.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const [k, ...v] = line.split('=');
    if (k && !process.env[k]) process.env[k] = v.join('=').trim();
  }
}
const FLAGSMITH_URL = process.env.FLAGSMITH_URL ?? 'http://localhost:8000';
const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY;
if (!ENV_KEY) throw new Error('Set FLAGSMITH_ENVIRONMENT_KEY (npm run seed writes it to sample-app/.env).');

async function getFlags() {
  const res = await fetch(`${FLAGSMITH_URL}/api/v1/flags/`, { headers: { 'X-Environment-Key': ENV_KEY } });
  if (!res.ok) throw new Error(`Flagsmith returned ${res.status}`);
  const flags = Object.fromEntries((await res.json()).map((f) => [f.feature.name, f]));
  return {
    isFeatureEnabled: (name) => Boolean(flags[name]?.enabled),
    getFeatureValue: (name) => flags[name]?.feature_state_value ?? null,
  };
}

createServer(async (_req, res) => {
  try {
    const flags = await getFlags();
    const dark = flags.isFeatureEnabled('dark_mode');
    const banner = flags.isFeatureEnabled('promo_banner') ? `<div class="banner">${flags.getFeatureValue('promo_banner')}</div>` : '';
    const checkout = flags.isFeatureEnabled('new_checkout')
      ? '<button class="new">One-click checkout ⚡</button>'
      : '<button>Proceed to checkout (step 1 of 4)</button>';
    const search = flags.isFeatureEnabled('beta_search') ? '<input placeholder="Search (typo-tolerant beta)">' : '<input placeholder="Search">';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Flag Shop</title>
<style>body{font:16px system-ui;margin:0;background:${dark ? '#111' : '#fafafa'};color:${dark ? '#eee' : '#111'}}
main{max-width:560px;margin:48px auto;padding:0 16px}.banner{background:#7c3aed;color:#fff;padding:12px;text-align:center}
button,input{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #888;margin:8px 0;width:100%}
button.new{background:#16a34a;color:#fff;border:0}</style>
${banner}<main><h1>Flag Shop</h1>${search}<p>Mechanical keyboard, $129</p>${checkout}
<p style="opacity:.6">Every element on this page is controlled by a Flagsmith flag. Refresh after toggling.</p></main>`);
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(3000, () => console.log('Flag Shop running on http://localhost:3000'));
