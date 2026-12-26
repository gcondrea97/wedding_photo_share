# Albumul de nuntă pe Ubuntu Server

Laptopul rămâne acasă, alimentat și conectat prin Ethernet. Invitații folosesc același URL HTTPS înainte și după eveniment. Cloudflare intermediază traficul, inclusiv fișierele. Originalele, previzualizările, mesajele și baza SQLite rămân pe laptop. Dacă internetul de acasă cade, invitații pot reveni la același QR după reconectare. Păstrați domeniul, EVENT_TOKEN și serverul active până la închiderea accesului.

## 1. Pregătirea laptopului

1. Salvați separat datele personale înainte de instalare. Verificați sănătatea discului, răcirea și bateria. Instalați Ubuntu Server 24.04 LTS pe hardware x86-64. Activați repornirea după revenirea curentului în BIOS dacă este disponibilă. Folosiți un UPS și pentru router.
2. Configurați SSH cu cheia publică a calculatorului administratorului. Verificați accesul într-o a doua sesiune înainte să dezactivați autentificarea SSH cu parolă. Limitați SSH la subrețeaua LAN reală. Nu redirecționați porturi pe router.
3. Instalați [Docker Engine și pluginul Compose](https://docs.docker.com/engine/install/ubuntu/) din depozitul oficial. Pentru comenzile de instalare de mai jos folosiți o sesiune Bash locală cu drepturi de administrator (`sudo -i`). Adaptați subrețeaua înainte să activați UFW.

```bash
apt update
apt install git ufw smartmontools lm-sensors openssl
ufw default deny incoming
ufw allow from 192.168.1.0/24 to any port 22 proto tcp
ufw enable
systemctl enable --now docker
systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
install -d -m 700 /srv/wedding/config
install -d -o 1000 -g 1000 -m 700 /srv/wedding/data
git clone -b work https://github.com/gcondrea97/wedding_photo_share.git /srv/wedding/app
cd /srv/wedding/app
git rev-parse --short HEAD
docker build -t wedding-photo-share:local .
```

Dacă versiunea curentă se află doar în copia locală a proiectului, transferați întâi commitul pe server. Verificați că există compose.yaml. Rețineți versiunea instalată. Nu instalați actualizări în timpul nunții.

## 2. Adresă și configurare privată

În Cloudflare adăugați domeniul și activați DNS conform instrucțiunilor furnizorului. Creați un tunel administrat permanent în Cloudflare One → Networks → Tunnels. Pentru numele ales, de exemplu `album.exemplu.ro`, publicați serviciul HTTP `http://app:10000`. Numele app se rezolvă în rețeaua Docker. Activați redirecționarea către HTTPS și o regulă de ocolire a cache-ului pentru întregul hostname. Nu activați provocări interactive pe rutele de upload. Nu publicați un port Docker. Evitați înregistrarea URL-urilor invitațiilor, parametrilor OAuth și cookie-urilor în loguri.

Creați o singură dată fișierele private, în afara Git. Înlocuiți valorile exemplu. Scrieți tokenul tunelului în tunnel.env sub forma `TUNNEL_TOKEN=...`. Păstrați parolele și cheile într-un manager de parole. Nu trimiteți aceste valori în chat.

```bash
cd /srv/wedding/app
umask 077
cd /srv/wedding/config
touch tunnel.env app.env
chmod 600 *.env
nano tunnel.env
nano app.env
```

Exemplu pentru app.env. Înlocuiți domeniul, numele și data de test înainte de lansare.

```dotenv
APP_URL=https://album.exemplu.ro
COUPLE_NAMES=Prenume & Prenume
WEDDING_DATE=2099-06-05
WEDDING_TIMEZONE=Europe/Bucharest
ACCESS_DAYS_AFTER_WEDDING=30
```

Generați invitația și hashul Argon2id o singură dată. Parola trebuie să aibă 14–256 caractere. Comanda citește parola fără ecou. Dacă schimbați parola, înlocuiți doar linia ADMIN_PASSWORD_HASH și recreați aplicația. Schimbarea EVENT_TOKEN invalidează codurile QR tipărite.

```bash
cd /srv/wedding/app
printf 'EVENT_TOKEN=%s\n' "$(openssl rand -hex 32)" >> /srv/wedding/config/app.env
read -rsp 'Parola de administrare: ' pass; echo
printf '%s' "$pass" | docker run --rm -i --network none --user node wedding-photo-share:local node dist/server/set-password.js >> /srv/wedding/config/app.env
unset pass
docker compose config -q
docker compose up -d
docker compose ps
```

Verificați /api/health prin HTTPS și intrați la /admin. Sesiunea durează 12 ore. Galeria invitaților afișează implicit previzualizările procesate. O puteți opri din Eveniment. Mesajele și exportul CSV sunt private. Testați codul QR de pe date mobile înainte de tipărire. Uploadul folosește fragmente de 4 MiB. Testați și un MP4 aproape de limita de 200 MB, sub 60 de secunde.

## 3. Copie pe al doilea disc

Montați un disc fizic separat cu suport pentru hard linkuri (ext4) la /mnt/wedding-backup. Configurați montarea persistentă prin UUID în /etc/fstab cu nofail și testați după reboot. Verificați dispozitivul cu lsblk înainte de pașii următori. Nu formatați un disc cu date. Restricționați accesul fizic și folosiți criptare la nivel de disc, cu un plan de deblocare după reboot.

```bash
cd /srv/wedding/app
lsblk -f
mountpoint -q /mnt/wedding-backup && (
  set -e
  install -d -o 1000 -g 1000 -m 700 /mnt/wedding-backup/snapshots
  findmnt -no UUID -T /mnt/wedding-backup > /srv/wedding/config/backup.uuid
  install -m 644 deploy/wedding-backup.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl start wedding-backup.service
  systemctl enable --now wedding-backup.timer
)
journalctl -u wedding-backup.service -n 20
```

La fiecare 15 minute se face un snapshot SQLite și se copiază originalele finalizate și previzualizările lor. Fișierele noi sunt verificate prin SHA-256. Cele deja copiate sunt reutilizate prin hard link. Fiecare snapshot păstrează o bază proprie. Nu există ștergere automată. Verificați spațiul pe ambele discuri și integritatea completă periodic. Nu modificați fișierele din snapshots. Panoul avertizează la eșec sau după 30 de minute fără confirmare. După o deconectare, remontați discul și rulați din nou serviciul. Un backup nu acoperă încărcările parțiale sau ultimele minute de la rularea anterioară.

## 4. Restaurare și monitorizare

Testați pe o copie izolată. Pentru recuperare opriți serviciile, verificați copia, restaurați pe un director nou și păstrați datele vechi. Folosiți aceeași versiune și aceleași secrete. Exemplu pentru o sesiune root separată pe laptop, cu discul montat și spațiu suficient

```bash
set -e
cd /srv/wedding/app
systemctl stop wedding-backup.timer wedding-backup.service
docker compose down
base=/mnt/wedding-backup/snapshots
snap="$base/$(cat "$base/latest")"
(cd "$snap" && sha256sum -c SHA256SUMS)
new=$(mktemp -d /srv/wedding/restore.XXXXXXXX)
cp -a "$snap"/{wedding.sqlite,uploads,previews} "$new/"
chown -R 1000:1000 "$new"
mv /srv/wedding/data "/srv/wedding/previous-$(date +%s)"
mv "$new" /srv/wedding/data
docker compose up -d
systemctl start wedding-backup.timer
```

Verificați fișierele, mesajele și previzualizările. Sesiunile administratorilor sunt invalidate în copie. Transferurile active la backup se restaurează în pauză. Comparați conținutul Drive cu raportul înainte de reluare, deoarece o copie veche poate să nu includă identificatorii ultimelor transferuri. Invitații cu încărcări incomplete pot fi nevoiți să reselecteze fișierele.

Verificați periodic `docker compose ps`, `docker stats --no-stream`, `sensors`, `df -h /srv/wedding/data /mnt/wedding-backup` și `smartctl -a` cu dispozitivul identificat prin lsblk. Aplicația este limitată la două CPU și 2 GiB RAM. Ajustați după repetiție. Dacă galeria rămâne în urmă, verificați coada și spațiul liber înainte de a reporni. Dacă laptopul se oprește, verificați alimentarea, internetul și tunelul. Nu ștergeți datele sau volumele pentru a reporni.

## 5. Copiere opțională în Drive

Păstrați modul local. Nu comutați la STORAGE_PROVIDER=google pe acest disc. Acea opțiune este pentru instalarea veche cu arhivare și curățare automate.

1. Activați Google Drive API în Google Cloud, configurați consimțământul pentru OpenID, email și drive.file și creați un client OAuth Web. Înregistrați exact APP_URL urmat de /api/auth/google/callback. În modul External Testing autorizarea poate expira după șapte zile. Pentru acces de durată publicați aplicația conform cerințelor Google și reconectați contul.
2. Adăugați împreună în app.env GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, ADMIN_EMAILS (adresa proprietarului) și TOKEN_ENCRYPTION_KEY generată cu `openssl rand -base64 32`. Salvați separat cheia. Opțional, GOOGLE_DRIVE_FOLDER_ID poate desemna un dosar privat deja autorizat aplicației. Nu schimbați destinația sau numele mirilor după prima sincronizare.
3. Rulați `docker compose up -d --force-recreate app`. Intrați cu parola locală. Conectați Drive în Administrare. Autorizarea singură nu transferă fișiere.
4. Apăsați **Copiază în Drive**. Se verifică spațiul pentru originale, apoi se copiază inclusiv fișierele ascunse din galerie. Lăsați spațiu pentru CSV-uri. Pauza se aplică după fișierul curent. După o întrerupere, fișierul neconfirmat se verifică prin ID sau se retransmite integral. După cinci eșecuri verificați permisiunile, spațiul și jurnalul înainte de **Reia transferul**.
5. Verificați dosarele private Fotografii, Videoclipuri, Guestbook și Rapoarte. Rulați **Verifică și sincronizează** pentru reverificare. Descărcați câteva originale și comparați-le cu sursa. Repetați sincronizarea după ultimele contribuții. Originalele locale rămân pe disc. Google Sheets nu este necesar.
