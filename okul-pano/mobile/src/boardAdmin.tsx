import { errorText } from '@okulpano/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from './api.ts';
import { useAuth, useSchoolPath } from './auth.tsx';
import type { BoardRow } from './boards.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { Button, confirm, Field, T } from './ui.tsx';

/*
 * Tahta penceresinin yönetim bölümü: düzenle (idare), atölye ayarı (meslek öğretmeni), programı kaldır (idare;
 * uzaktan ya da internet yoksa kaldırma koduyla). Kaldırma en ağır işlem: tahtanın adı yazılır ve basılı tutulur.
 */
export function BoardAdmin({ board, admin, onRemoved }: { board: BoardRow; admin: boolean; onRemoved: () => void }) {
  const { school } = useAuth();
  const base = useSchoolPath('boards');
  const opts = useQuery({ queryKey: [school?.id, 'boards', 'options'], queryFn: () => api<{ canManage: boolean; canEditRoom: boolean }>(`${base}/options`) });
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState<{ code: string; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = opts.data?.canManage ?? false;
  const canRoom = board.kind === 'workshop' && (opts.data?.canEditRoom ?? false);

  const remove = async () => {
    if (!(await confirm({ title: `${board.name}: program kaldırılsın mı?`, message: 'Kilit kalkar, tahta eski hâline döner ve listeden silinir. Tahta kapalıysa açılınca kaldırır.', tone: 'danger', hold: true, holdLabel: 'Kaldırmak için basılı tutun' }))) return;
    setBusy(true);
    setError(null);
    try {
      await api(`${base}/${board.id}/remove`, { method: 'POST', body: {} });
      onRemoved();
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    } finally {
      setBusy(false);
    }
  };

  const removeCode = async () => {
    setError(null);
    try {
      const r = await api<{ code: string }>(`${base}/${board.id}/remove-code`, { method: 'POST', body: {} });
      setCode({ code: r.code, at: Date.now() });
    } catch (e) {
      setError(errorText(e, 'Olmadı'));
    }
  };

  if (!canManage && !canRoom && !admin) return null;
  return (
    <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 }}>
      {canManage && (
        <Button variant="secondary" icon="create-outline" onPress={() => router.push(`/tahta/bagla?id=${board.id}`)}>
          {board.needsSetup ? 'Sınıfını ve katını seç' : 'Düzenle'}
        </Button>
      )}
      {!canManage && canRoom && (
        <Button variant="secondary" icon="create-outline" onPress={() => router.push(`/tahta/bagla?id=${board.id}&oda=1`)}>
          Atölye ayarı
        </Button>
      )}
      {admin && (
        <>
          <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.ink, marginTop: 4 }}>Programı tahtadan kaldır</Text>
          <Field label={`Onaylamak için "${board.name}" yazın`} value={typed} onChangeText={setTyped} autoCapitalize="none" />
          <Button variant="delete" loading={busy} disabled={typed.trim().toLocaleUpperCase('tr-TR') !== board.name.trim().toLocaleUpperCase('tr-TR') || busy} onPress={() => void remove()}>
            Programı kaldır
          </Button>
          <Button variant="secondary" icon="key-outline" onPress={() => void removeCode()}>
            İnternet yoksa: kaldırma kodu
          </Button>
          {code && (
            <View style={{ backgroundColor: colors.dangerSoft, borderRadius: 14, padding: 12, gap: 4, alignItems: 'center' }}>
              <Text style={{ fontSize: 30, fontWeight: '800', letterSpacing: 6, color: colors.ink }}>{code.code}</Text>
              <T size={font.sm} color={colors.muted} style={{ textAlign: 'center' }}>
                Tahtada "İnternet yoksa: kod gir"e dokunup yazın; program kendini kaldırır. Kod 30 saniye geçerlidir.
              </T>
            </View>
          )}
        </>
      )}
      {error && (
        <T size={font.md} color={colors.danger}>
          {error}
        </T>
      )}
    </View>
  );
}
