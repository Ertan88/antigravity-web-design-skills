#!/usr/bin/env bash
# Okul Pano · Türkiye'deki bir VPS'e (Ubuntu 22.04 / 24.04) tek komutla kurulum
#
#   curl -fsSL https://raw.githubusercontent.com/Ertan88/antigravity-web-design-skills/claude/okul-dijital-pano-4oao0y/okul-pano/deploy/kurulum.sh | sudo bash
#
# Kurar: Docker, PostgreSQL, Okul Pano, otomatik HTTPS (Caddy), her gece 03.30'da veritabanı yedeği ve 03.45'te
# otomatik güncelleme (yeni sürüm açılmazsa önceki sürüme dönülür).
# Sorular yerine ortam değişkeni de verilebilir: DOMAIN, ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO (evet/hayir).
# Yeniden çalıştırılırsa kurulumu bozmaz; uygulamayı günceller.
set -euo pipefail

DIR=/opt/okul-pano
IMAGE=${OKULPANO_IMAGE:-ghcr.io/ertan88/okul-pano:latest}
REPO=${OKULPANO_REPO:-https://github.com/Ertan88/antigravity-web-design-skills.git}
BRANCH=${OKULPANO_BRANCH:-claude/okul-dijital-pano-4oao0y}

say() { printf '\n\033[1;36m» %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die() {
  printf '\n\033[1;31mHata: %s\033[0m\n' "$*" >&2
  exit 1
}

# Soru sorar (değişken önceden verilmişse sormaz). curl | bash ile çalışırken klavye /dev/tty'den okunur.
ask() {
  local var=$1 question=$2 default=${3:-} secret=${4:-} value=""
  [ -n "${!var:-}" ] && return
  while [ -z "$value" ]; do
    if [ -n "$secret" ]; then
      read -rsp "$question: " value </dev/tty
      echo
    else
      read -rp "$question${default:+ [$default]}: " value </dev/tty
    fi
    value=${value:-$default}
  done
  printf -v "$var" '%s' "$value"
}

[ "$(id -u)" -eq 0 ] || die "Betiği sudo ile çalıştırın."
. /etc/os-release
case "${ID:-}" in ubuntu | debian) ;; *) die "Ubuntu ya da Debian gerekli (bulunan: ${PRETTY_NAME:-bilinmiyor})." ;; esac

install_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    say "Docker kuruluyor"
    curl -fsSL https://get.docker.com | sh
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose eklentisi bulunamadı."
  systemctl enable --now docker >/dev/null 2>&1 || true
}

# Belleği 3 GB'tan az sunucularda 2 GB takas alanı: derleme ve yoğun anlarda bellek yetmezse süreç ölmesin
add_swap() {
  local mem_mb
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  if [ "$mem_mb" -lt 3000 ] && ! swapon --show | grep -q .; then
    say "Takas alanı (2 GB) ekleniyor"
    if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
    else
      warn "Takas alanı eklenemedi (sorun değil, kurulum devam ediyor)."
    fi
  fi
}

# Hazır imaj (GitHub'da derlenmiş) indirilemezse kaynaktan derlenir
get_image() {
  say "Uygulama indiriliyor: $IMAGE"
  if docker pull "$IMAGE"; then
    return
  fi
  if docker image inspect "$IMAGE" >/dev/null 2>&1; then
    warn "İndirilemedi; sunucudaki mevcut $IMAGE kullanılıyor."
    return
  fi
  warn "Hazır imaj indirilemedi; kaynaktan derlenecek (birkaç dakika sürer)."
  command -v git >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq git)
  if [ -d "$DIR/kaynak/.git" ]; then
    git -C "$DIR/kaynak" fetch --depth 1 origin "$BRANCH" && git -C "$DIR/kaynak" reset --hard FETCH_HEAD
  else
    git clone --depth 1 --branch "$BRANCH" "$REPO" "$DIR/kaynak"
  fi
  IMAGE=okul-pano:yerel
  docker build -t "$IMAGE" "$DIR/kaynak/okul-pano"
}

