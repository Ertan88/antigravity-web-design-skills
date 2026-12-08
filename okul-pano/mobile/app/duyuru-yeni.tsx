import { TimeField } from '../src/timePick.tsx';
import { galleryPermission } from '../src/gallery.ts';
import { ANNOUNCEMENT_KIND_LABELS, errorText } from '@okulpano/shared';
import { parseYouTubeUrl } from '@okulpano/shared/youtube';
import {
  ANNOUNCEMENT_TEMPLATES,
  designDateIso,
  designDateText,
  designFields,
  designTemplate,
  designTimeJoin,
  designTimeSplit,
  designTitle,
  type AnnouncementDesign,
  type DesignField,
} from '@okulpano/shared/designs';
import { autoSlideSeconds } from '@okulpano/shared/slideDuration';
import {
  DEFAULT_UNTIL,
  endOfDay,
  hasAdvancedPlan,
  PLAN_WEEKDAYS,
  planConflict,
  planSentence,
  planSpan,
  presetEnd,
  UNTIL_PRESETS,
  untilChoiceOf,
  type PlanSchedule,
  type UntilChoice,
} from '@okulpano/shared/announcementPlan';
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Platform, Pressable, ScrollView, View } from 'react-native';
import { api, uploadImage, type UploadProgress } from '../src/api.ts';
import { useAuth, useSchoolPath } from '../src/auth.tsx';
import { useAnnouncementDrafts, useAnnouncements, useScreens, useSchoolInfo, type Announcement, type AnnouncementDraft } from '../src/data.ts';
import { AnnouncementPreview } from '../src/preview.tsx';
import { Text } from '../src/text.tsx';
import { colors, dark, font, tiles, type TileTone } from '../src/theme.ts';
import { DateField, DatePickSheet } from '../src/datePick.tsx';
import { openChoice } from '../src/confirm.tsx';
import { Button, Card, Chip, Field, Icon, Screen, SectionTitle, T, UploadBar, type IconName } from '../src/ui.tsx';

type Kind = 'design' | 'image' | 'text' | 'video';
const EMPTY_SCHEDULE: PlanSchedule = { days: [], from: null, to: null, phase: 'any' };

/*
 * Adım adım duyuru (tasarım A): Tür → İçerik → Nerede ve ne zaman → Kontrol ve gönder. Üstte ilerleme çubuğu ve
 * "Adım 2/4", altta sabit "Devam". Ekrandan yarıda çıkılırsa (bir şey yazıldıysa) duyuru taslak olarak saklanır;
 * Duyurular › Taslaklar'dan kaldığı adımdan devam edilir. Okulda onay açıksa ve kişinin onay yetkisi yoksa son düğme
 * "Onaya gönder" olur.
 */

const STEPS = ['Tür', 'İçerik', 'Nerede ve ne zaman', 'Kontrol ve gönder'] as const;
/** Simge kutusu tema renkleriyle: açık temada açık pastel, koyu temada koyu zemin ve açık simge */
const KINDS: { value: Kind; label: string; text: string; icon: IconName; soft: 'successSoft' | 'infoSoft' | 'goldSoft' | 'dangerSoft'; tone: TileTone }[] = [
  { value: 'design', label: ANNOUNCEMENT_KIND_LABELS.design, text: 'Doldurup gönderin', icon: 'albums-outline', soft: 'successSoft', tone: 'mint' },
  { value: 'image', label: ANNOUNCEMENT_KIND_LABELS.image, text: 'Fotoğraf ya da afiş', icon: 'image-outline', soft: 'infoSoft', tone: 'sky' },
  { value: 'text', label: ANNOUNCEMENT_KIND_LABELS.text, text: 'Başlık ve kısa yazı', icon: 'text', soft: 'goldSoft', tone: 'sun' },
  { value: 'video', label: ANNOUNCEMENT_KIND_LABELS.video, text: 'Video bağlantısı', icon: 'play', soft: 'dangerSoft', tone: 'rose' },
];
const dayText = (d: Date) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' }).format(d);

interface State {
  kind: Kind;
  templateId: string;
  fields: Record<string, string>;
  title: string;
  body: string;
  imageUrl: string | null;
  youtubeUrl: string;
  screenIds: string[];
  /** Yayın planı (web paneliyle aynı): ne zamana kadar, başlangıç, günler, saatler, zil durumu */
  until: UntilChoice;
  endDate: Date | null;
  startDate: Date | null;
  schedule: PlanSchedule;
  /** Panoda ekranda kalma süresi (sn); boşsa metnin uzunluğuna göre otomatik */
  duration: number | null;
}

const hasContent = (s: State) => Boolean(s.title.trim() || s.body.trim() || s.imageUrl || s.youtubeUrl.trim() || Object.values(s.fields).some((v) => v?.trim()));

