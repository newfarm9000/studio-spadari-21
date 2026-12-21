// Primo deploy: crea database D1 e bucket R2 sul tuo account Cloudflare, applica lo schema.
// Prerequisito: npx wrangler login
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const run = (args, opts = {}) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
let toml = readFileSync('wrangler.toml', 'utf8');

if (toml.includes('00000000-0000-0000-0000-000000000000')) {
  console.log('→ Creo il database D1 spadari21-aste…');
  const out = run(['d1', 'create', 'spadari21-aste']);
  const id = (out.match(/database_id\s*=\s*"([0-9a-f-]{36})"/) || out.match(/"database_id":\s*"([0-9a-f-]{36})"/) || [])[1];
  if (!id) { console.error(out); throw new Error('ID database non trovato: copialo a mano in wrangler.toml'); }
  toml = toml.replace('00000000-0000-0000-0000-000000000000', id);
  writeFileSync('wrangler.toml', toml);
  console.log('  database_id = ' + id);
} else console.log('→ Database già configurato in wrangler.toml');

console.log('→ Creo il bucket R2 spadari21-aste-files…');
try { run(['r2', 'bucket', 'create', 'spadari21-aste-files']); } catch { console.log('  (bucket già esistente)'); }

console.log('→ Applico lo schema del database…');
execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'spadari21-aste', '--remote'], { stdio: 'inherit', env: { ...process.env, CI: '1' } });
console.log('\nFatto. Ora: npm run deploy   e poi   npm run admin -- --email=tuaemail@dominio.it');