wait_healthy() {
  for _ in $(seq 1 90); do
    if docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  docker compose logs --tail 50 app
  die "Uygulama açılmadı (yukarıdaki kayıtlara bakın)."
}

# Caddy sertifikayı alıp HTTPS'i açana kadar bekler. Alan adı henüz bu sunucuyu göstermiyorsa uyarır; kurulum geçerlidir.
wait_https() {
  for _ in $(seq 1 45); do
    if curl -fsk --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  warn "HTTPS henüz açılmadı. DNS kaydı bu sunucuyu gösterince sertifika kendiliğinden alınır; durum: cd $DIR && docker compose logs caddy"
}

write_files() {
  cat >"$DIR/docker-compose.yml" <<'YAML'
# Okul Pano · VPS kurulumu (kurulum.sh tarafından yazıldı)
name: okul-pano
services:
  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: okulpano
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: okulpano
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U okulpano']
      interval: 10s
      retries: 6

  app:
    image: ${OKULPANO_IMAGE}
    restart: unless-stopped
    environment:
      DATABASE_URL: postgres://okulpano:${POSTGRES_PASSWORD}@db:5432/okulpano
      JWT_SECRET: ${JWT_SECRET}
      PUBLIC_URL: https://${DOMAIN}
      # Görseller de veritabanında: tek yedek dosyası her şeyi içerir
      FILE_STORAGE: db
      TZ: Europe/Istanbul
      SEED_SUPERADMIN_EMAIL: ${SEED_SUPERADMIN_EMAIL:-}
      SEED_SUPERADMIN_PASSWORD: ${SEED_SUPERADMIN_PASSWORD:-}
      SEED_DEMO: ${SEED_DEMO:-false}
      SEED_DEMO_PASSWORD: ${SEED_DEMO_PASSWORD:-}
      PUSH_ACCESS_TOKEN: ${PUSH_ACCESS_TOKEN:-}
      # Telefon bildirimleri (Firebase, FCM v1): .env'de FIREBASE_SERVICE_ACCOUNT='{...hizmet hesabı JSON...}'
      FIREBASE_SERVICE_ACCOUNT: ${FIREBASE_SERVICE_ACCOUNT:-}
      # E-posta (davet, doğrulama kodu, şifre yenileme): .env'de BREVO_API_KEY ya da SMTP_* ve SMTP_FROM
      BREVO_API_KEY: ${BREVO_API_KEY:-}
      SMTP_HOST: ${SMTP_HOST:-}
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_USER: ${SMTP_USER:-}
      SMTP_PASS: ${SMTP_PASS:-}
      SMTP_FROM: ${SMTP_FROM:-Okulyayın <bildirim@okulyayin.local>}
      # Otomatik güncellemenin durumu ve panelden güncelleme isteği (oto-guncelle.sh ile paylaşılır)
      SERVER_STATUS_DIR: /durum
    volumes:
      - ./durum:/durum
    depends_on:
      db:
        condition: service_healthy

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports:
      - '80:80'
      - '443:443'
    environment:
      DOMAIN: ${DOMAIN}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - app

volumes:
  pgdata:
  caddy_data:
  caddy_config:
YAML

  mkdir -p "$DIR/durum" && chown 1000:1000 "$DIR/durum"
  cat >"$DIR/Caddyfile" <<'CADDY'
{$DOMAIN} {
	encode zstd gzip
	reverse_proxy app:3000 {
		# Panolara canlı yayın (SSE) bekletilmeden iletilsin
		flush_interval -1
	}
}
CADDY

  cat >"$DIR/yedekle.sh" <<'SH'
#!/usr/bin/env bash
# Veritabanı yedeği (görseller dahil). Her gece 03.30'da kendiliğinden çalışır; elle de çalıştırılabilir.
set -euo pipefail
cd /opt/okul-pano
mkdir -p yedekler
ad="yedekler/okulpano-$(date +%F-%H%M%S)"
f="$ad.dump"
i=2
# Var olan bir yedeğin üzerine asla yazılmaz
while [ -e "$f" ]; do
  f="$ad-$i.dump"
  i=$((i + 1))
done
docker compose exec -T db pg_dump -U okulpano -Fc okulpano >"$f.tmp"
mv "$f.tmp" "$f"
# Son 14 günün yedeği tutulur (YEDEK_GUN ile değiştirilebilir)
find yedekler -name 'okulpano-*.dump' -mtime +"${YEDEK_GUN:-14}" -delete
echo "$(date '+%F %T') yedek alındı: $f ($(du -h "$f" | cut -f1))"
SH

  cat >"$DIR/geri-yukle.sh" <<'SH'
#!/usr/bin/env bash
# Yedekten geri yükleme:  sudo /opt/okul-pano/geri-yukle.sh yedekler/okulpano-2026-10-26-033000.dump
set -euo pipefail
cd /opt/okul-pano
f=${1:?Kullanım: geri-yukle.sh <yedek dosyası>}
[ -f "$f" ] || { echo "Dosya bulunamadı: $f"; exit 1; }
if [ "${ONAY:-}" != evet ]; then
  read -rp "Şu anki veriler bu yedekle değiştirilecek (önce şu anki hâl yedeklenir). Devam? (evet/hayir) " ONAY </dev/tty
fi
[ "$ONAY" = evet ] || { echo "Vazgeçildi."; exit 1; }
# Seçilen yedek bir kenara alınır: hemen ardından alınan güvenlik yedeği onu hiçbir durumda ezemez
kopya=$(mktemp)
trap 'rm -f "$kopya"' EXIT
cp "$f" "$kopya"
./yedekle.sh
docker compose stop app
docker compose exec -T db pg_restore -U okulpano -d okulpano --clean --if-exists --no-owner <"$kopya"
docker compose start app
echo "Geri yüklendi: $f"
SH

  cat >"$DIR/guncelle.sh" <<'SH'
#!/usr/bin/env bash
# Uygulamayı en son sürüme günceller (veriler korunur; veritabanı değişiklikleri açılışta uygulanır)
set -euo pipefail
cd /opt/okul-pano
./yedekle.sh
# Eski kurulumlarda e-posta ayarları uygulamaya aktarılmıyordu: eksikse docker-compose.yml'e eklenir
if ! grep -q 'BREVO_API_KEY' docker-compose.yml; then
  sed -i '/PUSH_ACCESS_TOKEN:/a\      BREVO_API_KEY: ${BREVO_API_KEY:-}\n      SMTP_HOST: ${SMTP_HOST:-}\n      SMTP_PORT: ${SMTP_PORT:-587}\n      SMTP_USER: ${SMTP_USER:-}\n      SMTP_PASS: ${SMTP_PASS:-}\n      SMTP_FROM: ${SMTP_FROM:-Okulyayın <bildirim@okulyayin.local>}' docker-compose.yml
fi
# Eski kurulumlarda telefon bildirimi (Firebase) ayarı uygulamaya aktarılmıyordu: eksikse eklenir
if ! grep -q 'FIREBASE_SERVICE_ACCOUNT' docker-compose.yml; then
  sed -i '/PUSH_ACCESS_TOKEN:/a\      FIREBASE_SERVICE_ACCOUNT: ${FIREBASE_SERVICE_ACCOUNT:-}' docker-compose.yml
fi
# Eski kurulumlarda otomatik güncellemenin durum klasörü uygulamaya bağlı değildi: eksikse eklenir
if ! grep -q 'SERVER_STATUS_DIR' docker-compose.yml; then
  sed -i '/FIREBASE_SERVICE_ACCOUNT:/a\      SERVER_STATUS_DIR: /durum' docker-compose.yml
  sed -i '0,/^    depends_on:/s//    volumes:\n      - .\/durum:\/durum\n    depends_on:/' docker-compose.yml
fi
mkdir -p durum && chown 1000:1000 durum
image=$(grep '^OKULPANO_IMAGE=' .env | cut -d= -f2-)
if [ "$image" = okul-pano:yerel ]; then
  branch=$(grep '^OKULPANO_BRANCH=' .env | cut -d= -f2-)
  git -C kaynak fetch --depth 1 origin "$branch" && git -C kaynak reset --hard FETCH_HEAD
  docker build --build-arg APP_VERSION="$(git -C kaynak rev-parse --short=7 HEAD)" -t okul-pano:yerel kaynak/okul-pano
elif ! docker compose pull app; then
  echo "Uyarı: yeni sürüm indirilemedi, mevcut sürümle devam ediliyor."
fi
docker compose up -d
docker image prune -f >/dev/null
echo "Güncellendi."
SH

  cat >"$DIR/oto-guncelle.sh" <<'SH'
#!/usr/bin/env bash
# Otomatik güncelleme (cron çalıştırır):
#   kontrol : saatte bir yeni sürüme bakar (varsa indirir, kurmaz)
#   gece    : her gece 03.45'te yeni sürüm varsa kurar (.env'de OTO_GUNCELLEME=hayir ise kurmaz)
#   istek   : dakikada bir; platform yöneticisi panelden "Güncelle" dediyse hemen kurar
#   simdi   : elle hemen kurar
# Kurmadan önce yedek alınır. Yeni sürüm açılmazsa önceki sürüme dönülür ve o sürüm bir daha denenmez.
# Durum durum/sunucu.json'a yazılır; panel buradan okur.
set -uo pipefail
cd /opt/okul-pano
mkdir -p durum
chown 1000:1000 durum 2>/dev/null || true
mode=${1:-kontrol}
if [ "$mode" = istek ] && [ ! -e durum/istek ]; then
  exit 0
fi
exec 9>durum/.kilit
flock -n 9 || exit 0

image=$(grep '^OKULPANO_IMAGE=' .env | cut -d= -f2-)
auto=$(grep '^OTO_GUNCELLEME=' .env | cut -d= -f2- || true)
stamp() { date -u +%FT%TZ; }
log() { echo "$(date '+%F %T') $*"; }
ver_of() { docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null | sed -n 's/^APP_VERSION=//p' | head -1; }
running() { docker inspect -f '{{.Image}}' "$(docker compose ps -q app)" 2>/dev/null; }
get() { cat "durum/$1" 2>/dev/null || true; }
put() { printf '%s' "$2" >"durum/$1"; }
healthy() {
  for _ in $(seq 1 90); do
    docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}
# Durum dosyası (yalnızca bu betiğin ürettiği kısa metinler; tırnak içermez)
write_status() {
  cat >durum/sunucu.json.tmp <<JSON
{"current":"$(ver_of "$(running)")","available":"$(get yeni)","state":"$(get durum)","message":"$(get mesaj)","at":"$(get zaman)","checkedAt":"$(get bakildi)","availableSince":"$(get yeni-zaman)","auto":$([ "$auto" = hayir ] && echo false || echo true)}
JSON
  mv durum/sunucu.json.tmp durum/sunucu.json
  chmod 644 durum/sunucu.json
}
finish() {
  put durum "$1"
  put mesaj "$2"
  put zaman "$(stamp)"
  log "$2"
  write_status
}

# Yeni sürüm: ilk görüldüğü zaman da tutulur (gece kurulmadıysa panelde "Yapılacaklar"a düşer)
set_new() {
  if [ "$1" != "$(get yeni)" ]; then
    if [ -n "$1" ]; then put yeni-zaman "$(stamp)"; else put yeni-zaman ""; fi
  fi
  put yeni "$1"
}

# Yeni sürüm var mı: hazır imaj indirilir (kurulmaz), yerel derlemede kaynak kod karşılaştırılır
check() {
  put bakildi "$(stamp)"
  if [ "$image" = okul-pano:yerel ]; then
    branch=$(grep '^OKULPANO_BRANCH=' .env | cut -d= -f2-)
    git -C kaynak fetch -q --depth 1 origin "$branch" 2>/dev/null || return 0
    remote=$(git -C kaynak rev-parse --short=7 FETCH_HEAD)
    if [ "$remote" != "$(ver_of "$(running)")" ] && [ "$remote" != "$(get atla)" ]; then set_new "$remote"; else set_new ""; fi
    return 0
  fi
  docker pull -q "$image" >/dev/null 2>&1 || return 0
  id=$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null)
  if [ -n "$id" ] && [ "$id" != "$(running)" ] && [ "$id" != "$(get atla)" ]; then
    set_new "$(ver_of "$image")"
    put yeni-id "$id"
  else
    set_new ""
  fi
}