const pad = (n: number) => String(n).padStart(2, '0');
/** Web panelinin tarih kutusu biçimi (taslaklar ortak) */
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Taslak web paneliyle aynı biçimde saklanır (oradan da devam edilebilir) */
function toDraftData(s: State): AnnouncementDraft['data'] {
  const t = designTemplate(s.templateId);
  return {
    kind: s.kind,
    design: { template: t.id, palette: t.palette, fields: s.fields },
    title: s.title,
    body: s.body,
    imageUrl: s.imageUrl,
    youtubeUrl: s.youtubeUrl,
    screenIds: s.screenIds,
    schedule: s.schedule,
    startsAt: s.startDate ? localInput(s.startDate) : '',
    endsAt: s.endDate ? localInput(s.endDate) : '',
    until: s.until,
    durationSec: s.duration ? String(s.duration) : '',
  };
}

export default function DuyuruYeni() {
  const { school, can } = useAuth();
  const qc = useQueryClient();
  const path = useSchoolPath('announcements');
  const draftsPath = useSchoolPath('announcement-drafts');
  // taslak: taslaktan devam; duzenle: var olan duyuru (özet adımından açılır); kopya: benzerini oluştur
  const { taslak, duzenle, kopya } = useLocalSearchParams<{ taslak?: string; duzenle?: string; kopya?: string }>();
  const drafts = useAnnouncementDrafts(Boolean(taslak));
  const announcements = useAnnouncements();
  const [editing, setEditing] = useState<Announcement | null>(null);
  const info = useSchoolInfo();
  const screens = useScreens();
  const [step, setStep] = useState(0);
  // Taslak, ulaşılan en ileri adımdan açılır (geri gelinip çıkılsa da)
  const [furthest, setFurthest] = useState(0);
  useEffect(() => setFurthest((f) => Math.max(f, step)), [step]);
  const [kind, setKind] = useState<Kind>('design');
  const [templateId, setTemplateId] = useState(ANNOUNCEMENT_TEMPLATES[0]!.id);
  // Web panelinde seçilmiş renk (düzenleme ve benzerini oluşturmada korunur; şablon değişince şablonun rengi gelir)
  const [palette, setPalette] = useState<AnnouncementDesign['palette'] | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [screenIds, setScreenIds] = useState<string[]>([]);
  // Nerede gösterilsin: panolar ve/veya akıllı tahtaların kilit ekranı (en az biri)
  const [onScreens, setOnScreens] = useState(true);
  // "Seçtiğim panolar": belirli panolar seçili ya da (yalnızca tahtada gösterilen eski duyuru) hiçbir pano yok
  const [pickingScreens, setPickingScreens] = useState(false);
  const [onBoards, setOnBoards] = useState(true);
  // Ne zamana kadar: varsayılan 1 hafta (web paneliyle aynı)
  const [until, setUntil] = useState<UntilChoice>(DEFAULT_UNTIL);
  const [endDate, setEndDate] = useState<Date | null>(() => presetEnd(7));
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [schedule, setSchedule] = useState<PlanSchedule>(EMPTY_SCHEDULE);
  const [advanced, setAdvanced] = useState(false);
  // Cumartesi ve pazar varsayılan gizli (çoğu okulda ders yok); hafta sonu kursu olan okul "+ Hafta sonu" ile açar
  const [weekendOpen, setWeekendOpen] = useState(false);
  const [picking, setPicking] = useState<'end' | 'start' | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  // Çıkış sorusu için: taslağın açıldığı hâli (değişiklikleri atınca geri yazılır) ve karşılaştırma noktası
  const originalDraft = useRef<{ step: number; data: AnnouncementDraft['data'] } | null>(null);
  const captureBaseline = useRef(false);
  const baseline = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Taslaktan devam: bir kez doldurulur, kaldığı adımdan açılır
  const loaded = useRef(false);
  useEffect(() => {
    if (!taslak || loaded.current || !drafts.data) return;
    loaded.current = true;
    const d = drafts.data.find((x) => x.id === taslak);
    if (!d) return;
    const x = d.data;
    setDraftId(d.id);
    originalDraft.current = { step: d.step, data: d.data };
    captureBaseline.current = true;
    if (x.kind) setKind(x.kind);
    if (x.design?.template) setTemplateId(designTemplate(x.design.template).id);
    if (x.design?.palette) setPalette(x.design.palette as AnnouncementDesign['palette']);
    setFields(x.design?.fields ?? {});
    setTitle(x.title ?? '');
    setBody(x.body ?? '');
    setImageUrl(x.imageUrl ?? null);
    setYoutubeUrl(x.youtubeUrl ?? '');
    setScreenIds(x.screenIds ?? []);
    setPickingScreens((x.screenIds ?? []).length > 0);
    const sch = x.schedule ?? EMPTY_SCHEDULE;
    setSchedule(sch);
    // Hazır süre taslağın açıldığı güne göre yeniden hesaplanır; elle tarih olduğu gibi kalır
    const preset = UNTIL_PRESETS.find((p) => p.key === x.until);
    const end = preset ? presetEnd(preset.days) : x.until === 'none' ? null : x.endsAt ? new Date(x.endsAt) : presetEnd(7);
    setUntil(preset ? preset.key : x.until === 'none' ? 'none' : end ? untilChoiceOf(end) : DEFAULT_UNTIL);
    setEndDate(end);
    const start = x.startsAt ? new Date(x.startsAt) : null;
    setStartDate(start);
    setAdvanced(hasAdvancedPlan(start, sch));
    setDuration(x.durationSec ? Number(x.durationSec) || null : null);
    setStep(Math.min(3, Math.max(0, d.step)));
  }, [taslak, drafts.data]);

  // Düzenleme ya da benzerini oluşturma: duyurunun içeriği bir kez doldurulur
  const loadedSrc = useRef(false);
  useEffect(() => {
    const id = duzenle ?? kopya;
    if (!id || loadedSrc.current || !announcements.data) return;
    loadedSrc.current = true;
    const a = announcements.data.find((x) => x.id === id);
    if (!a) return;
    setKind(a.kind);
    if (a.design?.template) setTemplateId(designTemplate(a.design.template).id);
    if (a.design?.palette) setPalette(a.design.palette);
    setFields(a.design?.fields ?? {});
    setTitle(a.kind === 'design' ? '' : a.title);
    setBody(a.body ?? '');
    setImageUrl(a.imageUrl);
    setYoutubeUrl(a.youtubeUrl ?? '');
    setScreenIds(a.screenIds ?? []);
    setOnScreens(a.showOnScreens ?? true);
    setPickingScreens((a.screenIds ?? []).length > 0 || a.showOnScreens === false);
    setOnBoards(a.showOnBoards ?? true);
    setDuration(a.durationSec ?? null);
    // Yayın planı web panelinde ayarlanmış olabilir: hepsi olduğu gibi yüklenir (günler, saatler, başlangıç, bitiş)
    const sch = a.schedule ?? EMPTY_SCHEDULE;
    setSchedule(sch);
    if (duzenle) {
      captureBaseline.current = true;
      setEditing(a);
      const end = a.endsAt ? new Date(a.endsAt) : null;
      setEndDate(end);
      setUntil(untilChoiceOf(end));
      const start = a.startsAt ? new Date(a.startsAt) : null;
      setStartDate(start);
      setAdvanced(hasAdvancedPlan(start, sch));
      setStep(3);
    } else {
      setAdvanced(hasAdvancedPlan(null, sch));
      setStep(1);
    }
  }, [duzenle, kopya, announcements.data]);

  /*
   * Çıkış: kişi bilerek çıkarken (geri düğmesi, telefonun geri tuşu, kaydırma) sorulur:
   * - yeni duyuru: Taslak olarak kaydet / Sil ve çık / Yazmaya devam et (hiçbir şey yazılmadıysa sorulmaz);
   * - taslaktan devam (değişiklik varsa): Taslağı güncelle / Değişiklikleri at (taslak açıldığı hâline döner) /
   *   Taslağı sil / Yazmaya devam et;
   * - yayındaki duyurunun düzenlemesi (değişiklik varsa): Değişiklikleri at / Düzenlemeye devam et (taslak olmaz).
   * Uygulama arka plana atılırsa (telefon çaldı, başka uygulamaya geçildi; telefon uygulamayı sonra kapatabilir)
   * yazılanlar sessizce taslak olarak saklanır; geri dönülüp "Sil" seçilirse bu taslak da silinir.
   */
  const state: State = { kind, templateId, fields, title, body, imageUrl, youtubeUrl, screenIds, until, endDate, startDate, schedule, duration };
  // "beforeRemove": ekran yığından çıkmadan önce (geri düğmesi, telefonun geri tuşu, kaydırma) yakalanır
  type NavAction = { type: string; payload?: object };
  type BeforeRemove = { preventDefault: () => void; data: { action: NavAction } };
  const navigation = useNavigation() as unknown as { addListener: (type: 'beforeRemove', cb: (e: BeforeRemove) => void) => () => void; dispatch: (action: NavAction) => void };
  const latest = useRef({ state, step: furthest, draftId, draftsPath, schoolId: school?.id, editing: Boolean(duzenle), resumed: Boolean(taslak) });
  latest.current = { state, step: furthest, draftId, draftsPath, schoolId: school?.id, editing: Boolean(duzenle), resumed: Boolean(taslak) };
  const submitted = useRef(false);
  const decided = useRef(false);
  // Arka plana atılınca kaydedilen taslak: yeni duyuruda oluşturuldu mu, taslaktan devamda üzerine yazıldı mı
  const autoSaved = useRef(false);
  const draftRef = useRef<string | null>(null);
  draftRef.current = draftId ?? draftRef.current;
  useEffect(() => {
    if (!captureBaseline.current) return;
    captureBaseline.current = false;
    baseline.current = JSON.stringify(toDraftData(state));
  });
  const isDirty = () => {
    const l = latest.current;
    if (l.editing || l.resumed) return baseline.current != null && JSON.stringify(toDraftData(l.state)) !== baseline.current;
    return hasContent(l.state);
  };
  const refreshDrafts = () => qc.invalidateQueries({ queryKey: [latest.current.schoolId, 'announcement-drafts'] });
  const saveDraft = async (data: AnnouncementDraft['data'] = toDraftData(latest.current.state), step = latest.current.step) => {
    const l = latest.current;
    const id = draftRef.current;
    if (id) await api(`${l.draftsPath}/${id}`, { method: 'PUT', body: { step, data } });
    else {
      const row = await api<{ id: string }>(l.draftsPath, { method: 'POST', body: { step, data } });
      draftRef.current = row.id;
      setDraftId(row.id);
    }
    await refreshDrafts();
  };
  const deleteDraft = async () => {
    const id = draftRef.current;
    if (id) await api(`${latest.current.draftsPath}/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await refreshDrafts();
  };

  /** Bilerek çıkışta sorulur; true: çıkılabilir */
  const askExit = async (): Promise<boolean> => {
    const l = latest.current;
    if (!isDirty()) {
      // Değişiklik yok; arka planda kendiliğinden kaydedilmiş yeni bir taslak varsa o da kalkar
      if (!l.editing && !l.resumed && autoSaved.current) await deleteDraft();
      return true;
    }
    try {
      if (l.editing) {
        const c = await openChoice({
          title: 'Değişiklikler kaydedilmedi',
          message: 'Çıkarsanız duyuruda yaptığınız değişiklikler kaybolur.',
          tone: 'warning',
          cancelLabel: 'Düzenlemeye devam et',
          choices: [{ value: 'discard', label: 'Değişiklikleri at', kind: 'delete' }],
        });
        return c === 'discard';
      }
      if (l.resumed) {
        const c = await openChoice({
          title: 'Taslakta değişiklik var',
          message: '"Değişiklikleri at" taslağı açtığınız hâline bırakır; "Taslağı sil" taslağı tamamen kaldırır.',
          tone: 'neutral',
          icon: 'create-outline',
          cancelLabel: 'Yazmaya devam et',
          choices: [
            { value: 'save', label: 'Taslağı güncelle', kind: 'primary' },
            { value: 'discard', label: 'Değişiklikleri at', kind: 'secondary' },
            { value: 'remove', label: 'Taslağı sil', kind: 'delete' },
          ],
        });
        if (c === 'save') await saveDraft();
        else if (c === 'discard') {
          // Arka planda üzerine yazıldıysa taslak açıldığı hâline geri yazılır
          if (autoSaved.current && originalDraft.current) await saveDraft(originalDraft.current.data, originalDraft.current.step);
        } else if (c === 'remove') await deleteDraft();
        return c !== null;
      }
      const c = await openChoice({
        title: 'Duyuruyu taslak olarak saklayalım mı?',
        message: 'Taslaklar, Duyurular sayfasının üstünde durur; kaldığınız yerden devam edebilirsiniz.',
        tone: 'neutral',
        icon: 'create-outline',
        cancelLabel: 'Yazmaya devam et',
        choices: [
          { value: 'save', label: 'Taslak olarak kaydet', kind: 'primary' },
          { value: 'delete', label: 'Sil ve çık', kind: 'delete' },
        ],
      });
      if (c === 'save') await saveDraft();
      else if (c === 'delete' && autoSaved.current) await deleteDraft();
      return c !== null;
    } catch (err) {
      setError(errorText(err, 'Taslak kaydedilemedi'));
      return false;
    }
  };

  /** Ekrandan bilerek çıkış (başlıktaki geri düğmesi, telefonun geri tuşu): önce sorulur */
  const leave = async () => {
    if (!(await askExit())) return;
    decided.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  // Başka yollardan kapanma (uygulamada kaydırma, yönlendirme): yığından çıkmadan önce de sorulur
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (decided.current || submitted.current) return;
        e.preventDefault();
        void askExit().then((ok) => {
          if (!ok) return;
          decided.current = true;
          navigation.dispatch(e.data.action);
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigation],
  );

  // Telefonun geri tuşu ara adımlarda bir önceki adıma döner (başlıktaki geri düğmesi gibi); ilk adımda çıkış sorulur
  const stepRef = useRef(step);
  stepRef.current = step;
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stepRef.current > 0) setStep(stepRef.current - 1);
      else void leaveRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  // Uygulama arka plana atılınca sessiz taslak (yayındaki duyurunun düzenlemesi hariç)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'background' || decided.current || submitted.current || latest.current.editing || !isDirty()) return;
      autoSaved.current = true;
      void saveDraft().catch(() => undefined);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Web sürümü: sekme kapatılırken tarayıcının kendi uyarısı
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const warn = (e: BeforeUnloadEvent) => {
      if (decided.current || submitted.current || !isDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // Ekran soru sorulmadan kapanırsa (oturum kapandı, bildirimden başka sayfaya geçildi) yazılanlar kaybolmaz
  useEffect(
    () => () => {
      const l = latest.current;
      if (decided.current || submitted.current || l.editing || !isDirty()) return;
      void saveDraft().catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const t = designTemplate(templateId);
  const design: AnnouncementDesign = { template: t.id, palette: palette ?? t.palette, fields };
  // Panoda kalma süresi: boşsa metnin uzunluğuna göre (okul varsayılanı ile üst sınır arasında); üst sınırdan uzun
  // süre onay yetkisi olmayanda onaya düşer (sunucu da aynı kuralı uygular)
  const defaultSec = info.data?.settings.slideDurationSec ?? 10;
  const maxSec = info.data?.settings.slideMaxDurationSec ?? 60;
  const approver = can('announcements.approve');
  const autoSec = autoSlideSeconds(kind === 'design' ? { design } : { title, body }, defaultSec, maxSec);
  const tooLong = !approver && duration != null && duration > maxSec;
  const needsApproval = (Boolean(info.data?.settings.requireApproval) && !approver) || tooLong;

  const pick = async (camera: boolean) => {
    setError(null);
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await galleryPermission();
    if (!perm.granted && Platform.OS !== 'web') return setError(camera ? 'Kamera izni verilmedi.' : 'Galeri izni verilmedi.');
    // Kırpma yok: panoda fotoğrafın tamamı gösterilir, boşluklar bulanık fotoğrafla dolar (büyük fotoğraf
    // yüklenmeden önce küçültülür: api.ts uploadImage)
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
    const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const asset = res.assets?.[0];
    if (res.canceled || !asset || !school) return;
    setUploading(true);
    setProgress(null);
    try {
      const { url } = await uploadImage(school.id, asset as never, 'uploads', setProgress);
      setImageUrl(url);
    } catch (err) {
      setError(errorText(err, 'Fotoğraf yüklenemedi'));
    } finally {
      setUploading(false);
    }
  };

  const contentProblem =
    kind === 'design'
      ? fields[t.headline.key]?.trim()
        ? null
        : `"${t.headline.label}" alanını doldurun.`
      : kind === 'video'
        ? !parseYouTubeUrl(youtubeUrl)
          ? 'Geçerli bir YouTube bağlantısı yapıştırın.'
          : !title.trim()
            ? 'Başlık yazın.'
            : null
      : kind === 'image'
        ? !imageUrl
          ? 'Bir fotoğraf seçin.'
          : !title.trim()
            ? 'Başlık yazın.'
            : null
        : !title.trim()
          ? 'Başlık yazın.'
          : null;

  const next = () => {
    setError(null);
    if (step === 1 && contentProblem) return setError(contentProblem);
    // Birbirini dışlayan plan (duyuru hiç görünmez): uyarı kartı bu adımda görünür, düzeltilmeden ilerlenmez
    if (step === 2 && planWarning) return setError(planWarning);
    setStep(step + 1);
  };

  const submit = async () => {
    if (contentProblem) {
      setError(contentProblem);
      return setStep(1);
    }
    setBusy(true);
    setError(null);
    const payload =
      kind === 'design'
        ? { kind, title: designTitle(design), design }
        : kind === 'image'
          ? { kind, title: title.trim(), body: body.trim() || null, imageUrl }
          : kind === 'video'
            ? { kind, title: title.trim(), body: body.trim() || null, youtubeUrl: youtubeUrl.trim() }
            : { kind, title: title.trim(), body: body.trim() || null };
    const request = {
      ...payload,
      screenIds: screenIds.length ? screenIds : null,
      showOnScreens: onScreens,
      showOnBoards: onBoards,
      schedule,
      startsAt: startDate ? startDate.toISOString() : null,
      endsAt: endDate ? endDate.toISOString() : null,
      durationSec: kind === 'video' ? (editing?.durationSec ?? null) : duration,
    };
    try {
      if (editing) await api(`${path}/${editing.id}`, { method: 'PUT', body: request });
      else await api(path, { method: 'POST', body: request });
      submitted.current = true;
      if (draftId) await api(`${draftsPath}/${draftId}`, { method: 'DELETE' }).catch(() => undefined);
      await Promise.all(['announcements', 'control-center', 'announcement-drafts'].map((k) => qc.invalidateQueries({ queryKey: [school?.id, k] })));
      router.back();
    } catch (err) {
      setError(errorText(err, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };

  if (!can('announcements.manage')) {
    return (
      <Screen back title="Yeni duyuru">
        <Card>
          <T>Duyuru eklemek için okul yöneticinizden "Duyurular" yetkisi isteyin.</T>
        </Card>
      </Screen>
    );
  }

  const screenNames = screenIds.map((id) => screens.data?.find((s) => s.id === id)?.name ?? '?');
  const planText = planSentence(startDate, endDate, schedule, screenNames);
  const planWarning = planConflict(startDate, endDate, schedule);
  const shownTitle = kind === 'design' ? designTitle(design) : title;
  const preview = (
    <View style={{ borderRadius: 16, overflow: 'hidden' }}>
      <AnnouncementPreview kind={kind} title={title || 'Duyuru başlığı'} body={body || null} imageUrl={imageUrl} design={kind === 'design' ? design : null} youtubeUrl={youtubeUrl} height={190} />
    </View>
  );

  return (
    <Screen
      back
      onBack={step > 0 ? () => setStep(step - 1) : () => void leave()}
      title={duzenle ? 'Duyuruyu düzenle' : 'Yeni duyuru'}
      footer={
        <>
          {error && <T color={colors.danger}>{error}</T>}
          {step === 3 && needsApproval && (
            <T size={font.sm} color={colors.muted} style={{ textAlign: 'center' }}>
              Okulunuzda onay açık: yönetici onaylayınca panoya çıkar
            </T>
          )}
          {step < 3 ? (
            <Button size="lg" disabled={uploading} onPress={next}>
              Devam
            </Button>
          ) : (
            <Button size="lg" loading={busy} disabled={uploading} onPress={() => void submit()}>
              {needsApproval ? 'Onaya gönder' : editing ? 'Kaydet' : 'Yayına al'}
            </Button>
          )}
        </>
      }
    >
      <View style={{ gap: 6 }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' }}>
          <View style={{ width: `${((step + 1) / STEPS.length) * 100}%`, height: '100%', backgroundColor: colors.brand }} />
        </View>
        <T size={font.sm} weight="700" color={colors.muted}>
          Adım {step + 1}/{STEPS.length} · {STEPS[step]}
        </T>
      </View>

      {step === 0 &&
        KINDS.map((k) => {
          const on = k.value === kind;
          return (
            <Pressable
              key={k.value}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setKind(k.value)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, borderWidth: on ? 2 : 1, borderColor: on ? colors.ink : colors.border, backgroundColor: colors.card }}
            >
              <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: colors[k.soft], alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={k.icon} size={20} color={dark ? tiles[k.tone].fg : colors.ink} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>{k.label}</Text>
                <Text style={{ fontSize: font.md, color: colors.muted }}>{k.text}</Text>
              </View>
              {on && <Icon name="checkmark-circle" size={22} color={colors.ink} />}
            </Pressable>
          );
        })}

      {step === 1 && (
        <>
          {kind === 'design' && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
              {ANNOUNCEMENT_TEMPLATES.map((x) => (
                <Chip key={x.id} label={x.name} selected={x.id === templateId} onPress={() => (setTemplateId(x.id), setPalette(null))} />
              ))}
            </ScrollView>
          )}
          {preview}
          {kind === 'design' ? (
            designFields(t)
              .filter((f) => f.type !== 'image')
              .map((f) =>
                f.input && f.input !== 'month' ? (
                  <PickerField key={`${t.id}-${f.key}`} f={f} value={fields[f.key] ?? ''} onChange={(v) => setFields((x) => ({ ...x, [f.key]: v }))} />
                ) : (
                <Field
                  key={`${t.id}-${f.key}`}
                  label={f.label}
                  value={fields[f.key] ?? ''}
                  onChangeText={(v) => setFields((x) => ({ ...x, [f.key]: v }))}
                  placeholder={f.placeholder}
                  maxLength={f.max}
                  multiline={f.multiline}
                />
                ),
              )
          ) : (
            <>
              {kind === 'image' && uploading && <UploadBar progress={progress} />}
              {kind === 'image' && !uploading && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {Platform.OS !== 'web' && (
                    <Button variant="secondary" icon="camera-outline" style={{ flex: 1 }} onPress={() => void pick(true)}>
                      Fotoğraf çek
                    </Button>
                  )}
                  <Button variant="secondary" icon="image-outline" style={{ flex: 1 }} onPress={() => void pick(false)}>
                    Galeriden seç
                  </Button>
                </View>
              )}
              {kind === 'image' && (
                <T size={font.sm} color={colors.muted}>
                  Kırpmanıza gerek yok: panoda fotoğrafın tamamı gösterilir, boşluklar bulanık fotoğrafla dolar.
                </T>
              )}
              {kind === 'video' && (
                <Field
                  label="YouTube bağlantısı"
                  value={youtubeUrl}
                  onChangeText={setYoutubeUrl}
                  placeholder="https://www.youtube.com/watch?v=…"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  help="youtube.com/watch, youtu.be ve Shorts bağlantıları desteklenir. Video bitince sıradaki slayta geçilir."
                />
              )}
              <Field label="Başlık" value={title} onChangeText={setTitle} maxLength={120} placeholder="ör. Bilim fuarımızdan kareler" />
              <Field label={kind === 'text' ? 'Duyuru metni' : 'Açıklama (isteğe bağlı)'} value={body} onChangeText={setBody} maxLength={600} multiline />
            </>
          )}
          <T size={font.sm} color={colors.muted}>
            Uzun metinleri yazarken telefon klavyesindeki mikrofonla sesli yazabilirsiniz.
          </T>
        </>
      )}

      {step === 2 && (
        <>
          {/* Tasarım A: iki soru hazır seçeneklerle (Nerede? · Ne kadar süre?); seyrek ayarlar "gelişmiş"te; altta tek cümle */}
          <SectionTitle>Nerede?</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label="Bütün panolar"
              selected={!pickingScreens}
              onPress={() => {
                setPickingScreens(false);
                setScreenIds([]);
                setOnScreens(true);
              }}
            />
            <Chip
              label="Seçtiğim panolar"
              selected={pickingScreens}
              onPress={() => {
                setPickingScreens(true);
                setOnScreens(screenIds.length > 0);
              }}
            />
          </View>
          {pickingScreens && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(screens.data ?? []).map((s) => {
                const on = screenIds.includes(s.id);
                return (
                  <Chip
                    key={s.id}
                    label={s.name}
                    icon={on ? 'checkmark' : undefined}
                    selected={on}
                    onPress={() => {
                      const ids = on ? screenIds.filter((x) => x !== s.id) : [...screenIds, s.id];
                      setScreenIds(ids);
                      setOnScreens(ids.length > 0);
                    }}
                  />
                );
              })}
            </View>
          )}
          {pickingScreens && !screenIds.length && (
            <T size={font.sm} color={colors.muted}>
              Pano seçilmedi: duyuru yalnızca akıllı tahtalarda görünür.
            </T>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="Akıllı tahtalarda da" icon={onBoards ? 'checkmark' : undefined} selected={onBoards} onPress={() => setOnBoards(!onBoards)} />
          </View>
          {onBoards && (
            <T size={font.sm} color={colors.muted}>
              Akıllı tahtaların kilit ekranında yalnızca başlık ve kısa metin görünür.
            </T>
          )}
          {!onScreens && !onBoards && (
            <T size={font.sm} weight="700" color={colors.danger}>
              Duyuru hiçbir yerde görünmez: bir pano seçin ya da akıllı tahtaları açın.
            </T>
          )}

          <SectionTitle>Ne kadar süre?</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {UNTIL_PRESETS.map((p) => (
              <Chip
                key={p.key}
                label={p.label}
                selected={until === p.key}
                onPress={() => {
                  setUntil(p.key);
                  setEndDate(presetEnd(p.days));
                }}
              />
            ))}
            <Chip
              icon="calendar-outline"
              label={until === 'date' && endDate ? dayText(new Date(endDate.getTime() - 1)) : 'Tarihe kadar'}
              selected={until === 'date'}
              onPress={() => setPicking('end')}
            />
            <Chip
              label="Bitiş yok"
              selected={until === 'none'}
              onPress={() => {
                setUntil('none');
                setEndDate(null);
              }}
            />
          </View>
          <T size={font.sm} color={colors.muted}>
            {planSpan(startDate, endDate)}
          </T>

          {kind !== 'video' ? (
            <>
              <SectionTitle>Ekranda kalma</SectionTitle>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Chip label={`Otomatik · ${autoSec} sn`} selected={!duration} onPress={() => setDuration(null)} />
                {[...new Set([20, 30, 45, maxSec, ...(duration ? [duration] : [])])]
                  .sort((x, y) => x - y)
                  .map((n) => (
                    <Chip key={n} label={!approver && n > maxSec ? `${n} sn · onaya düşer` : `${n} sn`} selected={duration === n} onPress={() => setDuration(n)} />
                  ))}
                {!approver && !(duration && duration > maxSec) && <Chip label={`${Math.min(300, maxSec + 30)} sn · onaya düşer`} onPress={() => setDuration(Math.min(300, maxSec + 30))} />}
              </View>
              <T size={font.sm} color={tooLong ? colors.warning : colors.muted}>
                {tooLong
                  ? `${maxSec} saniyeden uzun süre onaylayıcının onayına düşer; onaylanınca yayına girer.`
                  : `Otomatik: kısa duyuru ${defaultSec} sn kalır, uzun duyuru metne göre uzar (en çok ${maxSec} sn).`}
              </T>
            </>
          ) : (
            <T size={font.md} color={colors.muted}>
              Video duyurusu panoda video bitene kadar kalır.
            </T>
          )}

          <View>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} onPress={() => setAdvanced((x) => !x)} hitSlop={6} style={{ paddingVertical: 6 }}>
              <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.info }}>{advanced ? '−' : '＋'} Başlangıç tarihi, gün ve saat sınırı (gelişmiş)</Text>
            </Pressable>
            {advanced && (
              <Card style={{ gap: 12, marginTop: 6 }}>
                <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>Başlangıç</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Chip label="Hemen" selected={!startDate || startDate.getTime() <= Date.now()} onPress={() => setStartDate(null)} />
                  <Chip
                    icon="calendar-outline"
                    label={startDate && startDate.getTime() > Date.now() ? dayText(startDate) : 'Tarih seç'}
                    selected={Boolean(startDate && startDate.getTime() > Date.now())}
                    onPress={() => setPicking('start')}
                  />
                </View>
                <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>Haftanın günleri</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  {PLAN_WEEKDAYS.map((d, i) => {
                    const on = schedule.days.includes(i + 1);
                    if (i >= 5 && !(weekendOpen || schedule.days.some((x) => x > 5))) return null;
                    return (
                      <Chip
                        key={d}
                        label={d}
                        selected={on}
                        onPress={() => setSchedule({ ...schedule, days: on ? schedule.days.filter((x) => x !== i + 1) : [...schedule.days, i + 1].sort() })}
                      />
                    );
                  })}
                  {!schedule.days.some((x) => x > 5) && (
                    <Pressable accessibilityRole="button" onPress={() => setWeekendOpen(!weekendOpen)} hitSlop={8} style={{ paddingHorizontal: 6, paddingVertical: 6 }}>
                      <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.info }}>{weekendOpen ? 'Hafta sonunu gizle' : '+ Hafta sonu'}</Text>
                    </Pressable>
                  )}
                </View>
                <T size={font.sm} color={colors.muted}>
                  Hiçbiri seçili değilse her gün.
                </T>
                <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>Günün saatleri</Text>
                <View style={{ gap: 10 }}>
                  <TimeField label="Şu saatten" value={schedule.from} clearable placeholder="Gün başı" onChange={(v) => setSchedule({ ...schedule, from: v })} />
                  <TimeField label="Şu saate kadar" value={schedule.to} clearable placeholder="Gün sonu" onChange={(v) => setSchedule({ ...schedule, to: v })} />
                </View>
                <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>Zil durumu</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(
                    [
                      ['any', 'Her zaman'],
                      ['break', 'Yalnızca teneffüste'],
                      ['lesson', 'Yalnızca derste'],
                    ] as const
                  ).map(([value, label]) => (
                    <Chip key={value} label={label} selected={schedule.phase === value} onPress={() => setSchedule({ ...schedule, phase: value })} />
                  ))}
                </View>
              </Card>
            )}
          </View>

          <Card tone={planWarning ? 'warning' : undefined}>
            <T weight="700">{planWarning ?? planText}</T>
            {!planWarning && kind !== 'video' && (
              <T size={font.sm} color={colors.muted}>
                Her gösterimde {duration ? `${duration} saniye` : `${autoSec} saniye (metnin uzunluğuna göre)`} ekranda kalır.
              </T>
            )}
          </Card>

          <DatePickSheet
            open={picking !== null}
            title={picking === 'start' ? 'Yayın ne zaman başlasın' : 'Hangi günün sonuna kadar'}
            value={picking === 'start' ? startDate : endDate ? new Date(endDate.getTime() - 1) : null}
            min={picking === 'end' && startDate ? startDate : new Date()}
            onClose={() => setPicking(null)}
            onPick={(day) => {
              if (picking === 'start') setStartDate(day);
              else {
                setUntil('date');
                setEndDate(endOfDay(day));
              }
              setPicking(null);
            }}
          />
        </>
      )}

      {step === 3 && (
        <>
          {preview}
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {[
              { label: 'Tür', value: KINDS.find((k) => k.value === kind)!.label, to: 0 },
              { label: 'Başlık', value: shownTitle || '—', to: 1 },
              { label: 'Yayın', value: planWarning ?? planText, to: 2 },
              ...(kind !== 'video' ? [{ label: 'Süre', value: duration ? `${duration} sn${tooLong ? ' · onaya düşer' : ''}` : `Otomatik (${autoSec} sn)`, to: 2 }] : []),
            ].map((r, i) => (
              <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
                <Text style={{ width: 70, fontSize: font.md, color: colors.muted }}>{r.label}</Text>
                <Text style={{ flex: 1, fontSize: font.md, fontWeight: '700', color: colors.ink }} numberOfLines={r.label === 'Yayın' ? undefined : 2}>
                  {r.value}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`${r.label}: değiştir`} onPress={() => setStep(r.to)} hitSlop={8}>
                  <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.brand }}>Değiştir</Text>
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

/**
 * Hazır şablonda seçicili alan: tarih takvimle, saat kadranla, gerekirse altında not; slayta yazı olarak gider. Elle
 * yazılmış eski bir değer seçiciye çevrilemiyorsa yazı kutusu kalır.
 */
function PickerField({ f, value, onChange }: { f: DesignField; value: string; onChange: (v: string) => void }) {
  if (f.input === 'date') {
    const iso = designDateIso(value);
    if (value && !iso) return <Field label={f.label} value={value} onChangeText={onChange} maxLength={f.max} />;
    return <DateField label={f.label} value={iso} clearable placeholder={f.placeholder} onChange={(d) => onChange(d ? designDateText(d) : '')} />;
  }
  const { time, note } = designTimeSplit(value);
  if (f.input === 'time') {
    if (value && (!time || note)) return <Field label={f.label} value={value} onChangeText={onChange} maxLength={f.max} />;
    return <TimeField label={f.label} value={time || null} clearable onChange={(v) => onChange(v ?? '')} />;
  }
  // Saat ve altında not (ör. "2. ders", "Okul önü")
  return (
    <View style={{ gap: 8 }}>
      <TimeField label={f.label} value={time || null} clearable onChange={(v) => onChange(designTimeJoin(v ?? '', note))} />
      <Field
        label={`${f.label} notu (isteğe bağlı)`}
        value={note}
        placeholder={designTimeSplit(f.placeholder).note}
        maxLength={Math.max(0, f.max - 8)}
        onChangeText={(v) => onChange(designTimeJoin(time, v))}
      />
    </View>
  );
}
