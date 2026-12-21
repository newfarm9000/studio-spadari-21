// Crea (o reimposta) un amministratore e stampa le credenziali.
// Uso: npm run admin -- --email=nome@dominio.it [--nome=Luigi --cognome=Russo --username=admin] [--local]
import { execFileSync } from 'node:child_process';
import { webcrypto as crypto } from 'node:crypto';

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true]; }));
if (!args.email) { console.error('Uso: npm run admin -- --email=nome@dominio.it [--nome= --cognome= --username=admin] [--local]'); process.exit(1); }

const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%*?-'];
const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const chars = sets.map((s) => s[rnd(s.length)]);
while (chars.length < 14) { const all = sets.join(''); chars.push(all[rnd(all.length)]); }
for (let i = chars.length - 1; i > 0; i--) { const j = rnd(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
const password = args.password && args.password !== true ? args.password : chars.join('');

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
const b64 = (b) => Buffer.from(b).toString('base64');
const hash = `pbkdf2$100000$${b64(salt)}$${b64(bits)}`;

const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const username = (args.username && args.username !== true ? args.username : 'admin').toLowerCase();
const email = String(args.email).toLowerCase();
const ts = new Date().toISOString().slice(0, 19).replace('T', ' ');
const sql = `INSERT INTO utenti (ruolo, stato, username, email, password_hash, deve_cambiare_password, nome, cognome, creato_il)
VALUES ('admin','attivo',${q(username)},${q(email)},${q(hash)},0,${q(args.nome || 'Amministratore')},${q(args.cognome || '')},${q(ts)})
ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, email = excluded.email, ruolo = 'admin', stato = 'attivo', bloccato_fino = NULL, login_falliti = 0;`;

execFileSync('npx', ['wrangler', 'd1', 'execute', 'spadari21-aste', args.local ? '--local' : '--remote', '--command', sql], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log('\nAmministratore pronto' + (args.local ? ' (database locale)' : '') + ':');
console.log('  Pannello:  /aste/admin/  (accesso da /aste/accedi)');
console.log('  Username:  ' + username);
console.log('  Password:  ' + password);
console.log('\nConserva la password in un luogo sicuro: non viene salvata in chiaro.');
