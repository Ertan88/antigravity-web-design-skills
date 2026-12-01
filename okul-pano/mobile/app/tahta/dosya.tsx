import { router, useLocalSearchParams } from 'expo-router';
import { FilePanel } from '../../src/boardFiles.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Loading, Screen } from '../../src/ui.tsx';

/** Tahtaya dosya gönder (tahta kontrolünden) */
export default function TahtaDosya() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards();
  const b = q.data?.find((x) => x.id === id);
  return (
    <Screen back title="Dosya gönder" subtitle={b?.name}>
      {!b ? <Loading /> : <FilePanel boardId={b.id} boardName={b.name} onClose={() => router.back()} />}
    </Screen>
  );
}
