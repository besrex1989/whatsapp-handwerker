# CLAUDE.md — Projekt-Kontext für Claude

Diese Datei wird von jeder Claude-Session automatisch gelesen. Sie erklärt
was dieses Projekt ist, wie es deployed wird und worauf man aufpassen muss.

**User-facing Support-Doku**: siehe `SUPPORT.md`.

---

## Was ist WhatsBill?

Ein WhatsApp-first Rechnungs-/Angebots-Assistent für Schweizer Handwerker.
Der Handwerker (Tenant) schickt Fotos/Sprachnachrichten an die Bot-Nummer
(+41 79 419 73 21), der Bot erkennt Kontakt/Positionen, lässt sich vom
User die Eckdaten bestätigen und erstellt daraus ein Bexio-Dokument
(Rechnung oder Offerte). PDF-Vorschau kommt zurück via WhatsApp.

Nebenan läuft ein Self-Service-Dashboard auf https://whatsbill.ch zum
Registrieren, Bexio-Verbinden, Abo-Management.

Domain: **whatsbill.ch** (Vercel).

## Tech-Stack

- **Frontend**: Vanilla JS + HTML + CSS in `web/`. Kein Build-Step.
  Deployed statisch via **Vercel** (Auto-Deploy von `main`).
- **Backend**: **Supabase Edge Functions** (Deno) in `supabase/functions/`.
- **Datenbank**: **Supabase Postgres** mit SQL-Migrationen in
  `supabase/migrations/` (sequentiell nummeriert `001_…` bis `0NN_…`).
- **Auth**: Supabase Auth (E-Mail + Passwort, Confirmation an).
- **Payments**: **Stripe** (Subscription monatlich/jährlich, Checkout +
  Customer Portal + Webhooks).
- **Bexio**: OAuth + REST API für kb_invoice / kb_offer / contact / tax /
  account / file.
- **WhatsApp**: Meta Cloud API.

## Verzeichnis-Struktur

```
web/                       # Statisches Frontend (Vercel)
  js/auth.js               # Login, Signup, gemeinsame Helpers (Phone, LIKE-Escape)
  js/dashboard.js          # Dashboard-Logik (Tenant-Lookups, Bexio, Stripe, …)
  *.html                   # Pro Seite eine Datei
supabase/
  functions/
    _shared/               # Geteilte Helpers (cors, bexio-token-refresh)
    whatsapp-webhook/      # Haupt-Bot-Logik (längste Funktion)
    bexio-oauth/           # OAuth-Flow-Start + Callback-Verifikation
    bexio-accounts/        # Erlöskonten für Dashboard-Dropdown
    stripe-checkout/       # Startet Stripe Checkout
    stripe-portal/         # Öffnet Stripe Customer Portal
    stripe-webhook/        # Empfängt Stripe-Events → aktualisiert tenants
    stripe-invoices/       # Listet Rechnungen im Dashboard
  migrations/              # SQL-Migrationen (NICHT rückdatieren — immer
                           # neue Nummer anhängen)
.github/workflows/         # CI (siehe unten)
SUPPORT.md                 # Support-Playbook
```

## Deploy-Flow (wichtig!)

Der Default-Branch heißt **`claude/review-and-test-ni1MX`** (historisch
gewachsen, nicht `main`). Alles was dorthin gepusht wird, geht live.

| Änderung | Auto-Deploy? | Via |
|---|---|---|
| `web/**` | ✅ | Vercel (Push auf Default-Branch) |
| `supabase/functions/**` | ✅ | `deploy-functions.yml` |
| `supabase/migrations/**` | ✅ | `deploy-migrations.yml` |
| Stripe-Produkte/Preise | ❌ | Manuell im Stripe Dashboard |
| Meta WhatsApp Templates | ❌ | Manuell im Meta Business Manager |

**Alles was in den Default-Branch gepusht wird, geht sofort live.** Keine
Staging-Umgebung. Entsprechend vorsichtig reviewen.

Preview-Deploys auf Feature-Branches gibt's für **Vercel** (Frontend),
aber NICHT für Supabase (Functions + Migrationen bleiben auf Prod).
Daher: Migration zuerst idempotent/abwärtskompatibel machen, damit alter
Frontend-Code während des Deploy-Fensters nicht bricht.

