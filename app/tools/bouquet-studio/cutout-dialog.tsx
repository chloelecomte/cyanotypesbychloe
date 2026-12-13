'use client';

// Naming a flower and touching up its cut-out: how much background goes, and a brush to erase or
// keep what the automatic removal got wrong.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, Hand, Loader2, Paintbrush, RotateCcw, Scissors } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { EDIT_AUTO, EDIT_ERASE, EDIT_KEEP, paintStroke, unmixEdges, type CutSettings } from '@/lib/bouquet-studio/cutout';
import type { Flower, GardenRepo } from '@/lib/bouquet-studio/garden-store';
import { analyze, editsFromBlob, openWork, recut, splitScan, type Draft, type Work } from '@/lib/bouquet-studio/images';
import { cn } from '@/lib/utils';
import { SliderRow, SubHeading, Tip } from '../negative-studio/controls';
import { useConfirm } from '../negative-studio/confirm';
import { CHECKER } from './garden';

/** What the editor saves: the name and notes, and a new cut-out (null when only the text changed). */
export type FlowerChange = {
  name: string; notes: string; cut: CutSettings;
  cutout: { blob: Blob; w: number; h: number } | null; edits: Blob | null;
};
type Props = {
  flower: Flower | null; repo: GardenRepo; onClose: () => void;
  onSave: (f: Flower, c: FlowerChange) => Promise<void>;
  onSplit: (f: Flower, drafts: Draft[]) => Promise<void>;
};

type Tool = 'look' | 'erase' | 'keep';
const onItem = 'data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';
const VIEW_BGS = [['checker', 'Checkerboard'], ['#000000', 'Black'], ['#ffffff', 'White']] as const;
/** How much of what's removed still shows, faintly, while it can be brought back. */
const GHOST = 0.25;

