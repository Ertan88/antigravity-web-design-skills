import {
  buildPlan,
  errorText,
  planBoxText,
  planBuildings,
  planState,
  schoolFullName,
  PLAN_ASPECT,
  PLAN_AUTO_UNPLACED,
  PLAN_BOX_H,
  fitBoxW,
  PLAN_COLOR_KEYS,
  PLAN_DOOR_MIN,
  PLAN_DOOR_SIZES,
  doorSize,
  type PlanDoorPreset,
  PLAN_COLORS,
  PLAN_STATE_COLOR,
  PLAN_STATE_LABEL,
  PLAN_ITEM_DEFAULTS,
  PLAN_ITEM_LABELS,
  PLAN_ITEM_MAX,
  PLAN_ITEM_NAMED,
  PLAN_ITEM_TYPES,
  roomDoorGap,
  type PlanRoomDoorSide,
  type PlanItem,
  type PlanItemType,
  type BuiltArea,
  type PlanArea,
  type PlanBoardLike,
  type PlanColor,
  type PlanDoor,
} from '@okulpano/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { createPortal } from 'react-dom';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { confirm } from '../components/confirm.tsx';
import { ImageUpload } from '../components/ImageUpload.tsx';
import { Copy, Pencil, Plus, Printer, RotateCcw, Trash2, X } from '../components/icons.tsx';
import { Popover } from '../components/pickers.tsx';
import { useToast } from '../components/Toast.tsx';
import { Button, Card, Field, IconButton, Input, Segmented } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { classLabel } from '../lib/classLabel.ts';
import { useSchool, useSchoolPath } from '../lib/data.ts';

/*
 * Kat planı (krokiden, tasarım B): solda alanlar binaya göre, sağda seçilen alan büyük. Kutuda büyük yazı yer adı,
 * altında sınıf ve durum; durum köşedeki noktadır. Alan tanımlanmamış okulda tahtalar katlarına göre kendiliğinden
 * koridorun iki yanına dizilir. "Planı düzenle" ile alan eklenir, tahtalar sürüklenir; "Yazdır" krokiyi basar.
 */

export type PlanBoard = PlanBoardLike & Parameters<typeof planState>[0];

const OTHER = 'Diğer';
const LABELS = (workshop: string) => ({ workshop, noFloor: 'Katı seçilmemiş', unplaced: 'Plana yerleştirilmemiş', other: OTHER });
const hex = (c: PlanColor) => PLAN_COLORS[c] ?? PLAN_COLORS.indigo;
const BOX_H = PLAN_BOX_H;

function boxSize(boxW: number, vertical: boolean) {
  return vertical ? { w: BOX_H / PLAN_ASPECT, h: boxW * PLAN_ASPECT } : { w: boxW, h: BOX_H };
}

const bounded = (v: number, size: number) => Math.min(100 - size / 2, Math.max(size / 2, v));

/* ---------------- Alanın çizimi (izleme, düzenleme, yazdırma ortak) ---------------- */

interface Spot {
  boardId: string;
  x: number;
  y: number;
  vertical: boolean;
}

/* ---------------- Çizim öğeleri (koridor, oda, merdiven…) ---------------- */

const EXIT = '#16a34a';

/*
 * Aynı boyut (tasarım A + C): seçilen öğenin boyutu alandaki aynı türden öğelere uygulanır; yeni eklenen öğe aynı
 * türden en son eklenenin boyutunda gelir. Yön korunur (dik öğe dik kalır). Koridor ve yazı uzunlukları doğal olarak
 * farklı olduğu için dışarıda kalır.
 */
const SAME_SIZE_TYPES: PlanItemType[] = ['room', 'stairs', 'lift', 'wc', 'exit'];
const SAME_SIZE_TO: Partial<Record<PlanItemType, string>> = { room: 'odalara', stairs: 'merdivenlere', lift: 'asansörlere', wc: 'WC’lere', exit: 'acil çıkışlara' };
const SAME_SIZE_OF: Partial<Record<PlanItemType, string>> = { room: 'odanın', stairs: 'merdivenin', lift: 'asansörün', wc: 'WC’nin', exit: 'acil çıkışın' };
/** Ekranda dik mi: alanın oranı hesaba katılır (döndürmedeki hesapla aynı) */
const isTall = (p: { w: number; h: number }) => p.h / PLAN_ASPECT > p.w;
/** p, model öğenin boyutunu kendi yönünü koruyarak alır; alanın dışına taşacaksa içeri kayar */
function sizedLike(p: PlanItem, model: { w: number; h: number }): PlanItem {
  const same = isTall(p) === isTall(model);
  const w = Math.min(100, same ? model.w : Math.round((model.h / PLAN_ASPECT) * 10) / 10);
  const h = Math.min(100, same ? model.h : Math.round(model.w * PLAN_ASPECT * 10) / 10);
  return { ...p, w, h, x: Math.min(p.x, Math.round((100 - w) * 10) / 10), y: Math.min(p.y, Math.round((100 - h) * 10) / 10) };
}

