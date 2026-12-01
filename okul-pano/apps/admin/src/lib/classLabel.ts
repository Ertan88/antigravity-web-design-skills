import { classDisplayName, mainClassProgram, parseClassName } from '@okulpano/shared';

/*
 * Sınıf adı kuralı (KURALLAR.md 3.6): okulda en çok sınıfı olan programın öneki yazılmaz ("AMP 11-B" → "11-B"),
 * diğer programlar ayırt edilsin diye önekiyle kalır ("ATP 11-B"). Ana program okulun sınıflarından çıkar; sınıflar
 * yüklenene kadar MEB'in Anadolu Meslek Programı öneki (AMP) varsayılır. Ders programı ve Sınıflar sayfalarında tam ad.
 */
let mainProgram: string | null | undefined;
export const setClassNames = (names: readonly string[]) => {
  mainProgram = mainClassProgram(names);
};
export const classLabel = (name: string | null | undefined): string => {
  if (!name) return '';
  return mainProgram === undefined ? name.replace(/^AMP\s+/i, '') : classDisplayName(name, mainProgram);
};
/** Düzey başlığı: "9. Sınıf"; ana program dışındakiler önekiyle ("ATP 10. Sınıf") */
export const gradeLabel = (name: string) => {
  const p = parseClassName(name);
  if (!p) return 'Diğer';
  const other = p.program && (mainProgram === undefined ? p.program !== 'AMP' : p.program !== mainProgram);
  return `${other ? `${p.program} ` : ''}${p.grade}. Sınıf`;
};
