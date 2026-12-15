import { describe, expect, it } from 'vitest';
import { issueRecipientsFor, responsibleFor } from './responsibilities.ts';

const managers = ['mudur', 'yrd1', 'yrd2'];

describe('görev dağılımı', () => {
  it('seçim yoksa yetkisi olan herkes, seçilen yetkisini yitirdiyse yine herkes', () => {
    expect(responsibleFor([], managers)).toEqual(managers);
    expect(responsibleFor(['yrd1'], managers)).toEqual(['yrd1']);
    expect(responsibleFor(['eski'], managers)).toEqual(managers);
  });

  it('okul sorunu: kategori idarecisi genel listede olmasa da alır', () => {
    expect(issueRecipientsFor('yrd2', ['yrd1'], managers)).toEqual(['yrd2']);
  });

  it('okul sorunu: idarecisi seçilmeyen kategori listeye, liste boşsa bütün idarecilere gider', () => {
    expect(issueRecipientsFor(undefined, ['yrd1'], managers)).toEqual(['yrd1']);
    expect(issueRecipientsFor(undefined, [], managers)).toEqual(managers);
  });

  it('okul sorunu: idareci artık yönetimde değilse listeye düşer; ek sorumlular her durumda alır', () => {
    expect(issueRecipientsFor('ogretmen', ['yrd1'], managers, ['bilisim'])).toEqual(['yrd1', 'bilisim']);
    expect(issueRecipientsFor('yrd1', [], managers, ['yrd1', 'bilisim'])).toEqual(['yrd1', 'bilisim']);
  });
});
