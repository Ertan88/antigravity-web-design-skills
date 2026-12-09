/**
 * Ses denemesinin kaydı (WAV, 22 050 Hz, tek kanal, 16 bit): iki notalı yumuşak uyarı sesi üç kez. Tahtanın kendi
 * uyarı sesiyle aynıdır (tahta/okulyayin_tahta/ui.py beep_file). Bir kez üretilir.
 */
let cached: Buffer | null = null;

export function beepWav(): Buffer {
  if (cached) return cached;
  const rate = 22050;
  const samples: number[] = [];
  const tone = (freq: number, ms: number) => {
    const n = Math.floor((rate * ms) / 1000);
    const fade = Math.floor(rate * 0.02);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / fade, (n - i) / fade);
      samples.push(Math.round(0.32 * 32767 * env * Math.sin((2 * Math.PI * freq * i) / rate)));
    }
  };
  const gap = (ms: number) => {
    for (let i = Math.floor((rate * ms) / 1000); i > 0; i--) samples.push(0);
  };
  for (let r = 0; r < 3; r++) {
    tone(880, 200);
    gap(110);
    tone(660, 320);
    gap(370);
  }
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(v, i * 2));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  cached = Buffer.concat([head, data]);
  return cached;
}
