// The public demo is a static page, so stand in for the local server. Edits last until the page reloads.
import { mountDashboard } from './dashboard.js';
import { start } from './app.js';

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const load = window.fetch;
let rules;

window.fetch = async (url, options) => {
  if (options?.method !== 'POST') {
    const response = await load(url, options);
    if (!url.endsWith('/transactions.json')) return response;
    // The sample runs years ahead, so show only what has happened by today.
    const data = await response.json(), now = new Date();
    const today = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return reply({ ...data, rows: data.rows.filter(row => row.date <= today) });
  }
  if (url.endsWith('/overlay')) return reply({ ok: true });
  if (url.endsWith('/tag-attention')) {
    const { tag, enabled } = JSON.parse(options.body);
    rules ??= (await (await load('/data/demo/config.json')).json()).followUpTags;
    rules = rules.filter(name => name !== tag).concat(enabled ? tag : []);
    return reply(rules);
  }
  return reply({ error: 'Tags can’t be changed in the demo.' }, 400);
};

mountDashboard();
document.body.insertAdjacentHTML('afterbegin', `<p style="margin: 0; padding: 7px 24px; font-size: 13px; box-sizing: border-box; max-width: 100vw">
  The Galts are a made-up family. Try anything, and reload to start over.
  <a href="https://github.com/carstenhood/housebooks" style="color: inherit; font-weight: 600">Get HouseBooks</a></p>`);
start();
