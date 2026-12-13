'use client';

// The paper, drawn on a canvas, with a layer on top for picking, moving, sizing and turning flowers
// and vases, and for dropping flowers from the Garden.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cyanotypeTone, drawBouquet, fromItem, itemAt, itemSize, snapMove, toItem, type Guides, type Item } from '@/lib/bouquet-studio/bouquet';
import { solidAt } from '@/lib/bouquet-studio/images';
import { vase as vaseShape } from '@/lib/bouquet-studio/vases';
import { cn } from '@/lib/utils';
import type { BouquetState } from './bouquet-studio';
import { makeSources, vasePath2D } from './sources';

export const FLOWER_DRAG = 'application/x-bouquet-flower';

type Drag =
  | { kind: 'move'; id: string; key: string; start: Item; px: number; py: number }
  | { kind: 'scale'; id: string; key: string; start: Item; d0: number }
  | { kind: 'rotate'; id: string; key: string; start: Item; a0: number };

let dragSeq = 0;

export function ArrangeStage({ s }: { s: BouquetState }) {
  const b = s.bouquet;
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropping, setDropping] = useState(false);
  const [guides, setGuides] = useState<Guides | null>(null);
  const sources = useMemo(() => makeSources(s.loaded, s.patternImages, 2000), [s.loaded, s.patternImages]);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  const pad = 32;
  const P = b?.paper ?? { w: 1, h: 1 };
  const k = Math.max(0, Math.min((box.w - 2 * pad) / P.w, (box.h - 2 * pad - 40) / P.h));
  const W = Math.round(P.w * k), H = Math.round(P.h * k);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !b || !W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    const ctx = c.getContext('2d', { willReadFrequently: s.preview })!;
    drawBouquet(ctx, b, c.width, c.height, sources, 'rgba(120,160,255,.6)');
    if (s.preview) {
      const img = ctx.getImageData(0, 0, c.width, c.height);
      cyanotypeTone(img.data);
      ctx.putImageData(img, 0, 0);
    }
  }, [b, W, H, sources, s.preview]);

  const sel = b?.items.find(it => it.id === s.selected) ?? null;

  // ---------- Keyboard ----------
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="slider"]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); return; }
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.removeItem(sel.id); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateItem(sel.id); }
      else if (e.key === 'Escape') s.setSelected(null);
      else if (e.key === ']') s.restack(sel.id, e.shiftKey ? Infinity : 1);
      else if (e.key === '[') s.restack(sel.id, e.shiftKey ? -Infinity : -1);
      else if (e.key.startsWith('Arrow') && !sel.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.002;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        s.setItem(sel.id, { x: sel.x + dx * (P.h / P.w), y: sel.y + dy }, `nudge-${sel.id}`);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s, sel, P.w, P.h]);

  if (!b) return <main ref={wrap} className="min-h-0 flex-1" />;

  // ---------- Pointer ----------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const solid = (it: Item, u: number, v: number) => {
    if (it.kind === 'vase') return ctxForHit().isPointInPath(vasePath2D(it.ref), u * 100, v * 100);
    const l = s.loaded.get(it.ref);
    return l ? solidAt(l.hit, u, v) : true;
  };

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const handle = (e.target as HTMLElement).dataset.handle;
    const p = local(e);
    const key = `drag-${++dragSeq}`;
    if (handle && sel && !sel.locked) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const cx = sel.x * W, cy = sel.y * H;
      setDrag(handle === 'rotate'
        ? { kind: 'rotate', id: sel.id, key, start: sel, a0: Math.atan2(p.y - cy, p.x - cx) }
        : { kind: 'scale', id: sel.id, key, start: sel, d0: Math.hypot(p.x - cx, p.y - cy) });
      return;
    }
    // The selected item stays grabbable anywhere in its box, even between its stems.
    const inSel = sel && (() => { const q = toItem(sel, p.x, p.y, W, H); return q.u >= 0 && q.u <= 1 && q.v >= 0 && q.v <= 1; })();
    const hit = inSel ? sel : itemAt(b!.items, p.x, p.y, W, H, solid);
    s.setSelected(hit?.id ?? null);
    if (!hit || hit.locked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ kind: 'move', id: hit.id, key, start: hit, px: p.x, py: p.y });
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    const p = local(e), st = drag.start, cx = st.x * W, cy = st.y * H;
    if (drag.kind === 'move') {
      const moved = { ...st, x: st.x + (p.x - drag.px) / W, y: st.y + (p.y - drag.py) / H };
      // Edges and centres catch on the paper's middle and edges and on other pieces' centres; Alt moves freely.
      const snap = e.altKey ? null : snapMove(moved, b!.items.filter(it => it.id !== drag.id), W, H, 7);
      setGuides(snap && (snap.guides.v.length || snap.guides.h.length) ? snap.guides : null);
      s.setItem(drag.id, { x: snap?.x ?? moved.x, y: snap?.y ?? moved.y }, drag.key);
    } else if (drag.kind === 'scale') {
      const f = Math.hypot(p.x - cx, p.y - cy) / Math.max(1, drag.d0);
      s.setItem(drag.id, { h: Math.min(3, Math.max(0.02, st.h * f)) }, drag.key);
    } else {
      let rot = st.rot + (Math.atan2(p.y - cy, p.x - cx) - drag.a0) * 180 / Math.PI;
      rot = ((rot + 540) % 360) - 180;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      s.setItem(drag.id, { rot: Math.round(rot * 10) / 10 }, drag.key);
    }
  }
  function onPointerUp() {
    if (drag) s.endStep();
    setDrag(null);
    setGuides(null);
  }

  return (
    <main ref={wrap} className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-background">
      <div className="absolute top-3 right-3 z-10 flex gap-2">
        <Button
          variant={s.preview ? 'default' : 'outline'} size="sm" onClick={() => s.setPreview(!s.preview)}
          title="A guess at the finished cyanotype: dark prints deep blue, light stays paper white"
        >
          {s.preview ? <Eye /> : <EyeOff />}Cyanotype preview
        </Button>
      </div>
      <div
        className="relative touch-none select-none"
        style={{ width: W, height: H }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onDragOver={e => { if (e.dataTransfer.types.includes(FLOWER_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropping(true); } }}
        onDragLeave={() => setDropping(false)}
        onDrop={e => {
          const id = e.dataTransfer.getData(FLOWER_DRAG);
          setDropping(false);
          if (!id) return;
          e.preventDefault();
          const p = local(e);
          s.addFlower(id, p.x / W, p.y / H);
        }}
      >
        <canvas ref={canvas} className={cn('block shadow-2xl shadow-black/50', dropping && 'outline-2 outline-offset-4 outline-primary')} style={{ width: W, height: H }} />
        {guides && (
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width={W} height={H} aria-hidden>
            {guides.v.map(x => <line key={`v${x}`} x1={x} x2={x} y1={-8} y2={H + 8} stroke="#ff4fd8" strokeWidth={1} />)}
            {guides.h.map(y => <line key={`h${y}`} y1={y} y2={y} x1={-8} x2={W + 8} stroke="#ff4fd8" strokeWidth={1} />)}
          </svg>
        )}
        {sel && <Selection it={sel} W={W} H={H} dragging={!!drag} />}
        {!b.items.length && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center text-[13px] leading-relaxed text-white/60">
            <div>
              Add a vase from the panel, then drag flowers from your garden onto the paper.<br />
              Drag to move (pieces snap to the middle and edges; hold Alt to move freely)<br />
              Corner to resize · top handle to turn (Shift snaps)
            </div>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground tabular-nums">
        {b.name} · {b.items.length} {b.items.length === 1 ? 'piece' : 'pieces'}
        {sel && ` · selected ${sel.kind === 'vase' ? vaseShape(sel.ref).name.toLowerCase() : s.flowerMap.get(sel.ref)?.name ?? 'flower'}, ${(sel.h * P.h).toFixed(1)} in tall`}
      </p>
    </main>
  );
}

let hitCtx: CanvasRenderingContext2D | null = null;
function ctxForHit() {
  hitCtx ??= document.createElement('canvas').getContext('2d')!;
  return hitCtx;
}

/** The selected item's outline, with a corner handle to resize and a top handle to turn. */
function Selection({ it, W, H, dragging }: { it: Item; W: number; H: number; dragging: boolean }) {
  const { w, h } = itemSize(it, H);
  const corner = fromItem(it, it.flip ? 0 : 1, 1, W, H);
  const top = fromItem(it, 0.5, 0, W, H), a = it.rot * Math.PI / 180;
  const stalk = 22, rot = { x: top.x + Math.sin(a) * stalk, y: top.y - Math.cos(a) * stalk };
  const handle = 'absolute size-3.5 -translate-1/2 rounded-full border-2 border-white bg-primary shadow';
  return (
    <>
      <div
        className={cn('pointer-events-none absolute border border-dashed outline outline-1 outline-black/40', it.locked ? 'border-amber-300/80' : 'border-white/80')}
        style={{ left: it.x * W - w / 2, top: it.y * H - h / 2, width: w, height: h, transform: `rotate(${it.rot}deg)` }}
      />
      {!dragging && !it.locked && <>
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={W} height={H}>
          <line x1={top.x} y1={top.y} x2={rot.x} y2={rot.y} stroke="white" strokeOpacity={0.8} />
        </svg>
        <div data-handle="scale" title="Drag to resize" className={cn(handle, 'cursor-nwse-resize')} style={{ left: corner.x, top: corner.y }} />
        <div data-handle="rotate" title="Drag to turn (Shift snaps to 15°)" className={cn(handle, 'cursor-grab bg-white')} style={{ left: rot.x, top: rot.y }} />
      </>}
    </>
  );
}
