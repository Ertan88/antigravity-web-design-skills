#!/bin/sh
# Paket derleme: ./build-deb.sh <sunucu adresi> [genel anahtar dosyası]
# Çıktı: dist/okulyayin-tahta_<sürüm>_all.deb
set -eu
cd "$(dirname "$0")"
SERVER="${1:?sunucu adresi gerekli, ör. https://okulyayin.example}"
PUBKEY="${2:-}"
VERSION=$(python3 -c 'import okulyayin_tahta as m; print(m.VERSION)')
ROOT=$(mktemp -d)
cp -r paket/. "$ROOT/"
mkdir -p "$ROOT/opt/okulyayin-tahta/okulyayin_tahta" "$ROOT/usr/share/okulyayin-tahta" "$ROOT/usr/share/doc/okulyayin-tahta"
cp okulyayin_tahta/*.py "$ROOT/opt/okulyayin-tahta/okulyayin_tahta/"
sed -i "s|@@SERVER@@|$SERVER|" "$ROOT/opt/okulyayin-tahta/okulyayin_tahta/service.py" "$ROOT/etc/okulyayin-tahta/config.json"
sed -i "s|@@VERSION@@|$VERSION|" "$ROOT/DEBIAN/control"
[ -n "$PUBKEY" ] && cp "$PUBKEY" "$ROOT/usr/share/okulyayin-tahta/okulyayin-tahta.gpg"
cp ../docs/tahta-kilidi.md "$ROOT/usr/share/doc/okulyayin-tahta/"
find "$ROOT" -type d -exec chmod 755 {} +
find "$ROOT/opt" "$ROOT/etc" "$ROOT/lib" "$ROOT/usr/share" -type f -exec chmod 644 {} +
mkdir -p dist
dpkg-deb --root-owner-group --build "$ROOT" "dist/okulyayin-tahta_${VERSION}_all.deb"
rm -rf "$ROOT"
echo "dist/okulyayin-tahta_${VERSION}_all.deb"
