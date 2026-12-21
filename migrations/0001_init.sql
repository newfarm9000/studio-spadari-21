-- Studio Spadari 21 – Aste telematiche (Cloudflare D1 / SQLite)
-- Importi in centesimi; date in UTC 'YYYY-MM-DD HH:MM:SS' (visualizzate in Europe/Rome)

CREATE TABLE utenti (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ruolo TEXT NOT NULL DEFAULT 'cliente',            -- admin | operatore | cliente
  stato TEXT NOT NULL DEFAULT 'attivo',             -- attivo | sospeso
  tipo TEXT NOT NULL DEFAULT 'fisica',              -- fisica | giuridica
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  deve_cambiare_password INTEGER NOT NULL DEFAULT 0,
  nome TEXT NOT NULL DEFAULT '', cognome TEXT NOT NULL DEFAULT '',
  codice_fiscale TEXT NOT NULL DEFAULT '', data_nascita TEXT, luogo_nascita TEXT NOT NULL DEFAULT '',
  indirizzo TEXT NOT NULL DEFAULT '', cap TEXT NOT NULL DEFAULT '', citta TEXT NOT NULL DEFAULT '',
  provincia TEXT NOT NULL DEFAULT '', nazione TEXT NOT NULL DEFAULT 'Italia',
  telefono TEXT NOT NULL DEFAULT '', pec TEXT NOT NULL DEFAULT '',
  ragione_sociale TEXT NOT NULL DEFAULT '', partita_iva TEXT NOT NULL DEFAULT '', sede_legale TEXT NOT NULL DEFAULT '',
  doc_tipo TEXT NOT NULL DEFAULT '', doc_numero TEXT NOT NULL DEFAULT '', doc_scadenza TEXT,
  doc_file TEXT NOT NULL DEFAULT '', doc_mime TEXT NOT NULL DEFAULT '',
  iban_rimborso TEXT NOT NULL DEFAULT '', intestatario_rimborso TEXT NOT NULL DEFAULT '',
  note_admin TEXT,
  creato_da INTEGER, creato_il TEXT NOT NULL, aggiornato_il TEXT, ultimo_accesso TEXT,
  login_falliti INTEGER NOT NULL DEFAULT 0, bloccato_fino TEXT
);

CREATE TABLE aste (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codice TEXT NOT NULL UNIQUE,
  titolo TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'altro',
  sottotitolo TEXT NOT NULL DEFAULT '',
  descrizione TEXT, condizioni TEXT,
  ubicazione TEXT NOT NULL DEFAULT '', procedura_rif TEXT NOT NULL DEFAULT '', referente TEXT NOT NULL DEFAULT '',
  prezzo_base INTEGER NOT NULL, offerta_minima INTEGER NOT NULL, rilancio_minimo INTEGER NOT NULL,
  cauzione_tipo TEXT NOT NULL DEFAULT 'percentuale', cauzione_perc INTEGER NOT NULL DEFAULT 1000, cauzione_importo INTEGER NOT NULL,
  iban TEXT NOT NULL DEFAULT '', intestatario TEXT NOT NULL DEFAULT '', banca TEXT NOT NULL DEFAULT '', bic TEXT NOT NULL DEFAULT '',
  termine_iscrizione TEXT NOT NULL, inizio TEXT NOT NULL, fine TEXT NOT NULL, fine_originale TEXT NOT NULL,
  proroga_soglia_min INTEGER NOT NULL DEFAULT 5, proroga_min INTEGER NOT NULL DEFAULT 5, proroga_max INTEGER NOT NULL DEFAULT 0, proroghe INTEGER NOT NULL DEFAULT 0,
  stato TEXT NOT NULL DEFAULT 'bozza',              -- bozza | pubblicata | sospesa | annullata | chiusa
  esito TEXT, aggiudicatario_id INTEGER, prezzo_aggiudicazione INTEGER, chiusa_il TEXT,
  copertina_id INTEGER, note_interne TEXT,
  creato_da INTEGER, creato_il TEXT NOT NULL, aggiornato_il TEXT
);
CREATE INDEX ix_aste_stato ON aste (stato, fine);

-- Clienti autorizzati dall'admin a vedere e partecipare a ciascuna asta
CREATE TABLE aste_inviti (
  asta_id INTEGER NOT NULL, utente_id INTEGER NOT NULL, creato_da INTEGER, creato_il TEXT NOT NULL,
  PRIMARY KEY (asta_id, utente_id)
);
CREATE INDEX ix_inviti_utente ON aste_inviti (utente_id);

CREATE TABLE aste_caratteristiche (id INTEGER PRIMARY KEY AUTOINCREMENT, asta_id INTEGER NOT NULL, etichetta TEXT NOT NULL, valore TEXT NOT NULL, ordine INTEGER NOT NULL DEFAULT 0);
CREATE INDEX ix_car_asta ON aste_caratteristiche (asta_id, ordine);