## GitHub Secrets (müssen gesetzt sein)

| Secret | Wofür |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | CLI-Auth für `supabase link` / `db push` / `functions deploy` |
| `SUPABASE_PROJECT_ID` | Ref der Prod-Datenbank (`rdbislocgdraggiapxod`) |
| `SUPABASE_DB_PASSWORD` | Nötig für `supabase db push` (Settings → Database → Connection string) |

## Konventionen

### SQL-Migrationen
- **Immer idempotent**: `create … if not exists`, `drop policy if exists`,
  `on conflict do nothing`. Migration kann versehentlich zweimal laufen.
- **Nie rückwärts editieren**: Neue Migration `014_…`, `015_…` anhängen.
  Zurückrollen passiert via Compensation-Migration, nicht durch Edit.
- **Kommentar-Block oben**: Problem, Symptom, Fix. Siehe `013_…` als
  Vorlage. Das sind die ersten Zeilen, die ein Future-Me / Claude liest.
- **Bei Triggern**: `security definer` + `set search_path = public` —
  sonst RLS beißt zurück.

### Tenant-Lookups im Frontend
- **Immer case-insensitiv**: `.ilike("email", escapeLikePattern(user.email))`.
- **Immer `.maybeSingle()`** statt `.single()` — vermeidet den PGRST116-
  "Cannot coerce the result to a single JSON object"-Fehler bei 0 Zeilen.
