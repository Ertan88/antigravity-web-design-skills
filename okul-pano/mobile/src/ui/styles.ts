import { StyleSheet } from 'react-native';
import { colors, radius, font } from '../theme.ts';
import { heroTop } from './shared.tsx';

/** Ortak stiller; tema değişince refreshStyles ile yeni renklerle yeniden kurulur */
export const makeStyles = () =>
  StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, minHeight: 60 },
  title: { fontSize: 30, fontWeight: '800', color: colors.ink, letterSpacing: -0.9 },
  titleSmall: { fontSize: font.xl, fontWeight: '800', color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: font.md, color: colors.faint, marginTop: 1, fontWeight: '500' },
  body: { paddingHorizontal: 16, paddingTop: 4, gap: 12, flexGrow: 1 },
  footer: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12, gap: 8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  // Düz bento kutusu: beyaz zemin, ince sıcak kenarlık, gölgesiz
  card: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.border, padding: 18, gap: 10 },
  cardWarning: { borderColor: colors.warningBorder, backgroundColor: colors.warningTint },
  cardDanger: { borderColor: colors.dangerBorder, backgroundColor: colors.card },
  cardPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: { fontSize: font.md, fontWeight: '700' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, marginBottom: -2, paddingHorizontal: 4 },
  sectionTitleText: { fontSize: font.lg, fontWeight: '800', color: colors.ink, letterSpacing: -0.4 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radius.pill, borderWidth: 1, paddingHorizontal: 20 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 15, minHeight: 42, maxWidth: '100%', borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  choice: { padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, minHeight: 52, justifyContent: 'center' },
  choiceOn: { borderWidth: 2, borderColor: colors.ink, backgroundColor: colors.primarySoft },
  segmented: { flexDirection: 'row', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, padding: 4 },
  segment: { flex: 1, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: heroTop() },
  fieldLabel: { fontSize: font.md, fontWeight: '700', color: colors.ink },
  input: { height: 52, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 16, fontSize: font.lg, backgroundColor: colors.card, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13, minHeight: 60 },
  listRowBorder: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  iconBox: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  });

export const styles = makeStyles();
export function refreshStyles() {
  Object.assign(styles, makeStyles());
}
