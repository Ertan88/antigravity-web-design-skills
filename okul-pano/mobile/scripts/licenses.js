/**
 * Açık kaynak lisansları (Menü › Yardım ve destek): uygulamanın doğrudan bağımlılıklarının adı, sürümü ve lisansı.
 * Bağımlılık değişince çalıştırılır: node scripts/licenses.js
 */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const find = (name) => {
  for (const base of [path.join(root, 'node_modules'), path.join(root, '..', 'node_modules')]) {
    const f = path.join(base, name, 'package.json');
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  return null;
};
const out = Object.keys(pkg.dependencies)
  .filter((n) => !n.startsWith('@okulpano/'))
  .sort()
  .map((name) => {
    const p = find(name);
    const license = p ? (typeof p.license === 'string' ? p.license : p.license?.type ?? (p.licenses || []).map((l) => l.type).join(', ')) : '';
    return { name, version: p?.version ?? '', license: license || 'Belirtilmemiş' };
  });
fs.writeFileSync(path.join(root, 'src', 'licenses.json'), JSON.stringify(out, null, 1) + '\n');
console.log(out.length, 'paket');
