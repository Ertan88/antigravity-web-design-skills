import { describe, expect, it } from 'vitest';
import { boardFileName, uploadedBoardFileName } from '../src/lib/boards.ts';

describe('tahtaya gönderilen dosyanın adı', () => {
  it('Türkçe karakterler ve boşluklar korunur', () => {
    expect(boardFileName('Üslü sayılar ödevi.pdf')).toMatchObject({ name: 'Üslü sayılar ödevi.pdf' });
  });

  it('adres biçiminde gelen ad çözülür, fazla boşluk teke iner', () => {
    expect(boardFileName('Ders%20notu%20%C3%A7%C4%B1kt%C4%B1.pdf')).toMatchObject({ name: 'Ders notu çıktı.pdf' });
    expect(boardFileName('Ders   notu.pdf')).toMatchObject({ name: 'Ders notu.pdf' });
    // Çözülemeyen yüzde işareti olduğu gibi kalır
    expect(boardFileName('%100 başarı.pdf')).toMatchObject({ name: '%100 başarı.pdf' });
  });

  it('ayrık yazılmış harfler (iPhone) birleşik yazılır', () => {
    expect(boardFileName('Ödev.pdf')!.name).toBe('Ödev.pdf');
  });

  it('metin alanındaki ad dosya başlığındaki bozuk addan önce gelir', () => {
    const file = { filename: 'Ã\u009cslÃ¼.pdf', fields: { name: { type: 'field', value: 'Üslü sayılar.pdf' } } };
    expect(uploadedBoardFileName(file)).toMatchObject({ name: 'Üslü sayılar.pdf' });
    expect(uploadedBoardFileName({ filename: 'Kitap.pdf', fields: {} })).toMatchObject({ name: 'Kitap.pdf' });
    // Metin alanındaki ad geçersizse dosyanın kendi adı kullanılır
    expect(uploadedBoardFileName({ filename: 'Kitap.pdf', fields: { name: { type: 'field', value: 'betik.sh' } } })).toMatchObject({ name: 'Kitap.pdf' });
    // Uzantısız ad (Android İndirilenler): uzantı türden bulunur; izinsiz uzantılı ad türüne bakılmadan reddedilir
    expect(uploadedBoardFileName({ filename: 'document:1234', mimetype: 'application/pdf', fields: {} })).toMatchObject({ name: 'document-1234.pdf', type: 'application/pdf' });
    expect(uploadedBoardFileName({ filename: 'x', mimetype: 'image/jpeg', fields: { name: { type: 'field', value: 'Deney şeması' } } })).toMatchObject({ name: 'Deney şeması.jpg' });
    expect(uploadedBoardFileName({ filename: 'betik.sh', mimetype: 'application/pdf', fields: {} })).toBeNull();
    expect(uploadedBoardFileName({ filename: 'document:1', mimetype: 'application/x-sh', fields: {} })).toBeNull();
  });
});