/*
 * Sürüklerken kılavuz (yapışma): taşınan öğenin ya da tahtanın kenarı veya ortası, başka bir öğenin ya da tahtanın
 * kenarına veya ortasına (ve alanın kenarına) yaklaşınca oraya yapışır; kesik çizgi gösterilir. Kaydet yalnızca kaydeder.
 */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Guides {
  x: number[];
  y: number[];
}
/** Yapışma eşiği: ekranda alan genişliğinin %1'i; dikeyde alanın oranı hesaba katılır */
const SNAP_X = 1;
const SNAP_Y = SNAP_X * PLAN_ASPECT;
/** En yakın hedef: hareket eden noktalardan biri bir hedefe eşikten yakınsa kayma miktarı ve çizginin yeri */
function nearest(points: number[], targets: number[], th: number): { d: number; at: number } | null {
  let best: { d: number; at: number } | null = null;
  for (const p of points) for (const t of targets) if (Math.abs(t - p) < th && (!best || Math.abs(t - p) < Math.abs(best.d))) best = { d: t - p, at: t };
  return best;
}
/** mode 'move': kutu yer değiştirir; 'resize': sağ ve alt kenar uzar */
function snapRect(r: Rect, others: Rect[], mode: 'move' | 'resize', k = 1): { r: Rect; guides: Guides } {
  const tx = [0, 100, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
  const ty = [0, 100, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
  const out = { ...r };
  const guides: Guides = { x: [], y: [] };
  const sx = nearest(mode === 'move' ? [r.x, r.x + r.w / 2, r.x + r.w] : [r.x + r.w], tx, SNAP_X * k);
  const sy = nearest(mode === 'move' ? [r.y, r.y + r.h / 2, r.y + r.h] : [r.y + r.h], ty, SNAP_Y * k);
  if (sx) {
    if (mode === 'move') out.x = r.x + sx.d;
    else out.w = r.w + sx.d;
    guides.x.push(sx.at);
  }
  if (sy) {
    if (mode === 'move') out.y = r.y + sy.d;
    else out.h = r.h + sy.d;
    guides.y.push(sy.at);
  }
  return { r: out, guides };
}
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Kaydet'te hizalama: her öğe, kendinden önce hizalananların kenar ve ortalarına yakınsa (≈2,5 kat eşik) oraya çekilir */
function alignItems(items: PlanItem[]): PlanItem[] {
  const done: PlanItem[] = [];
  for (const it of items) {
    const { r } = snapRect({ x: it.x, y: it.y, w: it.w, h: it.h }, done, 'move', 2.5);
    done.push({ ...it, x: r1(Math.min(100 - it.w, Math.max(0, r.x))), y: r1(Math.min(100 - it.h, Math.max(0, r.y))) });
  }
  return done;
}

const TURN_SIDE: Record<PlanRoomDoorSide, PlanRoomDoorSide> = { top: 'right', right: 'bottom', bottom: 'left', left: 'top' };

/** Girişin hazır boyutu; elle ayarlandıysa boş (hiçbiri seçili görünmez) */
const doorPreset = (d: PlanDoor): PlanDoorPreset | '' => (Object.keys(PLAN_DOOR_SIZES) as PlanDoorPreset[]).find((k) => PLAN_DOOR_SIZES[k][d.vertical ? 'v' : 'h'] === doorSize(d)) ?? '';
/** Girişi çevirir: hazır boyut öbür yöndeki karşılığına geçer, elle verilen boyut ekrandaki uzunluğu korur */
function turnDoor(d: PlanDoor): PlanDoor {
  const k = doorPreset(d);
  if (d.size === undefined) return { ...d, vertical: !d.vertical };
  const size = k ? PLAN_DOOR_SIZES[k][d.vertical ? 'h' : 'v'] : r1(Math.min(100, Math.max(PLAN_DOOR_MIN, d.vertical ? d.size / PLAN_ASPECT : d.size * PLAN_ASPECT)));
  return { ...d, vertical: !d.vertical, size };
}

const ITEM_PLACEHOLDER: Partial<Record<PlanItemType, string>> = { room: 'ör. Öğretmenler odası', hall: 'ör. Ana koridor', text: 'ör. Bahçe tarafı', wc: 'ör. Kız', stairs: 'ör. Kat 2’ye', lift: 'ör. Asansör' };

/** Soldaki listede öğenin küçük simgesi */
function ItemIcon({ type }: { type: PlanItemType }) {
  const p: Record<PlanItemType, ReactNode> = {
    room: <rect x="2" y="3" width="14" height="12" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />,
    hall: <path d="M1 6.5h16M1 11.5h16" stroke="currentColor" strokeWidth="1.6" />,
    stairs: <path d="M3 3h12v12H3zM3 6h12M3 9h12M3 12h12" fill="none" stroke="currentColor" strokeWidth="1.3" />,
    lift: <path d="M9 2 5 7h8zM9 16l-4-5h8z" fill="currentColor" />,
    wc: <text x="9" y="12.5" fontSize="8" fontWeight="800" textAnchor="middle" fill="currentColor">WC</text>,
    exit: <path d="M2 9h11M10 5.5 13.5 9 10 12.5" fill="none" stroke={EXIT} strokeWidth="1.8" />,
    text: <text x="9" y="14" fontSize="13" fontWeight="800" textAnchor="middle" fill="currentColor">T</text>,
  };
  return (
    <svg viewBox="0 0 18 18" className="size-4 shrink-0 text-slate-600 dark:text-slate-300" aria-hidden="true">
      {p[type]}
    </svg>
  );
}

/** Öğenin içi: türüne göre çizim ve adı. Tahtalardan bağımsızdır; tahta kutuları üstte durur. */
function ItemBody({ it, nameOut }: { it: PlanItem; nameOut?: boolean }) {
  const tall = isTall(it);
  const label = it.name?.trim() || null;
  const small = 'text-[clamp(7px,1.25cqw,11px)] leading-tight';
  const big = 'text-[clamp(8px,1.6cqw,14px)] font-semibold leading-tight';
  switch (it.type) {
    case 'room':
      return (
        <span className="flex max-w-full flex-col items-center px-1 text-center">
          {label && !nameOut && <span className={clsx('max-w-full text-ink', big)}>{label}</span>}
        </span>
      );
    case 'hall':
      return label ? <span className={clsx('max-w-full truncate px-1 text-slate-500', small)} style={tall ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)' } : undefined}>{label}</span> : null;
    case 'stairs':
      return (
        <>
          <span className="absolute inset-0" style={{ backgroundImage: `repeating-linear-gradient(${tall ? '0deg' : '90deg'}, transparent 0 9%, currentColor 9% 10.5%)`, opacity: 0.45 }} />
          <span className={clsx('relative max-h-full max-w-full truncate rounded bg-surface/90 px-0.5 font-semibold text-ink', small)} style={tall ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)' } : undefined}>
            {label ?? 'Merdiven'}
          </span>
        </>
      );
    case 'lift':
      return (
        <span className={clsx('flex flex-col items-center text-ink', small)}>
          <svg viewBox="0 0 12 16" className="h-[45%] min-h-2.5 w-auto" aria-hidden="true">
            <path d="M6 1 2 6h8zM6 15l-4-5h8z" fill="currentColor" />
          </svg>
          <span className="sr-only">Asansör</span>
        </span>
      );
    case 'wc':
      return (
        <span className="flex max-w-full flex-col items-center px-1 text-center">
          <b className={clsx('text-ink', big)}>WC</b>
          {label && <span className={clsx('max-w-full truncate text-slate-500', small)}>{label}</span>}
        </span>
      );
    case 'exit':
      return (
        <>
          <span className="absolute rounded" style={tall ? { left: '50%', top: 0, bottom: 0, width: 6, marginLeft: -3, background: EXIT } : { top: '50%', left: 0, right: 0, height: 6, marginTop: -3, background: EXIT }} />
          <span className="absolute whitespace-nowrap text-[clamp(7px,1.2cqw,10px)] font-extrabold" style={{ color: EXIT, ...(tall ? { ...(it.x + it.w > 85 ? { right: '100%', marginRight: 4 } : { left: '100%', marginLeft: 4 }), writingMode: 'vertical-rl', transform: 'rotate(180deg)' } : it.y + it.h > 85 ? { bottom: '100%', marginBottom: 2 } : { top: '100%', marginTop: 2 }) }}>
            ACİL ÇIKIŞ
          </span>
        </>
      );
    case 'text':
      return <span className={clsx('max-w-full text-center font-bold text-ink/70', big)}>{label}</span>;
  }
}

const SIDE_WIDTH: Record<PlanRoomDoorSide, 'borderTopWidth' | 'borderRightWidth' | 'borderBottomWidth' | 'borderLeftWidth'> = { top: 'borderTopWidth', right: 'borderRightWidth', bottom: 'borderBottomWidth', left: 'borderLeftWidth' };

/** Oda kapısı: duvardaki boşluk (duvar iki parça çizilir); oda adı kapının yanında yazar (ekranda ve yazdırırken) */
function RoomDoor({ it, print }: { it: PlanItem; print?: boolean }) {
  const d = it.door!;
  const flat = d.side === 'top' || d.side === 'bottom';
  const gap = roomDoorGap(it, d.side);
  const at = Math.min(100 - gap / 2, Math.max(gap / 2, d.at));
  const a = at - gap / 2;
  const b = at + gap / 2;
  const wall = clsx('absolute', print ? 'bg-slate-800' : 'bg-slate-600 dark:bg-slate-400');
  const seg = (from: number, to: number, key: string) => (
    <span key={key} className={wall} style={flat ? { [d.side]: -2, height: 2, left: from === 0 ? -2 : `${from}%`, right: to === 100 ? -2 : `${100 - to}%` } : { [d.side]: -2, width: 2, top: from === 0 ? -2 : `${from}%`, bottom: to === 100 ? -2 : `${100 - to}%` }} />
  );
  const label = it.name?.trim() || null;
  // Yan duvardaki kapıda (yandaki odaya taşmasın) ya da odanın dışı alanın kenarına çok yakınsa ad boşluğun iç yanına yazılır
  const inside = !flat || (d.side === 'top' ? it.y < 6 : it.y + it.h > 94);
  const out = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
  return (
    <>
      {seg(0, a, 'a')}
      {seg(b, 100, 'b')}
      {label && (
        <span
          className={clsx('pointer-events-none absolute z-10 whitespace-nowrap rounded px-1 text-[clamp(8px,1.5cqw,13px)] font-bold leading-none', print ? 'bg-white text-slate-900' : 'bg-surface text-ink')}
          style={{
            ...(inside ? { [d.side]: 6 } : { [out[d.side]]: '100%' }),
            ...(flat ? { left: `${at}%`, transform: 'translateX(-50%)', ...(inside ? {} : d.side === 'bottom' ? { paddingTop: 4 } : { paddingBottom: 4 }) } : { top: `${at}%`, transform: 'translateY(-50%)', ...(inside ? {} : d.side === 'right' ? { paddingLeft: 5 } : { paddingRight: 5 }) }),
          }}
        >
          {label}
        </span>
      )}
    </>
  );
}

function PlanItems({ items, selected, onDown, onResize, print }: { items: PlanItem[]; selected?: string | null; onDown?: (id: string, e: React.PointerEvent) => void; onResize?: (id: string, e: React.PointerEvent) => void; print?: boolean }) {
  return (
    <>
      {items.map((it) => (
        <div
          key={it.id}
          onPointerDown={onDown ? (e) => onDown(it.id, e) : undefined}
          aria-label={[PLAN_ITEM_LABELS[it.type], it.name].filter(Boolean).join(': ')}
          className={clsx(
            'absolute flex items-center justify-center overflow-visible',
            it.type === 'room' && (print ? 'border-2 border-slate-800 bg-surface/70' : 'border-2 border-slate-600 bg-surface/70 dark:border-slate-400'),
            it.type === 'hall' && 'bg-slate-300/45 dark:bg-white/10',
            (it.type === 'stairs' || it.type === 'lift' || it.type === 'wc') && 'border-[1.5px] border-slate-600 bg-surface/70 text-slate-600 dark:border-slate-400 dark:text-slate-400',
            onDown && 'cursor-grab',
            selected === it.id && 'outline outline-2 outline-offset-2 outline-brand-500',
          )}
          style={{ left: `${it.x}%`, top: `${it.y}%`, width: `${it.w}%`, height: `${it.h}%`, ...(it.type === 'room' && it.door ? { [SIDE_WIDTH[it.door.side]]: 0 } : {}) }}
        >
          {/* Oda adı ortada değil, kapının yanında (kapısız odada üst kenarda): ortaya bırakılan tahta kutusuyla çakışmaz */}
          <ItemBody it={it} nameOut={it.type === 'room'} />
          {it.type === 'room' && it.door && <RoomDoor it={it} print={print} />}
          {it.type === 'room' && !it.door && it.name?.trim() && (
            <span className={clsx('pointer-events-none absolute top-1.5 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded px-1 text-[clamp(8px,1.5cqw,13px)] font-bold leading-none', print ? 'bg-white text-slate-900' : 'bg-surface text-ink')}>{it.name.trim()}</span>
          )}
          {onResize && selected === it.id && (
            <span
              role="presentation"
              onPointerDown={(e) => {
                e.stopPropagation();
                onResize(it.id, e);
              }}
              className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-sm border-2 border-brand-600 bg-surface"
            />
          )}
        </div>
      ))}
    </>
  );
}

function Room({
  area,
  spots,
  boxW,
  byId,
  print,
  selected,
  onBox,
  onDown,
  onDoorDown,
  selectedDoor,
  roomRef,
  selectedItem,
  onItemDown,
  onItemResize,
  onDoorResize,
  guides,
}: {
  area: Pick<PlanArea, 'name' | 'color' | 'doors' | 'imageUrl' | 'items'>;
  spots: Spot[];
  boxW: number;
  byId: Map<string, PlanBoard>;
  print?: boolean;
  selected?: string | null;
  onBox?: (id: string) => void;
  onDown?: (id: string, e: React.PointerEvent) => void;
  onDoorDown?: (i: number, e: React.PointerEvent) => void;
  selectedDoor?: number | null;
  roomRef?: React.Ref<HTMLDivElement>;
  selectedItem?: string | null;
  onItemDown?: (id: string, e: React.PointerEvent) => void;
  onItemResize?: (id: string, e: React.PointerEvent) => void;
  onDoorResize?: (i: number, e: React.PointerEvent) => void;
  guides?: Guides | null;
}) {
  const c = hex(area.color);
  const items = area.items ?? [];
  return (
    <div
      ref={roomRef}
      className="relative w-full touch-none select-none overflow-hidden rounded-lg border-[3px] border-slate-700 [container-type:inline-size] dark:border-slate-400"
      style={{ aspectRatio: `${PLAN_ASPECT}`, backgroundColor: `color-mix(in srgb, ${c} 7%, var(--color-surface))`, backgroundImage: 'radial-gradient(color-mix(in srgb, #64748b 30%, transparent) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
    >
      {area.imageUrl && <img src={area.imageUrl} alt="" className="pointer-events-none absolute inset-0 size-full object-contain opacity-25" />}
      <PlanItems items={items} selected={selectedItem} onDown={onItemDown} onResize={onItemResize} print={print} />
      {!items.length && !area.doors.some((d) => d.x > 30 && d.x < 70 && d.y > 25 && d.y < 75) && <div className="pointer-events-none absolute inset-0 grid place-items-center px-[30%] text-center text-[clamp(10px,1.9cqw,16px)] leading-tight text-slate-400">{area.name}</div>}
      {area.doors.map((d, i) => (
        <div
          key={i}
          onPointerDown={onDoorDown ? (e) => onDoorDown(i, e) : undefined}
          className={clsx('absolute flex items-center justify-center', onDoorDown && 'cursor-grab', selectedDoor === i && 'outline outline-2 outline-offset-2 outline-brand-500')}
          style={d.vertical ? { left: `${d.x}%`, top: `${d.y}%`, width: 14, height: `${doorSize(d)}%`, transform: 'translate(-50%,-50%)' } : { left: `${d.x}%`, top: `${d.y}%`, width: `${doorSize(d)}%`, height: 14, transform: 'translate(-50%,-50%)' }}
        >
          <span className="rounded bg-rose-600" style={d.vertical ? { width: 6, height: '100%' } : { height: 6, width: '100%' }} />
          {onDoorResize &&
            selectedDoor === i &&
            [0, 1].map((end) => (
              <span
                key={end}
                role="presentation"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onDoorResize(i, e);
                }}
                className={clsx('absolute size-3.5 rounded-sm border-2 border-brand-600 bg-surface', d.vertical ? 'cursor-ns-resize' : 'cursor-ew-resize')}
                style={d.vertical ? { left: '50%', marginLeft: -7, ...(end ? { bottom: -7 } : { top: -7 }) } : { top: '50%', marginTop: -7, ...(end ? { right: -7 } : { left: -7 }) }}
              />
            ))}
          <span
            className="absolute text-[clamp(8px,1.3cqw,11px)] font-extrabold text-rose-600"
            style={d.vertical ? { [(d.x < 50) !== Boolean(d.labelFlip) ? 'left' : 'right']: 14, writingMode: 'vertical-rl', transform: 'rotate(180deg)' } : { top: (d.y > 50) !== Boolean(d.labelFlip) ? -16 : 12 }}
          >
            GİRİŞ
          </span>
        </div>
      ))}
      {spots.map((s) => {
        const b = byId.get(s.boardId);
        if (!b) return null;
        const t = planBoxText(b, classLabel);
        const st = planState(b);
        const size = boxSize(boxW, s.vertical);
        const sub = print ? t.sub : [t.sub, PLAN_STATE_LABEL[st]].filter(Boolean).join(' · ');
        const Tag = onBox ? 'button' : 'div';
        return (
          <Tag
            key={s.boardId}
            type={onBox ? 'button' : undefined}
            onClick={onBox ? () => onBox(s.boardId) : undefined}
            onPointerDown={onDown ? (e: React.PointerEvent) => onDown(s.boardId, e) : undefined}
            aria-label={`${t.main}${t.sub ? `, ${t.sub}` : ''}, ${PLAN_STATE_LABEL[st]}`}
            className={clsx(
              'absolute flex flex-col items-center justify-center rounded-lg border-2 bg-elevated text-center leading-tight text-ink shadow-sm transition-shadow',
              onBox && 'hover:shadow-md',
              onDown && 'cursor-grab',
              selected === s.boardId && 'outline outline-2 outline-offset-2 outline-brand-500',
              !print && st === 'trouble' && 'ring-4 ring-red-500/25',
            )}
            style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${size.w}%`, height: `${size.h}%`, transform: 'translate(-50%,-50%)', borderColor: c }}
          >
            <span className="absolute rounded-full" style={s.vertical ? { right: 3, top: '10%', bottom: '10%', width: 3, background: c } : { left: '10%', right: '10%', top: 3, height: 3, background: c }} />
            <span className="flex min-w-0 max-w-full flex-col items-center px-1" style={s.vertical ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)', maxHeight: '100%' } : undefined}>
              {print && <span className="max-w-full truncate text-[clamp(7px,1.3cqw,11px)] text-slate-500">Akıllı tahta</span>}
              <span className={clsx('max-w-full truncate text-[clamp(10px,2.1cqw,16px)]', print ? 'font-extrabold' : 'font-semibold')}>{t.main}</span>
              {!print && sub && <span className="max-w-full truncate text-[clamp(8px,1.45cqw,12px)] text-slate-500">{sub}</span>}
            </span>
            {!print && (
              <span
                className="absolute size-3 rounded-full border-2 border-surface"
                style={{ background: PLAN_STATE_COLOR[st], ...(s.vertical ? { left: -6, bottom: -6 } : { right: -6, top: -6 }), ...(st === 'offline' ? { boxShadow: 'inset 0 0 0 1px #94a3b8' } : {}) }}
              />
            )}
          </Tag>
        );
      })}
      {guides?.x.map((x) => <span key={`x${x}`} className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-brand-500" style={{ left: `${x}%` }} />)}
      {guides?.y.map((y) => <span key={`y${y}`} className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-brand-500" style={{ top: `${y}%` }} />)}
    </div>
  );
}

function AreaHead({ area, count, trouble }: { area: Pick<PlanArea, 'name' | 'color' | 'building'>; count: number; trouble?: number }) {
  const c = hex(area.color);
  return (
    <div className="mb-3 flex items-center gap-2">
      <span className="size-3 shrink-0 rounded-full" style={{ background: c }} />
      <h3 className="min-w-0 truncate text-base font-extrabold tracking-tight">{(area.building?.trim() ? `${area.building.trim()} · ${area.name}` : area.name).toLocaleUpperCase('tr')}</h3>
      <span className="ml-auto shrink-0 rounded-lg px-2.5 py-0.5 text-xs font-semibold" style={{ background: `color-mix(in srgb, ${c} 12%, transparent)`, color: c }}>
        {count} tahta
        {trouble ? <b className="text-red-600"> · {trouble} sorunlu</b> : null}
      </span>
    </div>
  );
}

/* ---------------- İzleme (tasarım B) ---------------- */

export function PlanView<B extends PlanBoard>({ boards, workshopLabel, manager, detail }: { boards: B[]; workshopLabel: string; manager: boolean; detail: (b: B) => ReactNode }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const areasQ = useQuery({ queryKey: [schoolId, 'boards', 'plan'], queryFn: () => api<PlanArea[]>(`${path}/plan`) });
  const built = useMemo(() => buildPlan(areasQ.data ?? [], boards, LABELS(workshopLabel)), [areasQ.data, boards, workshopLabel]);
  const byId = useMemo(() => new Map<string, B>(boards.map((b) => [b.id, b])), [boards]);
  const [pick, setPick] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [printing, setPrinting] = usePrint();
  const area = built.find((a) => a.id === pick) ?? built[0];
  const printable = planBuildings(built.filter((a) => a.id !== PLAN_AUTO_UNPLACED), OTHER).flatMap((g) => g.areas);
  const groups = planBuildings(built, OTHER);
  /** Alandaki tahtalar adlarıyla, ada göre sıralı (alan listesinde altında yazar) */
  const namesIn = (a: BuiltArea) =>
    a.spots
      .map((s) => byId.get(s.boardId))
      .filter((b): b is B => Boolean(b))
      .sort((x, y) => x.name.localeCompare(y.name, 'tr', { numeric: true }));
  const troubleIn = (a: BuiltArea) => a.spots.filter((s) => byId.get(s.boardId) && planState(byId.get(s.boardId)!) === 'trouble').length;
  const selected = sel ? byId.get(sel) : undefined;

  if (editing) return <PlanEditor boards={boards} built={built} initial={area?.id ?? null} onClose={() => setEditing(false)} />;
  if (!built.length) return <Card className="p-5 text-sm text-slate-500">Henüz tahta yok.</Card>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {area?.auto && area.id !== PLAN_AUTO_UNPLACED && <p className="mr-auto text-xs text-slate-500">Tahtalar katlarına göre kendiliğinden dizildi. Krokinize göre yerleştirmek için "Planı düzenle"yi kullanın.</p>}
        {printable.length > 0 && <PrintMenu current={area && area.id !== PLAN_AUTO_UNPLACED ? areaTitle(area) : null} total={printable.length} onPrint={(all) => setPrinting(all ? printable.map((a) => a.id) : [area!.id])} />}
        {manager && (
          <Button variant="secondary" size="sm" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
            Planı düzenle
          </Button>
        )}
      </div>
      <div className="grid gap-3 2xl:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Alanlar" className="flex gap-1 overflow-x-auto rounded-2xl bg-surface p-1.5 ring-1 ring-slate-200 2xl:block 2xl:space-y-0.5 2xl:overflow-visible">
          {groups.map((g) => (
            <div key={g.name} className="contents 2xl:block">
              {groups.length > 1 && <div className="hidden px-2.5 pb-0.5 pt-2 text-2xs font-bold tracking-wide text-slate-500 2xl:block">{g.name.toLocaleUpperCase('tr')}</div>}
              {g.areas.map((a) => {
                const n = troubleIn(a);
                const names = namesIn(a);
                return (
                  <Fragment key={a.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPick(a.id);
                        setSel(null);
                      }}
                      aria-current={a.id === area?.id}
                      className={clsx('flex w-auto shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-left text-sm font-semibold 2xl:w-full 2xl:whitespace-normal', a.id === area?.id ? 'bg-brand-50 text-brand-800' : 'hover:bg-slate-100')}
                    >
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: hex(a.color) }} />
                      <span className="min-w-0 truncate">{a.name}</span>
                      <span className={clsx('ml-auto shrink-0 text-xs', n ? 'font-bold text-red-600' : 'font-medium text-slate-500')}>{n ? `${n} sorunlu` : a.spots.length}</span>
                    </button>
                    {/* Alanın altında tahtaların adları (geniş ekranda); dokununca alan açılır, tahta seçilir */}
                    {names.length > 0 && (
                      <ul className="hidden pb-1 pl-7 pr-1 2xl:block">
                        {names.map((b) => (
                          <li key={b.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setPick(a.id);
                                setSel(b.id);
                              }}
                              className={clsx('flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs', sel === b.id ? 'bg-slate-100 font-bold text-ink' : 'text-slate-600 hover:bg-slate-100')}
                            >
                              <span className="size-2 shrink-0 rounded-full" style={{ background: PLAN_STATE_COLOR[planState(b)], boxShadow: planState(b) === 'offline' ? 'inset 0 0 0 1px #94a3b8' : undefined }} />
                              <span className="min-w-0 truncate">{b.name}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Fragment>
                );
              })}
            </div>
          ))}
        </nav>
        {area && (
          <div className="min-w-0 space-y-3">
            <Card className="p-4 sm:p-5">
              <AreaHead area={area} count={area.spots.length} trouble={troubleIn(area)} />
              <Room area={area} spots={area.spots} boxW={area.boxW} byId={byId} selected={sel} onBox={(id) => setSel(sel === id ? null : id)} />
              {namesIn(area).length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-1.5 2xl:hidden" aria-label={`${area.name} tahtaları`}>
                  {namesIn(area).map((b) => (
                    <li key={b.id}>
                      <button type="button" onClick={() => setSel(sel === b.id ? null : b.id)} className={clsx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1', sel === b.id ? 'bg-slate-100 ring-slate-300' : 'ring-slate-200 hover:bg-slate-100')}>
                        <span className="size-2 shrink-0 rounded-full" style={{ background: PLAN_STATE_COLOR[planState(b)], boxShadow: planState(b) === 'offline' ? 'inset 0 0 0 1px #94a3b8' : undefined }} />
                        {b.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                {(['locked', 'open', 'exam', 'offline', 'trouble'] as const).map((s) => (
                  <span key={s} className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full" style={{ background: PLAN_STATE_COLOR[s], boxShadow: s === 'offline' ? 'inset 0 0 0 1px #94a3b8' : undefined }} />
                    {PLAN_STATE_LABEL[s]}
                  </span>
                ))}
              </div>
            </Card>
            {selected && (
              <div className="relative max-w-sm">
                <IconButton label="Kapat" className="absolute -right-2 -top-2 z-10 bg-elevated shadow ring-1 ring-slate-200" onClick={() => setSel(null)}>
                  <X className="size-4" />
                </IconButton>
                {detail(selected)}
              </div>
            )}
          </div>
        )}
      </div>
      {printing && <PrintPlan areas={printable.filter((a) => printing.includes(a.id))} byId={byId} />}
    </div>
  );
}

/* ---------------- Yazdırma (A: yatay A4, sayfada tek alan) ---------------- */

type PrintArea = Pick<PlanArea, 'name' | 'color' | 'doors' | 'imageUrl' | 'items' | 'building'> & { id: string; spots: Spot[]; boxW: number };

/** "Yazdır" menüsü: seçili alan ya da bütün plan */
function PrintMenu({ current, total, onPrint }: { current: string | null; total: number; onPrint: (all: boolean) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const item = (label: string, all: boolean) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onPrint(all);
      }}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold text-ink hover:bg-slate-100 dark:hover:bg-white/10"
    >
      <Printer className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
  return (
    <>
      <span ref={ref} className="inline-flex">
        <Button variant="secondary" size="sm" icon={<Printer className="size-4" />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          Yazdır
        </Button>
      </span>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={220}>
        <div role="menu" className="grid gap-0.5">
          {current && item('Bu alanı yazdır', false)}
          {item(`Bütün planı yazdır (${total})`, true)}
        </div>
      </Popover>
    </>
  );
}

/** Yazdırılacak alanlar seçilince sayfa çizilir, yazdırma penceresi açılır, kapanınca temizlenir */
function usePrint() {
  const [ids, setIds] = useState<string[] | null>(null);
  useEffect(() => {
    if (!ids) return;
    const done = () => setIds(null);
    window.addEventListener('afterprint', done, { once: true });
    const t = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('afterprint', done);
    };
  }, [ids]);
  return [ids, setIds] as const;
}

const areaTitle = (a: Pick<PlanArea, 'name' | 'building'>) => (a.building?.trim() ? `${a.building.trim()} · ${a.name}` : a.name).toLocaleUpperCase('tr');

function PrintPlan({ areas, byId }: { areas: PrintArea[]; byId: Map<string, PlanBoard> }) {
  const school = useSchool().data;
  const name = school ? schoolFullName(school.name, school.settings?.schoolType) : '';
  const date = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  // Sayfanın geri kalanı yazdırmada yer kaplamasın diye body'nin doğrudan altına çizilir, diğerleri gizlenir
  return createPortal(
    <div id="plan-print" className="hidden" aria-hidden>
      <style>{`@media print {
        @page { size: A4 landscape; margin: 10mm; }
        html, body { background: #ffffff !important; }
        body > *:not(#plan-print) { display: none !important; }
        #plan-print { display: block !important; width: 100%; color: #1e2433; background: #ffffff; }
        #plan-print .page { break-after: page; height: 188mm; overflow: hidden; }
        #plan-print .page:last-child { break-after: auto; }
        #plan-print * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }`}</style>
      {areas.map((a, i) => {
        const types = PLAN_ITEM_TYPES.filter((t) => t !== 'hall' && t !== 'text' && t !== 'room' && (a.items ?? []).some((it) => it.type === t));
        return (
          <div key={a.id} className="page flex flex-col gap-3" style={{ ['--color-surface' as string]: '#ffffff', ['--color-elevated' as string]: '#ffffff', ['--color-ink' as string]: '#1e2433' }}>
            <div className="flex items-end gap-4 border-b-2 border-slate-800 pb-2">
              <span className="h-12 w-1.5 shrink-0 rounded" style={{ background: hex(a.color) }} />
              <div className="min-w-0">
                <div className="text-xs font-bold tracking-wide text-slate-500">{name.toLocaleUpperCase('tr')}</div>
                <div className="text-2xl leading-tight font-extrabold">{areaTitle(a)}</div>
                <div className="text-xs text-slate-600">
                  {a.spots.length} etkileşimli tahta · {date}
                </div>
              </div>
              <div className="ml-auto flex max-w-[50%] flex-wrap justify-end gap-x-4 gap-y-1 text-2xs text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-5 rounded-sm border-2 border-indigo-500" /> Tahta
                </span>
                {a.doors.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-1.5 w-5 rounded bg-rose-600" /> Giriş
                  </span>
                )}
                {types.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1.5">
                    <ItemIcon type={t} /> {PLAN_ITEM_LABELS[t]}
                  </span>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <Room area={a} spots={a.spots} boxW={a.boxW} byId={byId} print />
            </div>
            <div className="flex justify-between text-2xs text-slate-500">
              <span>Okulyayın · Etkileşimli tahta krokisi</span>
              <span>
                Sayfa {i + 1} / {areas.length}
              </span>
            </div>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/* ---------------- Düzenleme ---------------- */

interface EditArea {
  key: string;
  name: string;
  building: string;
  color: PlanColor;
  doors: PlanDoor[];
  items: PlanItem[];
  imageUrl: string | null;
  spots: Spot[];
  /** Kendiliğinden dizilmiş alandan geldiyse ilk hâli: ad değişince sunucu tahtaların katına ya da alanına yazar */
  origin?: { id: string; name: string };
}

let seq = 0;
const newKey = () => `yeni-${Date.now()}-${++seq}`;

function PlanEditor<B extends PlanBoard>({ boards, built, initial, onClose }: { boards: B[]; built: BuiltArea[]; /** İzlemede açık olan alan: düzenleme onunla açılır */ initial: string | null; onClose: () => void }) {
  const path = useSchoolPath('boards');
  const { schoolId } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const byId = useMemo(() => new Map<string, PlanBoard>(boards.map((b) => [b.id, b])), [boards]);
  // Kendiliğinden dizilmiş plan düzenlenince okulun alanlarına dönüşür (yerleştirilmemişler hariç)
  // Kendiliğinden dizilmiş alanlar yeni anahtar alır; izlemede açık olan alanın anahtarı burada tutulur
  const startKey = useRef<string | null>(null);
  const [areas, setAreas] = useState<EditArea[]>(() =>
    built
      .filter((a) => a.id !== PLAN_AUTO_UNPLACED)
      .map((a) => {
        const k = a.auto ? newKey() : a.id;
        if (a.id === initial) startKey.current = k;
        return { a, k };
      })
      .map(({ a, k }) => ({
        key: k,
        name: a.name,
        building: a.building ?? '',
        color: a.color,
        doors: a.doors,
        // "Planı düzenle"ye ilk basılınca kendiliğinden düzen boş başlar (koridor ve oda eklenmez)
        items: (a.items ?? []).map((it) => ({ ...it })),
        imageUrl: a.imageUrl,
        spots: a.spots.map((s) => ({ ...s })),
        origin: a.auto ? { id: a.id, name: a.name } : undefined,
      })),
  );
  const [key, setKey] = useState<string | null>(() => startKey.current ?? areas[0]?.key ?? null);
  const [sel, setSel] = useState<{ box: string } | { door: number } | { item: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [guides, setGuides] = useState<Guides | null>(null);
  const [printing, setPrinting] = usePrint();
  const roomRef = useRef<HTMLDivElement>(null);
  const area = areas.find((a) => a.key === key) ?? null;
  const placed = new Set(areas.flatMap((a) => a.spots.map((s) => s.boardId)));
  const waiting = boards.filter((b) => !placed.has(b.id)).sort((a, b) => planBoxText(a, classLabel).main.localeCompare(planBoxText(b, classLabel).main, 'tr', { numeric: true }));
  const buildings = [...new Set(areas.map((a) => a.building.trim()).filter(Boolean))];

  const change = (fn: (a: EditArea) => EditArea) => {
    if (!area) return;
    setAreas((list) => list.map((a) => (a.key === area.key ? fn(a) : a)));
    setDirty(true);
  };

  /** Sürükleme: imleç ile kutunun ortası arasındaki fark korunur; kutu alanın dışına çıkmaz */
  const drag = (e: React.PointerEvent, start: { x: number; y: number }, size: { w: number; h: number }, move: (x: number, y: number) => void) => {
    const room = roomRef.current;
    if (!room) return;
    e.preventDefault();
    const r = room.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / r.width) * 100 - start.x;
    const dy = ((e.clientY - r.top) / r.height) * 100 - start.y;
    const onMove = (ev: PointerEvent) => {
      const x = ((ev.clientX - r.left) / r.width) * 100 - dx;
      const y = ((ev.clientY - r.top) / r.height) * 100 - dy;
      move(Math.round(bounded(x, size.w) * 10) / 10, Math.round(bounded(y, size.h) * 10) / 10);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGuides(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /** Hizalama kılavuzu için alandaki diğer öğe ve tahtaların dikdörtgenleri (sol üst köşe, %) */
  const othersOf = (skip: string): Rect[] => {
    if (!area) return [];
    const bw = fitBoxW(area.spots);
    return [
      ...area.items.filter((it) => it.id !== skip).map((it) => ({ x: it.x, y: it.y, w: it.w, h: it.h })),
      ...area.spots
        .filter((sp) => sp.boardId !== skip)
        .map((sp) => {
          const z = boxSize(bw, sp.vertical);
          return { x: sp.x - z.w / 2, y: sp.y - z.h / 2, w: z.w, h: z.h };
        }),
    ];
  };

  const onBoxDown = (id: string, e: React.PointerEvent) => {
    const s = area?.spots.find((x) => x.boardId === id);
    if (!s) return;
    setSel({ box: id });
    const size = boxSize(fitBoxW(area!.spots), s.vertical);
    const others = othersOf(id);
    drag(e, s, size, (x, y) => {
      const snap = snapRect({ x: x - size.w / 2, y: y - size.h / 2, w: size.w, h: size.h }, others, 'move');
      setGuides(snap.guides);
      const cx = r1(bounded(snap.r.x + size.w / 2, size.w));
      const cy = r1(bounded(snap.r.y + size.h / 2, size.h));
      change((a) => ({ ...a, spots: a.spots.map((p) => (p.boardId === id ? { ...p, x: cx, y: cy } : p)) }));
    });
  };
  const onDoorDown = (i: number, e: React.PointerEvent) => {
    const d = area?.doors[i];
    if (!d) return;
    setSel({ door: i });
    drag(e, d, { w: 0, h: 0 }, (x, y) => change((a) => ({ ...a, doors: a.doors.map((p, j) => (j === i ? { ...p, x, y } : p)) })));
  };

  /** Öğe sürükleme: sol üst köşe taşınır, öğe alanın dışına çıkmaz */
  const onItemDown = (id: string, e: React.PointerEvent) => {
    const it = area?.items.find((x) => x.id === id);
    const room = roomRef.current;
    if (!it || !room) return;
    e.preventDefault();
    setSel({ item: id });
    const r = room.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / r.width) * 100 - it.x;
    const dy = ((e.clientY - r.top) / r.height) * 100 - it.y;
    const others = othersOf(id);
    const onMove = (ev: PointerEvent) => {
      const snap = snapRect({ x: ((ev.clientX - r.left) / r.width) * 100 - dx, y: ((ev.clientY - r.top) / r.height) * 100 - dy, w: it.w, h: it.h }, others, 'move');
      setGuides(snap.guides);
      const x = r1(Math.min(100 - it.w, Math.max(0, snap.r.x)));
      const y = r1(Math.min(100 - it.h, Math.max(0, snap.r.y)));
      change((a) => ({ ...a, items: a.items.map((p) => (p.id === id ? { ...p, x, y } : p)) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGuides(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  /** Sağ alt köşedeki tutamakla boyutlandırma */
  const onItemResize = (id: string, e: React.PointerEvent) => {
    const it = area?.items.find((x) => x.id === id);
    const room = roomRef.current;
    if (!it || !room) return;
    e.preventDefault();
    const r = room.getBoundingClientRect();
    const others = othersOf(id);
    const onMove = (ev: PointerEvent) => {
      const snap = snapRect({ x: it.x, y: it.y, w: ((ev.clientX - r.left) / r.width) * 100 - it.x, h: ((ev.clientY - r.top) / r.height) * 100 - it.y }, others, 'resize');
      setGuides(snap.guides);
      const w = r1(Math.min(100 - it.x, Math.max(2, snap.r.w)));
      const h = r1(Math.min(100 - it.y, Math.max(2, snap.r.h)));
      change((a) => ({ ...a, items: a.items.map((p) => (p.id === id ? { ...p, w, h } : p)) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGuides(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  /** Girişin uçlarındaki tutamakla boyutu: giriş ortada kalır, iki yana eşit uzar */
  const onDoorResize = (i: number, e: React.PointerEvent) => {
    const d = area?.doors[i];
    const room = roomRef.current;
    if (!d || !room) return;
    e.preventDefault();
    const r = room.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const p = d.vertical ? ((ev.clientY - r.top) / r.height) * 100 - d.y : ((ev.clientX - r.left) / r.width) * 100 - d.x;
      const size = r1(Math.min(100, Math.max(PLAN_DOOR_MIN, 2 * Math.abs(p))));
      change((a) => ({ ...a, doors: a.doors.map((q, j) => (j === i ? { ...q, size } : q)) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGuides(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  /** Soldaki listeden öğe ekler: alanın ortasına, seçili gelir */
  const addItem = (type: PlanItemType) => {
    if (!area) return;
    if (area.items.length >= PLAN_ITEM_MAX) return toast.error(`Bir alanda en çok ${PLAN_ITEM_MAX} öğe olabilir.`);
    const last = SAME_SIZE_TYPES.includes(type) ? area.items.findLast((x) => x.type === type) : undefined;
    const d = { ...PLAN_ITEM_DEFAULTS[type], ...(last ? { w: last.w, h: last.h } : {}) };
    const n = area.items.filter((x) => x.type === type).length;
    const it: PlanItem = { id: newKey(), type, w: d.w, h: d.h, x: Math.round((50 - d.w / 2 + (n % 5) * 3) * 10) / 10, y: Math.round((50 - d.h / 2 + (n % 5) * 3) * 10) / 10, name: type === 'room' ? `Oda ${n + 1}` : d.name };
    change((a) => ({ ...a, items: [...a.items, it] }));
    setSel({ item: it.id });
  };
  /** Döndürür: ekrandaki şekil 90° çevrilir (alan oranı hesaba katılır) */
  const setRoomDoor = (id: string, door: PlanItem['door']) => change((a) => ({ ...a, items: a.items.map((p) => (p.id === id ? { ...p, door } : p)) }));
  const rotateItem = (id: string) =>
    change((a) => ({
      ...a,
      items: a.items.map((p) => {
        if (p.id !== id) return p;
        const w = Math.min(100, Math.round((p.h / PLAN_ASPECT) * 10) / 10);
        const h = Math.min(100, Math.round(p.w * PLAN_ASPECT * 10) / 10);
        const door = p.door ? { ...p.door, side: TURN_SIDE[p.door.side] } : p.door;
        return { ...p, w, h, x: Math.min(p.x, 100 - w), y: Math.min(p.y, 100 - h), ...(door !== undefined ? { door } : {}) };
      }),
    }));
  /** Seçilen öğenin boyutu aynı türden öğelere: kaydedilmeden kalıcı olmaz, "Geri al" ile döner */
  const sameSize = (id: string) => {
    if (!area) return;
    const k = area.key;
    const model = area.items.find((x) => x.id === id);
    if (!model) return;
    const before = area.items;
    const after = before.map((p) => (p.id !== id && p.type === model.type ? sizedLike(p, model) : p));
    const changed = after.filter((p, i) => p !== before[i] && (p.w !== before[i]!.w || p.h !== before[i]!.h || p.x !== before[i]!.x || p.y !== before[i]!.y)).length;
    if (!changed) return toast.success('Hepsi zaten bu boyutta');
    change((a) => ({ ...a, items: after }));
    toast.success(`${changed} ${SAME_SIZE_OF[model.type]} boyutu değişti`, {
      label: 'Geri al',
      onClick: () => {
        setAreas((list) => list.map((a) => (a.key === k ? { ...a, items: before } : a)));
        setDirty(true);
      },
    });
  };
  /** Tek öğe kaldırma küçük iş: hemen kalkar, "Geri al" ile döner (KURALLAR 3.5, seviye 1) */
  const removeItem = (id: string) => {
    if (!area) return;
    const k = area.key;
    const i = area.items.findIndex((x) => x.id === id);
    const it = area.items[i];
    if (!it) return;
    change((a) => ({ ...a, items: a.items.filter((x) => x.id !== id) }));
    setSel(null);
    toast.success(`${PLAN_ITEM_LABELS[it.type]} kaldırıldı`, {
      label: 'Geri al',
      onClick: () => {
        setAreas((list) => list.map((a) => (a.key === k ? { ...a, items: [...a.items.slice(0, i), it, ...a.items.slice(i)] } : a)));
        setDirty(true);
      },
    });
  };
  /** Alanın bütün öğeleri: toplu iş, basılı tutarak */
  const clearItems = async () => {
    if (!area) return;
    if (!(await confirm({ title: 'Bütün öğeler kaldırılsın mı?', message: `“${area.name}” alanındaki ${area.items.length} öğe kalkar. Tahtalar ve girişler yerinde kalır. Kaydetmeden çıkarsanız kaldırılmaz.`, tone: 'danger', hold: true, holdLabel: 'Kaldırmak için basılı tutun' }))) return;
    change((a) => ({ ...a, items: [] }));
    setSel(null);
  };

  /** Bekleyen tahtayı alana koyar: boş bir yere (üst sıra, sonra alt sıra, sonra orta) */
  const place = (id: string) => {
    if (!area) return;
    const free = [22, 78, 50].flatMap((y) => [17, 39, 61, 83].map((x) => ({ x, y }))).find((p) => !area.spots.some((s) => Math.abs(s.x - p.x) < fitBoxW(area.spots) && Math.abs(s.y - p.y) < BOX_H));
    const p = free ?? { x: 50, y: 50 };
    change((a) => ({ ...a, spots: [...a.spots, { boardId: id, x: p.x, y: p.y, vertical: false }] }));
    setSel({ box: id });
  };

  const addArea = () => {
    const a: EditArea = { key: newKey(), name: `Yeni alan ${areas.length + 1}`, building: area?.building ?? '', color: PLAN_COLOR_KEYS[areas.length % PLAN_COLOR_KEYS.length]!, doors: [{ x: 0, y: 50, vertical: true }], items: [], imageUrl: null, spots: [] };
    setAreas((l) => [...l, a]);
    setKey(a.key);
    setSel(null);
    setDirty(true);
  };
  const removeArea = () => {
    if (!area) return;
    const rest = areas.filter((a) => a.key !== area.key);
    setAreas(rest);
    setKey(rest[0]?.key ?? null);
    setSel(null);
    setDirty(true);
  };
  const moveArea = (dir: -1 | 1) => {
    if (!area) return;
    const i = areas.findIndex((a) => a.key === area.key);
    const j = i + dir;
    if (j < 0 || j >= areas.length) return;
    const next = [...areas];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setAreas(next);
    setDirty(true);
  };

  const save = async () => {
    const empty = areas.find((a) => !a.name.trim());
    if (empty) return toast.error('Her alanın bir adı olmalı.');
    setBusy(true);
    try {
      await api(`${path}/plan`, {
        method: 'PUT',
        body: {
          areas: areas.map((a) => ({ key: a.key, name: a.name.trim(), building: a.building.trim() || null, color: a.color, doors: a.doors, items: alignItems(a.items).map((it) => ({ ...it, name: it.name?.trim() || null })), imageUrl: a.imageUrl, origin: a.origin ?? null })),
          boards: areas.flatMap((a) => a.spots.map((s) => ({ id: s.boardId, area: a.key, x: s.x, y: s.y, vertical: s.vertical }))),
        },
      });
      await qc.invalidateQueries({ queryKey: [schoolId, 'boards'] });
      toast.success('Kat planı kaydedildi');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Kaydedilemedi'));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (dirty && !(await confirm({ title: 'Değişiklikler kaydedilmesin mi?', message: 'Plandaki değişiklikler silinir.', tone: 'warning', confirmLabel: 'Kaydetmeden çık' }))) return;
    onClose();
  };

  const printAreas: PrintArea[] = planBuildings(areas.map((a) => ({ ...a, id: a.key, boxW: fitBoxW(a.spots) })), OTHER).flatMap((g) => g.areas);

  const selBox = sel && 'box' in sel ? area?.spots.find((s) => s.boardId === sel.box) : undefined;
  const selDoor = sel && 'door' in sel ? sel.door : null;
  const selItem = sel && 'item' in sel ? area?.items.find((x) => x.id === sel.item) : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-extrabold">Planı düzenle</h2>
        {printAreas.length > 0 && (
          <PrintMenu
            current={area ? areaTitle(area) : null}
            total={printAreas.length}
            onPrint={(all) => {
              if (dirty) return toast.error('Yazdırmadan önce planı kaydedin.');
              setPrinting(all ? printAreas.map((a) => a.id) : [area!.key]);
            }}
          />
        )}
        <Button variant="secondary" size="sm" onClick={() => void cancel()}>
          Vazgeç
        </Button>
        <Button size="sm" loading={busy} disabled={busy} onClick={() => void save()}>
          Kaydet
        </Button>
      </div>
      <div className="grid gap-3">
        <nav aria-label="Alanlar" className="flex flex-wrap gap-1 rounded-2xl bg-surface p-1.5 ring-1 ring-slate-200">
          {areas.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={() => {
                setKey(a.key);
                setSel(null);
              }}
              className={clsx('flex max-w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-semibold', a.key === key ? 'bg-brand-50 text-brand-800' : 'hover:bg-slate-100')}
            >
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: hex(a.color) }} />
              <span className="min-w-0 truncate">{a.building ? `${a.building} · ${a.name}` : a.name}</span>
              <span className="text-xs font-medium text-slate-500">{a.spots.length}</span>
            </button>
          ))}
          <button type="button" onClick={addArea} className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-bold text-brand-700 hover:bg-brand-50">
            <Plus className="size-4" /> Alan ekle
          </button>
        </nav>
        <Card className="min-w-0 p-4 sm:p-5">
          {area ? (
            <>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <AreaHead area={area} count={area.spots.length} />
                </div>
                {/* Alanı sil başlığın yanında: sayfanın en altındaki simge gözden kaçıyordu */}
                <Button
                  variant="delete"
                  size="sm"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    const ok = await confirm({ title: `“${area.name}” alanı silinsin mi?`, message: 'Alandaki tahtalar yerleştirilmemiş tahtalara döner. Kaydetmeden çıkarsanız silinmez.', tone: 'danger', confirmLabel: 'Sil' });
                    if (ok) removeArea();
                  }}
                >
                  Alanı sil
                </Button>
              </div>
              <div className="@container"><div className="grid gap-3 @4xl:grid-cols-[8.5rem_minmax(0,1fr)_15rem]">
                {/* Tasarım A: solda öğe listesi, ortada kroki, sağda seçilenin ayarları */}
                <div className="flex flex-wrap content-start gap-1.5 @4xl:flex-col" aria-label="Öğe ekle">
                  <div className="w-full text-xs font-semibold text-slate-500">Ekle</div>
                  {PLAN_ITEM_TYPES.map((t) => (
                    <button key={t} type="button" onClick={() => addItem(t)} className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-left text-sm font-semibold ring-1 ring-slate-200 hover:bg-slate-50 dark:hover:bg-white/5">
                      <ItemIcon type={t} />
                      {PLAN_ITEM_LABELS[t]}
                    </button>
                  ))}
                  <button type="button" disabled={area.doors.length >= 6} onClick={() => change((a) => ({ ...a, doors: [...a.doors, { x: 50, y: 100, vertical: false }] }))} className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-left text-sm font-semibold ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-white/5">
                    <span className="inline-block h-1.5 w-4 rounded bg-rose-600" /> Giriş
                  </button>
                </div>
                <div className="min-w-0">
                  <Room roomRef={roomRef} area={area} spots={area.spots} boxW={fitBoxW(area.spots)} byId={byId} selected={selBox?.boardId ?? null} onDown={onBoxDown} onDoorDown={onDoorDown} selectedDoor={selDoor} selectedItem={selItem?.id ?? null} onItemDown={onItemDown} onItemResize={onItemResize} onDoorResize={onDoorResize} guides={guides} />
                  <p className="mt-2 text-xs text-slate-500">Tahtaları, girişleri ve öğeleri sürükleyerek taşıyın. Seçilen öğe sağ alt köşesinden büyütülür.</p>
                </div>
                <div className="grid content-start gap-3">
                  {!selBox && selDoor === null && !selItem && <p className="text-sm text-slate-500">Ayarlarını görmek için krokide bir öğeye, tahtaya ya da girişe dokunun.</p>}
                  {selItem && (
                    <div className="grid gap-2 rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200">
                      <div className="text-sm font-bold">{PLAN_ITEM_LABELS[selItem.type]}</div>
                      {(PLAN_ITEM_NAMED.includes(selItem.type) || selItem.type === 'lift') && (
                        <Field label={selItem.type === 'wc' ? 'Kimin için' : 'Adı'}>
                          {(id) => <Input id={id} value={selItem.name ?? ''} maxLength={40} onChange={(e) => change((a) => ({ ...a, items: a.items.map((p) => (p.id === selItem.id ? { ...p, name: e.target.value } : p)) }))} placeholder={ITEM_PLACEHOLDER[selItem.type]} />}
                        </Field>
                      )}
                      {selItem.type === 'room' && (
                        <div className="grid gap-1.5">
                          <span className="text-xs font-semibold text-slate-500">Kapı</span>
                          <Segmented<PlanRoomDoorSide | ''>
                            value={selItem.door?.side ?? ''}
                            onChange={(v) => setRoomDoor(selItem.id, v ? { side: v, at: selItem.door?.at ?? 50 } : null)}
                            options={[
                              { value: '', label: 'Yok' },
                              { value: 'top', label: 'Üst' },
                              { value: 'right', label: 'Sağ' },
                              { value: 'bottom', label: 'Alt' },
                              { value: 'left', label: 'Sol' },
                            ]}
                          />
                          {selItem.door && (
                            <label className="grid gap-1 text-xs font-semibold text-slate-500">
                              Kapının yeri
                              <input type="range" min={0} max={100} step={1} value={selItem.door.at} onChange={(e) => setRoomDoor(selItem.id, { side: selItem.door!.side, at: Number(e.target.value) })} className="w-full accent-brand-600" />
                            </label>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {selItem.type !== 'text' && selItem.type !== 'lift' && (
                          <Button variant="secondary" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => rotateItem(selItem.id)}>
                            Döndür
                          </Button>
                        )}
                        <Button variant="delete" size="sm" onClick={() => removeItem(selItem.id)}>
                          Kaldır
                        </Button>
                      </div>
                      {SAME_SIZE_TYPES.includes(selItem.type) && area.items.filter((x) => x.type === selItem.type).length > 1 && (
                        <Button variant="secondary" size="sm" icon={<Copy className="size-4" />} onClick={() => sameSize(selItem.id)}>
                          {`Bu boyutu bütün ${SAME_SIZE_TO[selItem.type]} uygula (${area.items.filter((x) => x.type === selItem.type).length})`}
                        </Button>
                      )}
                    </div>
                  )}
                  {selBox && (
                    <div className="grid gap-2 rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200">
                      <div className="truncate text-sm font-bold">{planBoxText(byId.get(selBox.boardId)!, classLabel).main}</div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => change((a) => ({ ...a, spots: a.spots.map((p) => (p.boardId === selBox.boardId ? { ...p, vertical: !p.vertical } : p)) }))}>
                          {selBox.vertical ? 'Yatay yap' : 'Dik yap'}
                        </Button>
                        <Button
                          variant="delete"
                          size="sm"
                          onClick={() => {
                            change((a) => ({ ...a, spots: a.spots.filter((p) => p.boardId !== selBox.boardId) }));
                            setSel(null);
                          }}
                        >
                          Plandan çıkar
                        </Button>
                      </div>
                    </div>
                  )}
                  {selDoor !== null && area.doors[selDoor] && (
                    <div className="grid gap-2 rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200">
                      <div className="text-sm font-bold">Giriş</div>
                      <div className="grid gap-1">
                        <span className="text-xs font-semibold text-slate-500">Boyut</span>
                        <Segmented<PlanDoorPreset | ''>
                          value={doorPreset(area.doors[selDoor])}
                          onChange={(v) => v && change((a) => ({ ...a, doors: a.doors.map((d, j) => (j === selDoor ? { ...d, size: d.vertical ? PLAN_DOOR_SIZES[v].v : PLAN_DOOR_SIZES[v].h } : d)) }))}
                          options={[
                            { value: 'narrow', label: 'Dar' },
                            { value: 'medium', label: 'Orta' },
                            { value: 'wide', label: 'Geniş' },
                          ]}
                        />
                        <span className="text-xs text-slate-500">İnce ayar için girişin uçlarındaki tutamakları sürükleyin.</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => change((a) => ({ ...a, doors: a.doors.map((d, j) => (j === selDoor ? turnDoor(d) : d)) }))}>
                          Çevir
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => change((a) => ({ ...a, doors: a.doors.map((d, j) => (j === selDoor ? { ...d, labelFlip: !d.labelFlip } : d)) }))}>
                          Yazıyı öbür yana al
                        </Button>
                        <Button
                          variant="delete"
                          size="sm"
                          onClick={() => {
                            change((a) => ({ ...a, doors: a.doors.filter((_, j) => j !== selDoor) }));
                            setSel(null);
                          }}
                        >
                          Girişi kaldır
                        </Button>
                      </div>
                    </div>
                  )}
                  {area.items.length > 0 && (
                    <Button variant="delete" size="sm" onClick={() => void clearItems()}>
                      Bütün öğeleri kaldır ({area.items.length})
                    </Button>
                  )}
                </div>
              </div></div>
            </>
          ) : (
            <p className="text-sm text-slate-500">Alan yok. Soldan "Alan ekle" ile başlayın.</p>
          )}
        </Card>
        {area && (
          <div className="grid content-start gap-4 rounded-2xl bg-surface p-4 ring-1 ring-slate-200 md:grid-cols-2">
            <Field label="Alan adı">{(id) => <Input id={id} value={area.name} maxLength={60} onChange={(e) => change((a) => ({ ...a, name: e.target.value }))} placeholder="ör. Kat 1, Elektrik atölyesi" />}</Field>
            <Field label="Bina" help="Aynı binanın alanları listede birlikte durur.">
              {(id) => (
                <>
                  <Input id={id} list="plan-buildings" value={area.building} maxLength={40} onChange={(e) => change((a) => ({ ...a, building: e.target.value }))} placeholder="ör. Ana bina" />
                  <datalist id="plan-buildings">
                    {buildings.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <div>
              <div className="mb-1.5 text-sm font-semibold text-slate-700">Renk</div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Alan rengi">
                {PLAN_COLOR_KEYS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={area.color === c} aria-label={c} onClick={() => change((a) => ({ ...a, color: c }))} className={clsx('size-7 rounded-full ring-offset-2 ring-offset-surface', area.color === c ? 'ring-2 ring-ink' : 'ring-1 ring-slate-200')} style={{ background: hex(c) }} />
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => moveArea(-1)} disabled={areas[0]?.key === area.key}>
                Yukarı
              </Button>
              <Button variant="secondary" size="sm" onClick={() => moveArea(1)} disabled={areas.at(-1)?.key === area.key}>
                Aşağı
              </Button>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-semibold text-slate-700">Yerleştirilmemiş tahtalar</div>
              {waiting.length ? (
                <div className="flex max-h-44 flex-wrap gap-1.5 overflow-auto">
                  {waiting.map((b) => (
                    <button key={b.id} type="button" onClick={() => place(b.id)} className="rounded-lg border-2 bg-elevated px-2 py-1 text-xs font-semibold hover:shadow" style={{ borderColor: hex(area.color) }}>
                      {planBoxText(b, classLabel).main}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">Bütün tahtalar yerleşti.</p>
              )}
              {waiting.length > 0 && <p className="mt-1 text-xs text-slate-500">Dokunun: tahta bu alana gelir, sonra sürükleyin.</p>}
            </div>
            <div>
              <div className="mb-1.5 text-sm font-semibold text-slate-700">Kroki resmi (isteğe bağlı)</div>
              <ImageUpload value={area.imageUrl} onChange={(url) => change((a) => ({ ...a, imageUrl: url }))} hint="Krokinin bu alanı (PNG ya da JPG). Arkada soluk durur, tahtaları üstüne yerleştirirsiniz." aspect="aspect-[68/36]" />
            </div>
          </div>
        )}
      </div>
      {printing && <PrintPlan areas={printAreas.filter((a) => printing.includes(a.id))} byId={byId} />}
    </div>
  );
}