update() {
  check
  if [ -z "$(get yeni)" ]; then
    [ "$1" = elle ] && finish latest "Yeni sürüm yok"
    write_status
    return 0
  fi
  prev=$(running)
  put durum updating
  put mesaj "Güncelleniyor"
  write_status
  log "güncelleme başlıyor ($(ver_of "$prev") → $(get yeni))"
  if ! ./yedekle.sh >/dev/null; then
    finish failed "Yedek alınamadı; güncelleme yapılmadı"
    return 1
  fi
  [ -n "$prev" ] && docker tag "$prev" okul-pano:onceki
  if [ "$image" = okul-pano:yerel ]; then
    git -C kaynak reset -q --hard FETCH_HEAD
    if ! docker build -q --build-arg APP_VERSION="$(get yeni)" -t okul-pano:yerel kaynak/okul-pano >/dev/null; then
      put atla "$(get yeni)"
      put yeni ""
      finish failed "Yeni sürüm derlenemedi; çalışan sürüm korundu"
      return 1
    fi
  fi
  docker compose up -d app >/dev/null 2>&1
  if healthy; then
    set_new ""
    finish ok "Güncellendi"
    docker image prune -f >/dev/null 2>&1
    return 0
  fi
  # Yeni sürüm açılmadı: önceki sürüme dönülür, bu sürüm bir daha kendiliğinden denenmez
  if [ "$image" = okul-pano:yerel ]; then put atla "$(get yeni)"; else put atla "$(get yeni-id)"; fi
  put yeni ""
  docker compose logs --tail 80 app >durum/son-hata.log 2>&1
  OKULPANO_IMAGE=okul-pano:onceki docker compose up -d app >/dev/null 2>&1
  if healthy; then
    finish rolledback "Yeni sürüm açılmadı; önceki sürüme dönüldü"
  else
    finish failed "Yeni sürüm açılmadı ve önceki sürüm de açılamadı"
  fi
  return 1
}

