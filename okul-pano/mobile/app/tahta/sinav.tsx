import { router, useLocalSearchParams } from 'expo-router';
import { ExamPanel, useBoards } from '../../src/boards.tsx';
import { Loading, Screen } from '../../src/ui.tsx';

/** Sınav sayacı (tahta kontrolünden) */
export default function TahtaSinav() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards();
  const b = q.data?.find((x) => x.id === id);
  return (
    <Screen back title="Sınav sayacı" subtitle={b?.name}>
      {!b ? <Loading /> : <ExamPanel boardId={b.id} boardName={b.name} onClose={() => router.back()} />}
    </Screen>
  );
}