- Helper `escapeLikePattern(s)` lebt in `web/js/auth.js` und escaped
  `_` / `%` / `\` für die LIKE-Pattern-Syntax.

### RLS-Policies
- Die `tenants`-Policies matchen immer `lower(email) = lower(auth.jwt() ->> 'email')`.
- Neue Spalten mit sensiblen Tokens (Bexio, Stripe) **nie** für `anon`
  selectable machen.
- RLS regelt nur Zeilen, nicht Spalten. Welche `tenants`-Spalten ein
  angemeldeter User schreiben darf, steht als Spalten-Grant in Migration
  `017_…` (Name, WhatsApp-Nummer, Bexio-Verbindung). Schreibt das Frontend
  eine weitere Spalte, braucht es eine neue Migration mit `grant update
  (spalte)`. `plan`, `trial_ends_at`, Stripe- und Abo-Spalten bleiben dem
  Service-Role vorbehalten.

### Edge Functions: Aufrufer prüfen
- Alle Functions werden mit `--no-verify-jwt` deployt, sind also ohne Token
  erreichbar. Jede Function, die eine `tenant_id` entgegennimmt, muss
  selbst prüfen, dass der Tenant dem Aufrufer gehört:
  `requireTenantOwner(req, tenantId)` aus `_shared/tenant-auth.ts`.
- Das Frontend schickt dafür `Authorization: Bearer <session.access_token>`
  (nicht den anon-Key).
- `bexio-oauth`: POST und Callback (GET) verlangen beide den Besitzer.
  Der OAuth-`state` ist signiert und 15 Minuten gültig
  (`_shared/oauth-state.ts`, Secret = `BEXIO_CLIENT_SECRET`).
  `web/bexio-callback.html` schickt dafür das Session-Token mit und lädt
  bewusst nicht `js/auth.js` (dessen Client würde bei
  `?error_description=…` die Session verwerfen).

### Phone-Numbers
- Intern immer E.164 (`+41…`). Normalisierung via `normalizePhoneCH()`
  in `web/js/auth.js`.
- `tenants.whatsapp_number` ist UNIQUE + NOT NULL. Beim Backfill daher
  Fallback-Platzhalter (`+unknown_<hash>`) verwenden.

### Bexio
- `bexio_access_token` läuft nach 1h ab → Refresh via
  `_shared/bexio-token.ts` (`ensureBexioToken(tenant)`).
- Pro Tenant werden `bexio_user_id`, `bexio_account_id`, `bexio_tax_id`
  gecached (pro Bexio-Instanz unterschiedlich). Beim Disconnect **alle
  drei löschen**, sonst Inkonsistenz beim nächsten Connect.
- `kb_invoice` nutzt `status_id=7` (Entwurf), `kb_offer` nutzt
  `status_id=1` (Entwurf). Siehe `whatsapp-webhook/index.ts`.

### Serienrechnungen
- Seite `web/serienrechnungen.html` + `web/js/serienrechnungen.js`. Bei jeder
  Änderung an deren CSS/JS das `?v=` im HTML hochzählen (`/css` und `/js`
  sind ein Jahr immutable gecacht, siehe `vercel.json`).
- Gehört zum Abo: `authorizeTenant` (`_shared/bexio-recurring.ts`) verlangt
  ein aktives Abo oder eine laufende Testphase (`_shared/subscription.ts`,
  gleiche Regel wie das Gate im `whatsapp-webhook`), sonst 402 mit
  `error_code: "subscription_required"`.
- `bexio-recurring-preview` liest nur. `bexio-recurring-create` legt
  Entwürfe an (nie stellen/versenden). `bexio-recurring-issue` stellt
  Entwürfe (Bexio `issue`, verbucht die Rechnung) — nur solche mit
  `whatsbill-serie`-Kennzeichnung, nie versenden. Entwürfe sind im
  Dashboard standardmässig nicht zum Stellen gewählt. Gemeinsame Logik in
  `_shared/bexio-recurring.ts` (Deno) und `_shared/recurring-invoice.ts` /
  `_shared/month-shift.ts` (rein, mit Node-Tests:
  `node --test supabase/functions/_shared/*.test.ts`).
- Vorlagen kommen aus einem Zeitraum (`source_from`/`source_to`,
  Rechnungsdatum). `target_month` ist der Zielmonat für ALLE gewählten
  Rechnungen (Okt- und Nov-Vorlagen landen beide im Zielmonat) und darf
  nicht im Zeitraum liegen.
- Freiwillig: `invoice_date` / `due_date` setzen ein festes Rechnungs- bzw.
  Fälligkeitsdatum für alle neuen Rechnungen, unabhängig vom Zielmonat
  (der steuert nur Texte und Doppel-Schutz). Ohne Angabe: gleicher Tag im
  Zielmonat, Zahlungsfrist in Tagen wie bei der Vorlage.
  Die Felder wirken im Dashboard sofort, auch nach dem Laden der Vorschau
  (`srApplyDates` rechnet mit `shifted_from` / `term_days` aus der
  Vorschau nach derselben Regel wie `shiftedDates`).
- Rechnungen mit Gruppen (`KbPositionSubposition`) lassen sich nicht in
  einem `POST /kb_invoice` anlegen: Rechnung ohne Positionen erstellen,
  dann Positionen einzeln (`/kb_position_*`, Kinder mit neuer `parent_id`).
  Scheitert ein Schritt, wird der Entwurf wieder gelöscht.
- Positionen aus der Bexio-Zeiterfassung (`KbPositionMonitoring`, nicht in
  der API-Doku) werden beim Kopieren ausgelassen (Entscheid des Betreibers);
  das Total weicht dann absichtlich ab.
- Doppel-Schutz über das Bexio-Feld `api_reference`
  (`whatsbill-serie:<Vorlage-ID>:<Zielmonat>`), keine eigene Tabelle.
- Die Bexio-Suche (`kb_invoice/search`) wird nicht benutzt; Quelle ist die
  komplette Liste (`GET /kb_invoice`), gefiltert wird lokal.

### Stripe
- `stripe-webhook` ist die einzige Quelle der Wahrheit für `tenants.plan`
  und `subscription_renews_at`. Nie direkt aus dem Frontend setzen.
- Webhook-Events, die wir handlen: `checkout.session.completed`,
  `customer.subscription.updated`, `customer.subscription.deleted`,
  `invoice.paid`, `invoice.payment_failed`.
- Die Form der Webhook-Ereignisse richtet sich nach der API-Version des
  Endpunkts in Stripe, nicht nach `apiVersion` im Code. Felder, die
  zwischen den Versionen umgezogen sind (Periodenende, Abo und Preis einer
  Rechnung), nur über `_shared/stripe-shapes.ts` lesen.
- Webhook-Ziele können «Thin»-Ereignisse liefern (`type: "v1.invoice.paid"`,
  kein `data.object`, nur `related_object`). `stripe-webhook` normalisiert
  das über `normalizeEvent` und lädt das Objekt über die API nach. Der
  Schlüssel braucht dafür Lesezugriff auf Checkout Sessions, Abos und
  Rechnungen.
- `stripe-checkout` legt die Session mit `managed_payments[enabled]=false`
  an (API-Version `2025-03-31.basil` nur für diesen Aufruf): Verkäuferin
  bleibt die Haus der Finanzen GmbH, nicht Stripe/Link als Merchant of
  Record. Nicht entfernen, solange AGB und Impressum das so sagen.

### Startseite (Marketing)
- `web/index.html` nutzt eigene Dateien: `web/css/landing.css` und
  `web/js/landing.js` (Klassen-Präfix `lp-`). `style.css` wird dort nicht
  geladen, damit Design-Änderungen an der Startseite Dashboard und Login
  nicht treffen. Bei jeder Änderung das `?v=` in `index.html` hochzählen.
- Keine externen Schriften, Bilder oder Skripte (Datenschutzerklärung:
  keine Dritten ausser den aufgelisteten Auftragsbearbeitern).
- Texte nur mit Funktionen, die es wirklich gibt. Der Chat im Telefon ist
  als Beispiel gekennzeichnet.

### Dashboard
- `web/css/dashboard.css` enthält Dashboard-eigene Regeln (v. a. für schmale
  Bildschirme) und wird nach `style.css` geladen. `dashboard.html` lädt
  `dashboard.css` und `js/dashboard.js` mit `?v=`; bei jeder Änderung
  hochzählen (immutable Cache).
- Fehlermeldungen aus Edge Functions über `serverErrorText(body, status)`
  anzeigen, nie das rohe JSON.

### Frontend-Code-Stil
- **Vanilla JS ohne Build**. Keine `import`-Statements. Globale
  Funktionen/Variablen. Scripts werden per `<script>` im HTML in
  definierter Reihenfolge geladen — `auth.js` vor `dashboard.js`.
- `var` statt `let`/`const` (historisch gewachsen — konsistent halten,
  nicht umschreiben).
- Deutsche UI-Strings. Umlaute als echte Umlaute (`ä`, `ö`, `ü`), nicht
  `ae`/`oe`/`ue`.

## Häufige Fallstricke

- **"Cannot coerce the result to a single JSON object"**: `.single()` bei
  0 oder mehr als 1 Zeilen. Fix: `.maybeSingle()` + case-insensitives
  `.ilike()`-Match. Siehe Migration 013 + Fix in `dashboard.js`.
- **"new row violates row-level security policy"**: anon-Key versucht
  Insert während E-Mail-Confirmation noch aussteht. Fix läuft über
  Trigger `handle_new_auth_user` (Migration 006).
- **Duplicate WhatsApp-Nummer**: Zwei User registrieren dieselbe Nummer.
  Frontend fängt 23505 ab und zeigt verständliche Meldung.
- **Bexio 422 "Saldosteuersatz"**: Tax-Lookup muss pro Tenant-Bexio-
  Instanz passieren, nicht gecacht. Siehe Fallback-Logik in
  `_shared/bexio-tax.ts`.
- **Meta 25h-Messaging-Window**: Bot darf nach 24h nur noch via Template
  antworten, sonst 470-Error.

## Claude-Workflow-Tipps

- **Vor jeder Schema-Änderung**: Check, ob's wirklich eine neue Migration
  braucht oder eine bestehende ergänzt werden kann (Antwort ist praktisch
  immer: neue Migration anhängen, nicht alte editieren).
- **Vor RLS-Änderungen**: Service-Role (Edge Functions) bypassed RLS
  sowieso. Policies sind nur für Frontend (`anon` / `authenticated`).
- **Vor Edge-Function-Deploy**: Nicht vergessen, dass Deno 2 strikter ist
  (kein Top-Level-Await in Libraries, striktere Types). Siehe Commit
  `81a0511` als Beispiel.
- **Vor Stripe-Änderungen**: Im Test-Mode-Dashboard testen, nie live.
- **Bei Migrations mit Daten-Löschung**: Erst im SQL-Editor mit einem
  `begin; … rollback;`-Block manuell trocken-laufen lassen.
