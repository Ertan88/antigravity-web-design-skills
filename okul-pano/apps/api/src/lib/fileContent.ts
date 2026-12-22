/*
 * Tahtaya giden ve tahtadan gelen dosyalarda içerik denetimi: uzantı değiştirilerek (ör. "odev.pdf" adlı program)
 * izinsiz dosya gönderilemesin. Türün kendi imzasına bakılır; imzası olmayan türlerde (txt, eski Office) çalıştırılabilir
 * dosya reddedilir. Belgenin içindeki makrolar denetlenmez.
 */

const starts = (b: Buffer, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

const isZip = (b: Buffer) => starts(b, 0x50, 0x4b, 0x03, 0x04);
/** Eski Office belgesi (OLE) */
const isOle = (b: Buffer) => starts(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const isPdf = (b: Buffer) => ascii(b, 0, 1024).includes('%PDF-');
const isImage = (b: Buffer) =>
  starts(b, 0x89, 0x50, 0x4e, 0x47) || starts(b, 0xff, 0xd8, 0xff) || ascii(b, 0, 4) === 'GIF8' || (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP');
const isMp4 = (b: Buffer) => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii(b, 4, 8));
const isAudio = (b: Buffer) =>
  ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) || ascii(b, 0, 4) === 'OggS' || (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE');
const isWebm = (b: Buffer) => starts(b, 0x1a, 0x45, 0xdf, 0xa3);

/** Windows ve Linux programı, macOS programı, betik ("#!"), .deb paketi, masaüstü kısayolu */
function isExecutable(b: Buffer): boolean {
  const text = ascii(b, 0, 64).replace(/^\u00ef\u00bb\u00bf/, '').trimStart();
  return (
    starts(b, 0x4d, 0x5a) ||
    starts(b, 0x7f, 0x45, 0x4c, 0x46) ||
    starts(b, 0xcf, 0xfa, 0xed, 0xfe) ||
    starts(b, 0xca, 0xfe, 0xba, 0xbe) ||
    text.startsWith('#!') ||
    text.startsWith('!<arch>') ||
    text.startsWith('[Desktop Entry]')
  );
}

/** Dosyanın içeriği adındaki uzantıyla uyuşuyor mu */
export function contentMatches(name: string, data: Buffer): boolean {
  switch (name.split('.').pop()?.toLowerCase()) {
    case 'pdf':
      return isPdf(data);
    // Telefonlar görseli başka görsel uzantısıyla kaydedebiliyor: herhangi bir izinli görsel yeter
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
      return isImage(data);
    case 'pptx':
    case 'ppsx':
    case 'docx':
    case 'xlsx':
      // Şifreyle korunan yeni Office belgesi OLE kabı içindedir
      return isZip(data) || isOle(data);
    case 'odp':
    case 'odt':
    case 'ods':
    case 'ubz':
      return isZip(data);
    case 'mp4':
    case 'mov':
      return isMp4(data);
    case 'webm':
      return isWebm(data);
    case 'mp3':
    case 'm4a':
    case 'ogg':
    case 'wav':
      return isAudio(data) || isMp4(data);
    // Eski Office uzantısıyla RTF ve HTML tablo da kaydedilir; düz metnin imzası yoktur
    default:
      return !isExecutable(data);
  }
}

export const CONTENT_MISMATCH = 'Dosyanın içeriği adındaki türle uyuşmuyor. Dosyayı açıp yeniden kaydedin, sonra tekrar deneyin.';
