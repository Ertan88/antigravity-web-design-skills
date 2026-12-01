import { Redirect } from 'expo-router';
import { useBoards } from '../../src/boards.tsx';
import { Loading, Screen } from '../../src/ui.tsx';

/** Bugün'deki "Tahta" düğmesi: öğretmenin açtığı tahta varsa onun kontrolü, yoksa karekod okutma */
export default function TahtaBenim() {
  const q = useBoards();
  if (q.isLoading) return <Screen back title="Tahta">{<Loading />}</Screen>;
  const mine = q.data?.find((b) => b.mine);
  return <Redirect href={mine ? `/tahta/${mine.id}` : '/tahta/okut'} />;
}