case "$mode" in
  kontrol) check; write_status ;;
  gece) if [ "$auto" = hayir ]; then check; write_status; else update gece; fi ;;
  istek) rm -f durum/istek; update elle ;;
  simdi) update elle ;;
  *) echo "Kullanım: oto-guncelle.sh kontrol|gece|istek|simdi" >&2; exit 2 ;;
esac
SH
  chmod 700 "$DIR"/*.sh
}

# Her gece yedek, gece güncellemesi, saatlik sürüm denetimi ve panelden gelen güncelleme isteği
write_cron() {
  cat >/etc/cron.d/okul-pano <<CRON
# Okul Pano (kurulum.sh tarafından yazıldı)
30 3 * * * root $DIR/yedekle.sh >>/var/log/okul-pano-yedek.log 2>&1
45 3 * * * root $DIR/oto-guncelle.sh gece >>/var/log/okul-pano-guncelleme.log 2>&1
7 * * * * root $DIR/oto-guncelle.sh kontrol >>/var/log/okul-pano-guncelleme.log 2>&1
* * * * * root $DIR/oto-guncelle.sh istek >>/var/log/okul-pano-guncelleme.log 2>&1
CRON
  mkdir -p "$DIR/durum" && chown 1000:1000 "$DIR/durum"
}

# ---------------------------------------------------------------------------

mkdir -p "$DIR/yedekler"
cd "$DIR"

if [ -f "$DIR/.env" ]; then
  say "Kurulum zaten var: uygulama güncelleniyor"
  install_docker
  write_files
  write_cron
  ./guncelle.sh
  ./oto-guncelle.sh kontrol || true
  say "Otomatik güncelleme açık: her gece 03.45 (panelden de güncellenebilir)"
  exit 0
fi

echo
echo "Okul Pano kurulumu · birkaç soru:"
ask DOMAIN "Alan adı (DNS kaydı bu sunucunun IP adresini göstermeli; ör. pano.sirketiniz.com)"
ask ADMIN_EMAIL "Platform yöneticisi e-postası"
ask ADMIN_PASSWORD "Platform yöneticisi şifresi (en az 12 karakter)" "" gizli
[ ${#ADMIN_PASSWORD} -ge 12 ] || die "Şifre en az 12 karakter olmalı."
case "$ADMIN_PASSWORD" in *"'"* | *'"'* | *'$'* | *'\'*) die "Şifrede ' \" \$ ve \\ karakterleri kullanılamaz." ;; esac
ask SEED_DEMO "Tanıtım için örnek okul da kurulsun mu? (evet/hayir)" hayir
case "$SEED_DEMO" in e | E | evet | Evet | EVET | true) SEED_DEMO=true ;; *) SEED_DEMO=false ;; esac
# Örnek hesapların şifresi yöneticininkinden ayrıdır; kurulum sonunda bir kez yazılır
DEMO_PASSWORD=$(openssl rand -hex 8)

# Alan adı bu sunucuyu göstermiyorsa HTTPS sertifikası alınamaz: uyar (kurulum devam eder)
if [ "$DOMAIN" != localhost ]; then
  public_ip=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
  dns_ip=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1 {print $1}' || true)
  if [ -n "$public_ip" ] && [ "$dns_ip" != "$public_ip" ]; then
    warn "$DOMAIN şu an ${dns_ip:-hiçbir adresi} gösteriyor; bu sunucu $public_ip. DNS kaydı düzelince HTTPS kendiliğinden açılır."
  fi
fi

install_docker
add_swap
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then
  ufw allow 22/tcp >/dev/null && ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null
fi
get_image

say "Ayarlar yazılıyor"
umask 077
cat >"$DIR/.env" <<ENV
DOMAIN=$DOMAIN
OKULPANO_IMAGE=$IMAGE
OKULPANO_BRANCH=$BRANCH
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
SEED_SUPERADMIN_EMAIL=$ADMIN_EMAIL
SEED_SUPERADMIN_PASSWORD='$ADMIN_PASSWORD'
SEED_DEMO=$SEED_DEMO
SEED_DEMO_PASSWORD=$DEMO_PASSWORD
ENV
umask 022
write_files

say "Başlatılıyor"
docker compose up -d
say "Uygulamanın açılması bekleniyor"
wait_healthy

# İlk yönetici oluşturuldu: şifre artık sunucuda düz metin olarak durmasın (uygulama yeni ayarla yeniden açılır)
sed -i '/^SEED_SUPERADMIN_PASSWORD=/d;/^SEED_DEMO_PASSWORD=/d' "$DIR/.env"
docker compose up -d app >/dev/null 2>&1
wait_healthy
say "HTTPS bekleniyor"
wait_https

write_cron
"$DIR/oto-guncelle.sh" kontrol || true
"$DIR/yedekle.sh" >/dev/null && say "İlk yedek alındı ($DIR/yedekler)"

say "Kurulum tamam"
cat <<DONE

  Yönetim paneli : https://$DOMAIN/admin/
  Pano (TV)      : https://$DOMAIN/display/
  Mobil (web)    : https://$DOMAIN/app/
  Android uygulamada sunucu adresi: https://$DOMAIN

  Giriş: $ADMIN_EMAIL ve belirlediğiniz şifre
$(if [ "$SEED_DEMO" = true ]; then echo "  Örnek okul: mudur@okulpano.local / ogretmen@okulpano.local (şifre: $DEMO_PASSWORD)"; fi)

  Yedekler  : $DIR/yedekler (her gece 03.30, son 14 gün)
  Güncelleme: kendiliğinden her gece 03.45 ya da panelden (Genel Bakış › Durum › Sunucu)
              elle: sudo $DIR/guncelle.sh · kapatmak için .env'e OTO_GUNCELLEME=hayir
  Geri yükle: sudo $DIR/geri-yukle.sh $DIR/yedekler/<dosya>.dump

DONE