CREATE TABLE aste_immagini (id INTEGER PRIMARY KEY AUTOINCREMENT, asta_id INTEGER NOT NULL, file TEXT NOT NULL, thumb TEXT NOT NULL,
  didascalia TEXT NOT NULL DEFAULT '', larghezza INTEGER NOT NULL DEFAULT 0, altezza INTEGER NOT NULL DEFAULT 0, ordine INTEGER NOT NULL DEFAULT 0, creato_il TEXT NOT NULL);
CREATE INDEX ix_img_asta ON aste_immagini (asta_id, ordine);

CREATE TABLE aste_documenti (id INTEGER PRIMARY KEY AUTOINCREMENT, asta_id INTEGER NOT NULL, titolo TEXT NOT NULL, file TEXT NOT NULL,
  nome_originale TEXT NOT NULL, mime TEXT NOT NULL, dimensione INTEGER NOT NULL DEFAULT 0,
  visibilita TEXT NOT NULL DEFAULT 'invitati',      -- invitati | partecipanti
  ordine INTEGER NOT NULL DEFAULT 0, creato_il TEXT NOT NULL);
CREATE INDEX ix_doc_asta ON aste_documenti (asta_id, ordine);

CREATE TABLE cauzioni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asta_id INTEGER NOT NULL, utente_id INTEGER NOT NULL,
  importo INTEGER NOT NULL, causale TEXT NOT NULL UNIQUE,
  iban TEXT NOT NULL, intestatario TEXT NOT NULL, banca TEXT NOT NULL DEFAULT '', bic TEXT NOT NULL DEFAULT '',
  stato TEXT NOT NULL,                              -- attesa_pagamento | da_verificare | approvata | respinta | scaduta | restituita | trattenuta
  aperta_il TEXT NOT NULL, scade_il TEXT NOT NULL,
  contabile_file TEXT NOT NULL DEFAULT '', contabile_nome TEXT NOT NULL DEFAULT '', contabile_mime TEXT NOT NULL DEFAULT '',
  cro_trn TEXT NOT NULL DEFAULT '', data_bonifico TEXT, iban_ordinante TEXT NOT NULL DEFAULT '', caricata_il TEXT,
  verificata_da INTEGER, verificata_il TEXT, motivo_rifiuto TEXT NOT NULL DEFAULT '',
  numero_offerente INTEGER, restituita_il TEXT, note_admin TEXT
);
CREATE INDEX ix_cau_asta_utente ON cauzioni (asta_id, utente_id, stato);
CREATE INDEX ix_cau_stato ON cauzioni (stato, scade_il);
-- una sola richiesta attiva per cliente e asta (garantito dal database)
CREATE UNIQUE INDEX ux_cau_attiva ON cauzioni (asta_id, utente_id) WHERE stato IN ('attesa_pagamento','da_verificare','approvata');

CREATE TABLE offerte (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asta_id INTEGER NOT NULL, utente_id INTEGER NOT NULL, cauzione_id INTEGER NOT NULL,
  importo INTEGER NOT NULL, creato_il TEXT NOT NULL, creato_ms INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', rif TEXT NOT NULL DEFAULT '',
  prorogata INTEGER NOT NULL DEFAULT 0, annullata INTEGER NOT NULL DEFAULT 0, annullata_motivo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ix_off_asta ON offerte (asta_id, annullata, importo);
CREATE INDEX ix_off_rif ON offerte (rif);

CREATE TABLE impostazioni (chiave TEXT PRIMARY KEY, valore TEXT);

CREATE TABLE sessioni (id TEXT PRIMARY KEY, utente_id INTEGER, pwv TEXT, csrf TEXT NOT NULL, dati TEXT NOT NULL DEFAULT '{}', creato_il TEXT NOT NULL, scade_il TEXT NOT NULL);
CREATE INDEX ix_sess_scade ON sessioni (scade_il);

CREATE TABLE log_attivita (id INTEGER PRIMARY KEY AUTOINCREMENT, utente_id INTEGER, azione TEXT NOT NULL, oggetto TEXT NOT NULL DEFAULT '',
  oggetto_id INTEGER, dettaglio TEXT, ip TEXT NOT NULL DEFAULT '', creato_il TEXT NOT NULL);
CREATE INDEX ix_log_data ON log_attivita (creato_il);

CREATE TABLE tentativi_accesso (id INTEGER PRIMARY KEY AUTOINCREMENT, chiave TEXT NOT NULL, creato_il TEXT NOT NULL);
CREATE INDEX ix_tent ON tentativi_accesso (chiave, creato_il);

CREATE TABLE email_log (id INTEGER PRIMARY KEY AUTOINCREMENT, destinatario TEXT NOT NULL, oggetto TEXT NOT NULL, corpo TEXT,
  esito TEXT NOT NULL, errore TEXT, creato_il TEXT NOT NULL);
CREATE INDEX ix_email_data ON email_log (creato_il);
