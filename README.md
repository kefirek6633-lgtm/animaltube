# AnimalTube na Vercelu

Architektura: strona statyczna (public/) + jedna funkcja Express (api/index.js).
Konta, filmy (metadane), lajki, komentarze -> Postgres (Neon z Vercel Marketplace).
Pliki wideo i miniatury -> Vercel Blob (przeglądarka wysyła je bezpośrednio, bez limitu 4,5 MB funkcji).

## Wdrożenie
1. Wrzuć folder na GitHub (albo użyj `npx vercel` w tym folderze).
2. vercel.com -> Add New -> Project -> wybierz repozytorium. Framework Preset: Other. Build Command i Output Directory zostaw puste.
3. W projekcie, zakładka Storage:
   - Create -> Blob. Tryb dostępu: PUBLIC. Połącz z projektem (doda BLOB_READ_WRITE_TOKEN).
   - Create -> Neon (Postgres z Marketplace). Połącz z projektem (doda DATABASE_URL).
4. (opcjonalnie) Settings -> Environment Variables: SITE_URL = https://twoja-domena.pl
5. Deployments -> Redeploy (zmienne środowiskowe działają dopiero w nowym wdrożeniu).
6. Settings -> Domains: dodaj własną domenę i ustaw rekordy DNS, które pokaże Vercel.

Tabele w bazie tworzą się same przy pierwszym uruchomieniu.

## Lokalnie
    npm install
    npm run dev      # http://localhost:3000, baza w pamięci
Wgrywanie filmów lokalnie działa dopiero z prawdziwym tokenem Blob (`vercel env pull .env.local`).