export function CutoutDialog({ flower, ...props }: Props) {
  return (
    <Dialog open={!!flower} onOpenChange={o => { if (!o) props.onClose(); }}>
      <DialogContent className="studio flex h-[min(92vh,900px)] max-w-[min(96vw,1280px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(96vw,1280px)]">
        {flower && <Editor key={flower.id} flower={flower} {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ flower, repo, onClose, onSave, onSplit }: Props & { flower: Flower }) {
  const confirm = useConfirm();
  const [work, setWork] = useState<Work | null>(null);
  const [name, setName] = useState(flower.name);
  const [notes, setNotes] = useState(flower.notes);
  const [cut, setCut] = useState<CutSettings>(flower.cut);
  const [tool, setTool] = useState<Tool>('look');
  const [brush, setBrush] = useState(0.02);
  const [zoom, setZoom] = useState(1);
  const [viewBg, setViewBg] = useState<string>('checker');
  const [ghost, setGhost] = useState(false);
  const [hasEdits, setHasEdits] = useState(!!flower.editsPath);
  /** The cut-out itself changed (settings or brush), not just the name. */
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const edits = useRef<Uint8Array | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), area = useRef<HTMLDivElement>(null), cursor = useRef<HTMLDivElement>(null);
  const [areaBox, setAreaBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const w = await openWork(await repo.file(flower.originalPath));
        const e = await editsFromBlob(flower.editsPath ? await repo.file(flower.editsPath) : null, w.w, w.h);
        if (cancelled) return;
        edits.current = e;
        setWork(w);
      } catch (e) {
        toast.error(`${flower.name} couldn't be opened`, { description: (e as Error).message });
        onClose();
      }
    })();
    return () => { cancelled = true; };
  }, [flower, onClose, repo]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAreaBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Heavy at full size, so the sliders stay smooth and the mask catches up.
  const lazyCut = useDeferredValue(cut);
  const analysis = useMemo(() => work && analyze(work, lazyCut), [work, lazyCut]);
  const auto = analysis?.alpha ?? null;
  // The colours shown: the photo with the paper taken out of soft edges, as the saved cut-out will be.
  const colors = useMemo(() => {
    if (!work || !analysis) return null;
    return analysis.paper ? unmixEdges(new Uint8ClampedArray(work.rgba), analysis.alpha, work.w, work.h, analysis.paper) : work.rgba;
  }, [work, analysis]);
  /** The pixels on screen: the photo with the cut-out's transparency. */
  const display = useRef<{ work: Work; img: ImageData } | null>(null);
  const showGhost = ghost || tool === 'keep';

  /** Redraws the cut-out in a region (all of it by default), from the mask and brush marks. */
  function paint(x0 = 0, y0 = 0, x1 = work?.w ?? 0, y1 = work?.h ?? 0) {
    const c = canvas.current;
    if (!work || !auto || !colors || !c) return;
    if (display.current?.work !== work) display.current = { work, img: new ImageData(new Uint8ClampedArray(work.rgba), work.w, work.h) };
    const img = display.current.img, px = img.data, e = edits.current, g = showGhost ? GHOST : 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * work.w + x;
      px[i * 4] = colors[i * 4]; px[i * 4 + 1] = colors[i * 4 + 1]; px[i * 4 + 2] = colors[i * 4 + 2];
      let a = auto[i];
      if (e) { if (e[i] === EDIT_ERASE) a = 0; else if (e[i] === EDIT_KEEP) a = 255; }
      px[i * 4 + 3] = Math.min(work.rgba[i * 4 + 3], a + (255 - a) * g);
    }
    c.getContext('2d')!.putImageData(img, 0, 0, x0, y0, x1 - x0, y1 - y0);
  }
  // Every pixel, so only when the mask or the view changes; brush strokes repaint just where they go.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { paint(); }, [auto, colors, showGhost]);

  // ---------- Brush ----------
  const last = useRef<{ x: number; y: number } | null>(null);
  const toPx = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) * work!.w / r.width, y: (e.clientY - r.top) * work!.h / r.height, k: r.width / work!.w };
  };
  const radius = () => Math.max(1, brush * Math.max(work!.w, work!.h));
  function stroke(e: React.PointerEvent) {
    if (!work) return;
    const p = toPx(e), from = last.current ?? p;
    edits.current ??= new Uint8Array(work.w * work.h);
    const r = radius();
    paintStroke(edits.current, work.w, work.h, from.x, from.y, p.x, p.y, r, tool === 'erase' ? EDIT_ERASE : EDIT_KEEP);
    last.current = p;
    const pad = r + 2;
    paint(
      Math.max(0, Math.floor(Math.min(from.x, p.x) - pad)), Math.max(0, Math.floor(Math.min(from.y, p.y) - pad)),
      Math.min(work.w, Math.ceil(Math.max(from.x, p.x) + pad)), Math.min(work.h, Math.ceil(Math.max(from.y, p.y) + pad)),
    );
    if (!hasEdits) setHasEdits(true);
    if (!touched) setTouched(true);
  }
  function moveCursor(e: React.PointerEvent) {
    const el = cursor.current;
    if (!el || !work) return;
    const r = area.current!.getBoundingClientRect(), d = 2 * radius() * toPx(e).k;
    el.style.width = el.style.height = `${d}px`;
    el.style.left = `${e.clientX - r.left + area.current!.scrollLeft - d / 2}px`;
    el.style.top = `${e.clientY - r.top + area.current!.scrollTop - d / 2}px`;
  }
  function clearEdits() {
    if (edits.current) edits.current.fill(EDIT_AUTO);
    setHasEdits(false);
    setTouched(true);
    paint();
  }

  async function save() {
    if (!work) return;
    setSaving(true);
    try {
      const text = { name: name.trim() || flower.name, notes: notes.trim(), cut };
      if (!touched) {
        if (text.name !== flower.name || text.notes !== flower.notes) await onSave(flower, { ...text, cutout: null, edits: null });
        onClose();
        return;
      }
      const next = await recut(work, cut, hasEdits ? edits.current : null);
      if (!next) { toast.error('Nothing would be left of this flower', { description: 'Lower the tolerance or keep more with the brush.' }); return; }
      await onSave(flower, { ...text, cutout: { blob: next.blob, w: next.w, h: next.h }, edits: next.edits });
      onClose();
    } catch { /* already reported */ } finally { setSaving(false); }
  }

  /** Looks for separate flowers on the whole scan, and offers to make each its own. */
  async function split() {
    if (!work) return;
    setSplitting(true);
    try {
      await new Promise(r => setTimeout(r, 30)); // let the spinner paint
      const drafts = await splitScan(work, { ...cut, on: true, isolate: null }, name.trim() || flower.name);
      if (drafts.length < 2) { toast('Only one flower found on this scan'); return; }
      const ok = await confirm({
        title: `Split into ${drafts.length} flowers?`,
        description: `Each becomes its own flower in your garden, and “${flower.name}” is replaced. Where it was arranged, the first one takes its place.`,
        action: 'Split',
      });
      if (!ok) return;
      await onSplit(flower, drafts);
      onClose();
    } catch (e) {
      toast.error("The scan couldn't be split", { description: (e as Error).message });
    } finally { setSplitting(false); }
  }

  const fit = work ? Math.min(1, (areaBox.w - 32) / work.w, (areaBox.h - 32) / work.h) : 1;
  const dispW = work ? Math.max(1, Math.round(work.w * fit * zoom)) : 0;
  const setC = (patch: Partial<CutSettings>) => { setCut(c => ({ ...c, ...patch })); setTouched(true); };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1fr_300px]">
      <div
        ref={area}
        className={cn('relative min-h-[40vh] overflow-auto', viewBg === 'checker' && CHECKER)}
        style={viewBg === 'checker' ? undefined : { background: viewBg }}
      >
        {!work ? (
          <div className="grid h-full place-items-center text-muted-foreground"><Loader2 className="animate-spin" /></div>
        ) : (
          // The brush works in the margin too, so strokes can start just off the image's edge.
          <div
            className={cn('grid min-h-full min-w-full touch-none place-items-center p-4', tool !== 'look' && 'cursor-none')}
            style={{ width: dispW + 32 }}
            onPointerDown={e => {
                if (tool === 'look' || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                last.current = null;
                stroke(e);
              }}
              onPointerMove={e => {
                if (tool === 'look') return;
                moveCursor(e);
                if (e.buttons & 1 && last.current) stroke(e);
              }}
              onPointerUp={() => { last.current = null; }}
              onPointerEnter={() => { if (cursor.current) cursor.current.style.display = tool === 'look' ? 'none' : 'block'; }}
              onPointerLeave={() => { if (cursor.current) cursor.current.style.display = 'none'; }}
          >
            <canvas ref={canvas} width={work.w} height={work.h} style={{ width: dispW }} className="block" />
          </div>
        )}
        <div
          ref={cursor} aria-hidden
          className={cn('pointer-events-none absolute hidden rounded-full border-2', tool === 'erase' ? 'border-red-400' : 'border-emerald-300')}
          style={{ boxShadow: '0 0 0 1px rgba(0,0,0,.5)' }}
        />
      </div>

      <div className="flex min-h-0 flex-col border-l bg-card">
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <DialogTitle className="text-base">Flower</DialogTitle>
          <DialogDescription className="sr-only">Name the flower and adjust how it is cut out of its background.</DialogDescription>
          <div className="mt-3 grid gap-1.5">
            <Label htmlFor="flower-name" className="text-xs font-normal text-muted-foreground">Name</Label>
            <Input id="flower-name" value={name} onChange={e => setName(e.target.value)} placeholder="Iceland poppy" />
          </div>
          <div className="mt-3 grid gap-1.5">
            <Label htmlFor="flower-notes" className="text-xs font-normal text-muted-foreground">Notes</Label>
            <Textarea id="flower-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Picked in June, pressed two weeks" rows={2} className="min-h-0 resize-none" />
          </div>

          <SubHeading className="mt-5">Background</SubHeading>
          <label className="flex items-center gap-2 py-1 text-[13px]">
            <Checkbox checked={cut.on} onCheckedChange={v => setC({ on: !!v })} />
            Remove the background
          </label>
          {cut.on && <>
            <SliderRow
              label="Tolerance" value={cut.tolerance} min={2} max={30} step={0.5} def={9} format={v => v.toFixed(1)}
              onChange={v => setC({ tolerance: v })}
              hint="How different from the paper a colour must be to stay. Raise it to clear shadows and paper texture; lower it if pale petals disappear."
            />
            <SliderRow label="Extra softness" value={cut.soften} min={0} max={3} step={0.1} def={0} format={v => v.toFixed(1)} onChange={v => setC({ soften: v })} />
            <label className="flex items-start gap-2 py-1 text-[13px]">
              <Checkbox checked={cut.holes} onCheckedChange={v => setC({ holes: !!v })} className="mt-0.5" />
              <span>Clear gaps inside the flower<span className="block text-xs text-muted-foreground">Paper showing between florets, leaves and stems.</span></span>
            </label>
          </>}

          <SubHeading>Touch up</SubHeading>
          <ToggleGroup type="single" variant="outline" className="w-full" value={tool} onValueChange={v => v && setTool(v as Tool)} aria-label="Brush">
            <ToggleGroupItem value="look" className={cn('flex-1', onItem)} aria-label="No brush"><Hand />Look</ToggleGroupItem>
            <ToggleGroupItem value="erase" className={cn('flex-1', onItem)}><Eraser />Erase</ToggleGroupItem>
            <ToggleGroupItem value="keep" className={cn('flex-1', onItem)}><Paintbrush />Keep</ToggleGroupItem>
          </ToggleGroup>
          {tool !== 'look' && (
            <SliderRow label="Brush size" value={brush} min={0.003} max={0.08} step={0.001} def={0.02} format={v => `${(v * 100).toFixed(1)}%`} onChange={setBrush} />
          )}
          <Tip className="mt-1.5">
            {tool === 'keep' ? 'Paint over parts that were removed by mistake; they show faintly.'
              : tool === 'erase' ? 'Paint over what should go: a shadow, the lawn behind a garden flower, a stray thread.'
              : 'Choose Erase or Keep to paint over what the automatic removal got wrong.'}
          </Tip>
          {hasEdits && <Button variant="outline" size="sm" className="mt-2 w-full" onClick={clearEdits}><RotateCcw />Clear brush marks</Button>}

          {cut.on && !cut.isolate && <>
            <SubHeading>Several flowers?</SubHeading>
            <Button variant="outline" size="sm" className="w-full" disabled={!work || splitting} onClick={split}>
              {splitting ? <Loader2 className="animate-spin" /> : <Scissors />}Split into separate flowers
            </Button>
            <Tip className="mt-1.5">New scans are split for you; this is for one that wasn&rsquo;t.</Tip>
          </>}

          <SubHeading>View</SubHeading>
          <div className="flex items-center gap-2">
            {VIEW_BGS.map(([c, label]) => (
              <button
                key={c} type="button" title={label} aria-label={`${label} background`} aria-pressed={viewBg === c} onClick={() => setViewBg(c)}
                className={cn('size-7 rounded-full border border-white/20', c === 'checker' && CHECKER, viewBg === c && 'ring-2 ring-primary ring-offset-2 ring-offset-card')}
                style={c === 'checker' ? undefined : { background: c }}
              />
            ))}
            <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={showGhost} disabled={tool === 'keep'} onCheckedChange={v => setGhost(!!v)} />
              Show removed
            </label>
          </div>
          <SliderRow label="Zoom" value={zoom} min={1} max={6} step={0.25} def={1} format={v => `${v}×`} onChange={setZoom} />
          {work && <Tip>{work.w} × {work.h} px</Tip>}
        </div>
        <div className="flex justify-end gap-2 border-t p-3">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!work || saving}>{saving && <Loader2 className="animate-spin" />}Save to garden</Button>
        </div>
      </div>
    </div>
  );
}
