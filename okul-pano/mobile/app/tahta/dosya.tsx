import { router, useLocalSearchParams } from 'expo-router';
import { SendPanel } from '../../src/boardLink.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Loading, Screen } from '../../src/ui.tsx';

/** Tahtaya gönder (tahta kontrolünden): dosya ya da site bağlantısı */
export default function TahtaGonder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards();
  const b = q.data?.find((x) => x.id === id);
  return (
    <Screen back title="Gönder" subtitle={b?.name}>
      {!b ? <Loading /> : <SendPanel boardId={b.id} boardName={b.name} onClose={() => router.back()} />}
    </Screen>
  );
}
