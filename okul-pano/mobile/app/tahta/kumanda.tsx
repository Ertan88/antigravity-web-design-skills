import { errorText } from '@okulpano/shared';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { PanResponder, Pressable, View } from 'react-native';
import { api } from '../../src/api.ts';
import { useSchoolPath } from '../../src/auth.tsx';
import { useBoards } from '../../src/boards.tsx';
import { Text, TextInput } from '../../src/text.tsx';
import { colors, radius } from '../../src/theme.ts';
import { Button, Icon, Screen, T, type IconName } from '../../src/ui.tsx';

/*
 * Telefon kumandası (tasarım C): sunum tuşları, fare alanı (parmakla kaydır, dokun = tıkla, basılı tut = sağ tık)
 * ve klavye. Komutlar sunucu üzerinden tahtaya anında gider; tahta açıkken çalışır.
 */

type Cmd =
  | { kind: 'key'; key: 'next' | 'prev' | 'black' | 'fullscreen' | 'escape' | 'enter' | 'backspace' }
  | { kind: 'move'; dx: number; dy: number }
  | { kind: 'click'; button: 'left' | 'right' }
  | { kind: 'scroll'; dy: number }
  | { kind: 'text'; text: string };

/** Fare hızı: telefon parmak hareketi → tahta pikseli */
const SPEED = 2.2;

function KeyButton({ icon, label, onPress, wide }: { icon: IconName; label: string; onPress: () => void; wide?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ flex: wide ? 2 : 1, minHeight: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: pressed ? colors.primarySoft : colors.card, borderWidth: 1, borderColor: colors.border })}
    >
      <Icon name={icon} size={22} />
      <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.ink }}>{label}</Text>
    </Pressable>
  );
}

export default function TahtaKumanda() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBoards({ refetchInterval: 15_000 });
  const b = q.data?.find((x) => x.id === id);
  const base = useSchoolPath('boards');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pending = useRef({ dx: 0, dy: 0 });
  const moved = useRef(0);

  const send = async (cmd: Cmd) => {
    if (!b) return;
    try {
      await api(`${base}/${b.id}/remote`, { method: 'POST', body: cmd });
      setError(null);
    } catch (e) {
      setError(errorText(e, 'Gönderilemedi'));
    }
  };

  // PanResponder bir kez kurulur: güncel gönderim işlevi ref üstünden çağrılır
  const sendRef = useRef(send);
  sendRef.current = send;

  // Fare hareketleri biriktirilip 80 ms'de bir gönderilir (sunucuyu yormadan akıcı)
  useEffect(() => {
    const t = setInterval(() => {
      const { dx, dy } = pending.current;
      if (dx || dy) {
        pending.current = { dx: 0, dy: 0 };
        void sendRef.current({ kind: 'move', dx: Math.max(-400, Math.min(400, Math.round(dx))), dy: Math.max(-400, Math.min(400, Math.round(dy))) });
      }
    }, 80);
    return () => clearInterval(t);
  }, []);

  const last = useRef({ x: 0, y: 0 });
  const downAt = useRef(0);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        last.current = { x: 0, y: 0 };
        moved.current = 0;
        downAt.current = Date.now();
      },
      onPanResponderMove: (_e, g) => {
        const dx = g.dx - last.current.x;
        const dy = g.dy - last.current.y;
        last.current = { x: g.dx, y: g.dy };
        moved.current += Math.abs(dx) + Math.abs(dy);
        pending.current = { dx: pending.current.dx + dx * SPEED, dy: pending.current.dy + dy * SPEED };
      },
      onPanResponderRelease: () => {
        // Kaydırmadan dokunma: tıklama; uzun basma: sağ tık
        if (moved.current < 8) void sendRef.current({ kind: 'click', button: Date.now() - downAt.current > 600 ? 'right' : 'left' });
      },
    }),
  ).current;

  const open = Boolean(b?.unlocked);
  return (
    <Screen back title="Kumanda" subtitle={b?.name}>
      {!open && (
        <T size={13} color={colors.warning} weight="700">
          Tahta açık değil. Kumanda tahta açıkken çalışır.
        </T>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <KeyButton icon="chevron-back" label="Geri" onPress={() => void send({ kind: 'key', key: 'prev' })} wide />
        <KeyButton icon="chevron-forward" label="İleri" onPress={() => void send({ kind: 'key', key: 'next' })} wide />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <KeyButton icon="play-circle-outline" label="Sunumu başlat" onPress={() => void send({ kind: 'key', key: 'fullscreen' })} />
        <KeyButton icon="moon-outline" label="Karart" onPress={() => void send({ kind: 'key', key: 'black' })} />
        <KeyButton icon="close" label="Çık" onPress={() => void send({ kind: 'key', key: 'escape' })} />
      </View>
      <View
        {...pan.panHandlers}
        accessibilityLabel="Fare alanı: parmakla kaydırın, dokununca tıklar, basılı tutunca sağ tık"
        style={{ height: 230, borderRadius: radius.lg, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border }}
      >
        <Icon name="hand-left-outline" size={26} color={colors.faint} />
        <T size={12.5} color={colors.faint} style={{ textAlign: 'center', marginTop: 6 }}>
          Fare alanı: kaydırın, dokunun (tıkla), basılı tutun (sağ tık)
        </T>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <KeyButton icon="arrow-up" label="Yukarı" onPress={() => void send({ kind: 'scroll', dy: -3 })} />
        <KeyButton icon="arrow-down" label="Aşağı" onPress={() => void send({ kind: 'scroll', dy: 3 })} />
      </View>
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: '800', color: colors.muted }}>Klavye</Text>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Yazın, Gönder'e dokunun"
          placeholderTextColor={colors.subtle}
          maxLength={500}
          onSubmitEditing={() => {
            if (text.trim()) void send({ kind: 'text', text });
            setText('');
          }}
          style={{ height: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 14, fontSize: 15, color: colors.ink, backgroundColor: colors.card }}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button variant="secondary" onPress={() => void send({ kind: 'key', key: 'backspace' })} style={{ flex: 1 }}>
            Sil
          </Button>
          <Button variant="secondary" onPress={() => void send({ kind: 'key', key: 'enter' })} style={{ flex: 1 }}>
            Enter
          </Button>
          <Button
            icon="keyboard-outline"
            disabled={!text.trim()}
            onPress={() => {
              void send({ kind: 'text', text });
              setText('');
            }}
            style={{ flex: 1 }}
          >
            Gönder
          </Button>
        </View>
      </View>
      {error && (
        <T size={13} color={colors.danger}>
          {error}
        </T>
      )}
    </Screen>
  );
}
