# Studio Spadari 21 – sito + aste telematiche su Cloudflare

Il sito istituzionale, le aste telematiche e il modulo contatti girano tutti su **Cloudflare**, con questi servizi:
- **Workers**: il codice del sito e del pannello.
- **D1**: il database (aste, clienti, cauzioni, offerte).
- **R2**: i file (immagini dei lotti, documenti, contabili, documenti d'identità).
- **Cron**: ogni minuto chiude le aste scadute e fa scadere le finestre di pagamento.

Non servono server né hosting PHP. I piani gratuiti di Workers, D1 e R2 bastano per un utilizzo normale.

## Deploy (una tantum, circa 10 minuti)
Servono Node.js 20+ e un account Cloudflare.
```bash
npm install
npx wrangler login                 # apre il browser: accedi al tuo account Cloudflare
npm run setup                      # crea database D1 + bucket R2 e applica lo schema
npm run deploy                     # pubblica sito + aste
npm run admin -- --email=tua@email.it --nome=Luigi --cognome=Russo
```
L'ultimo comando crea l'**amministratore** e stampa a schermo **nome utente e password**. La password viene generata casualmente e conservata solo come hash: annotala subito. Se rilanci lo stesso comando, la password viene rigenerata.

Dopo il deploy il sito è raggiungibile su `https://studio-spadari-21.<tuo-account>.workers.dev`.
- Pannello admin: `…/aste/admin/` (si entra da `…/aste/accedi`)
- Pagina di accesso clienti: `…/aste/accedi`

### Dominio www.studiospadari21.it
1. Aggiungi il dominio al tuo account Cloudflare: Dashboard → Add a domain. Poi cambia i nameserver presso il registrar.
2. Vai su Workers & Pages → studio-spadari-21 → Settings → Domains & Routes → **Add Custom Domain** e inserisci `www.studiospadari21.it` (e, se vuoi, anche `studiospadari21.it`).
3. In `wrangler.toml` imposta `BASE_URL = "https://www.studiospadari21.it"` (lo usano i link nelle email), poi lancia `npm run deploy`.

### Email
Per spedire email reali (credenziali, abilitazioni, esiti, modulo contatti) il sito usa **Resend**:
1. Crea un account su resend.com e verifica il dominio studiospadari21.it (bastano i record DNS indicati da Resend, che su Cloudflare si aggiungono in un minuto).
2. Crea una API key, poi esegui `npx wrangler secret put RESEND_API_KEY` e incolla la chiave quando richiesto.

Finché la chiave non è impostata, le email vengono solo registrate in **Admin → Email inviate**. Lì si può copiare il testo e inoltrarlo a mano. Le password non compaiono mai in chiaro nel registro.

## Come funziona l'accesso alle aste
- **I clienti non si registrano da soli**. Li crea lo Studio da Admin → Nuovo cliente: username e password provvisoria vengono generati automaticamente e mostrati una sola volta. Si possono anche inviare per email.
- **Ogni cliente vede solo le aste a cui l'admin lo ha autorizzato.** L'autorizzazione si dà in due modi:
  - nella scheda dell'asta → tab **Clienti autorizzati** → si spuntano i clienti → *Autorizza selezionati*;
  - nella scheda del cliente → **Aste assegnate**;
  - già alla creazione del cliente, con il campo *Autorizza subito a un'asta*.
- Il link `…/aste/accedi?asta=ID` (copiabile dalla scheda asta) porta il cliente, dopo il login, **direttamente nella pagina di gara**. Se il cliente ha una sola asta assegnata ci arriva anche dal link generico.
- Autorizzato non significa ancora abilitato a fare offerte. Il cliente deve prima versare la cauzione:
  1. apre la finestra di **40 minuti** con IBAN e causale univoca e carica la contabile;
  2. l'admin la verifica in **Cauzioni** e la approva;
  3. da quel momento il cliente può fare offerte come "Offerente n. X".
- Un cliente non autorizzato che prova ad aprire la pagina di un'asta riceve "pagina non disponibile". Lo stesso vale per immagini, documenti e stato della gara.

## Regole di gara
- Prezzo base, offerta minima e rilancio minimo.
- Termine iscrizioni, apertura e chiusura, con orari di Roma.
- Proroga automatica quando arriva un'offerta negli ultimi minuti (anti-sniping).
- Le offerte sono registrate in modo atomico: tra due offerte simultanee dello stesso importo ne viene accettata solo una.
- La chiusura e l'aggiudicazione sono automatiche, con email all'aggiudicatario.
- L'admin può sospendere, annullare o chiudere in anticipo l'asta, annullare singole offerte ed esportare il verbale in CSV.
- Documenti del lotto: ognuno può essere visibile a tutti i clienti autorizzati oppure solo ai partecipanti con cauzione approvata.

## Sviluppo locale
```bash
npm install
npm run dev                                        # http://localhost:8787 (database locale)
npm run admin -- --email=admin@test.it --local     # admin sul database locale
```

## Struttura
```
public/            sito statico (index.html, privacy, cookie, assets) + aste/assets (css/js)
src/index.js       router + cron
src/lib/           core (sessioni, CSRF, D1), auth (PBKDF2), auction (logica gara), files (R2), mail, layout, users
src/pages/         client.js (accesso, gara, cauzione, area), admin.js (pannello)
migrations/        schema D1
scripts/           setup.mjs (crea risorse), create-admin.mjs (crea/reimposta admin)
```

## Sicurezza
- Password con PBKDF2-SHA256 (100.000 iterazioni).
- Sessioni nel database con cookie HttpOnly, Secure e SameSite.
- CSRF su ogni POST e controllo dell'origine delle richieste.
- Blocco dopo 5 tentativi di accesso falliti.
- Upload controllati sul contenuto effettivo del file; immagini ridimensionate e ripulite dai metadati nel browser.
- File privati serviti solo dopo il controllo dei permessi.
- Area aste esclusa dai motori di ricerca.
- Registro di tutte le operazioni.

**Backup**: `npx wrangler d1 export spadari21-aste --remote --output backup.sql` (D1 conserva inoltre 30 giorni di ripristino puntuale con Time Travel).
