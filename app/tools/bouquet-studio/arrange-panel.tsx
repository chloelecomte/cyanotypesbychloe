'use client';

// The left-hand side of Arrange: which bouquet, flowers and vases to add, the selected piece, the
// paper, and saving the result.
import { useRef, useState } from 'react';
import {
  AlignCenterVertical, ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Copy, ImagePlus, Loader2, Lock, X, LockOpen, PanelBottom, Download, FlipHorizontal2, Plus, RectangleHorizontal, RectangleVertical, Sprout, Trash2, Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { BACKGROUNDS, drawBouquet, fileName, fittingDpi, itemBounds, PAPERS, type Bouquet, type Item } from '@/lib/bouquet-studio/bouquet';
import { VASES, vasePath } from '@/lib/bouquet-studio/vases';
import { HANDOFF_PARAM, leaveFile } from '@/lib/handoff';
import { download, pngWithDpi } from '@/lib/negative-studio/output';
import { canvasLimit } from '@/lib/panels/panels';
import { cn } from '@/lib/utils';
import { BusyButton, IconButton, SliderRow, SubHeading, Tip, useBusy } from '../negative-studio/controls';
import { FLOWER_DRAG } from './arrange-stage';
import { BouquetsDialog } from './bouquets-dialog';
import { makeSources } from './sources';
import type { BouquetState } from './bouquet-studio';
import { CHECKER } from './garden';

const onItem = 'data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';
const FILLS = [['#ffffff', 'White'], ['#bdbdbd', 'Light gray'], ['#6e6e6e', 'Gray'], ['#000000', 'Black']] as const;
const DPIS = [150, 300, 360] as const;

export function ArrangePanel({ s }: { s: BouquetState }) {
  const b = s.bouquet;
  if (!b) return null;
  const sel = b.items.find(it => it.id === s.selected) ?? null;
  return (
    <div className="p-4">
      <BouquetPicker s={s} b={b} />
      <GardenTray s={s} />

      <SubHeading>Vases</SubHeading>
      <div className="grid grid-cols-4 gap-1.5">
        {VASES.map(v => (
          <button
            key={v.id} type="button" title={`Add a vase: ${v.name.toLowerCase()}`} onClick={() => s.addVase(v.id)}
            className="flex flex-col items-center gap-1 rounded-md border py-2 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <svg viewBox="0 0 100 100" className="h-9" style={{ width: 36 * Math.min(1, v.aspect) }} preserveAspectRatio="none" aria-hidden>
              <path d={vasePath(v)} fill="currentColor" />
            </svg>
            {v.name}
          </button>
        ))}
      </div>

      {sel && <Selected s={s} b={b} it={sel} />}
      <PaperControls s={s} b={b} />
      <ExportControls s={s} b={b} />
    </div>
  );
}

function BouquetPicker({ s, b }: { s: BouquetState; b: Bouquet }) {
  return <>
    <SubHeading className="mt-0">Bouquet</SubHeading>
    <div className="flex gap-1.5">
      <BouquetsDialog s={s} />
      <IconButton label="New bouquet" variant="outline" onClick={() => s.createBouquet()}><Plus /></IconButton>
      <IconButton label="Duplicate this bouquet" variant="outline" onClick={() => s.createBouquet(b)}><Copy /></IconButton>
      <IconButton label="Delete this bouquet" variant="outline" onClick={() => s.removeBouquet(b.id)}><Trash2 /></IconButton>
    </div>
    <Input
      className="mt-1.5" value={b.name} aria-label="Bouquet name" placeholder="Name this bouquet"
      onChange={e => s.change(x => ({ ...x, name: e.target.value }), 'name')} onBlur={s.endStep}
    />
  </>;
}

function GardenTray({ s }: { s: BouquetState }) {
  return <>
    <SubHeading>From your garden</SubHeading>
    {!s.flowers.length ? (
      <Button variant="outline" className="w-full" onClick={() => s.setView('garden')}><Sprout />Add flowers to your garden</Button>
    ) : <>
      <ul className="grid max-h-64 grid-cols-4 gap-1.5 overflow-y-auto pr-0.5">
        {s.flowers.map(f => {
          const l = s.loaded.get(f.id);
          return (
            <li key={f.id}>
              <button
                type="button" title={`${f.name} · click or drag onto the paper`} draggable
                onDragStart={e => { e.dataTransfer.setData(FLOWER_DRAG, f.id); e.dataTransfer.effectAllowed = 'copy'; }}
                onClick={() => s.addFlower(f.id)}
                className={cn('block aspect-square w-full rounded-md border p-1 hover:border-primary', CHECKER)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob URL */}
                {l && <img src={l.url} alt={f.name} className="size-full object-contain" draggable={false} />}
              </button>
            </li>
          );
        })}
      </ul>
      <Tip className="mt-1.5">Click a flower to add it, or drag it onto the paper.</Tip>
    </>}
  </>;
}

function Swatches({ value, onChange, options, label }: { value: string; onChange: (c: string) => void; options: readonly (readonly [string, string])[]; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={label}>
      {options.map(([c, name]) => (
        <button
          key={c} type="button" role="radio" title={name} aria-label={name} aria-checked={value === c} onClick={() => onChange(c)}
          className={cn('size-7 rounded-full border border-white/25', value === c && 'ring-2 ring-primary ring-offset-2 ring-offset-card')}
          style={{ background: c }}
        />
      ))}
      <label className="relative flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-white/30" title="Pick any color">
        <Plus className="size-3.5" />
        <input type="color" value={value} onChange={e => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${label}: any color`} />
      </label>
    </div>
  );
}

function Selected({ s, b, it }: { s: BouquetState; b: Bouquet; it: Item }) {
  const name = it.kind === 'vase' ? VASES.find(v => v.id === it.ref)?.name : s.flowerMap.get(it.ref)?.name;
  const set = (patch: Partial<Item>, key?: string) => s.setItem(it.id, patch, key ?? null);
  const i = b.items.indexOf(it), last = b.items.length - 1;
  return (
    <section className="mt-5 rounded-lg border bg-background/40 p-3" aria-label="Selected piece">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">{name ?? 'Missing flower'}</h3>
        {it.kind === 'flower' && s.flowerMap.has(it.ref) && (
          <IconButton label="Edit its cut-out" className="size-7" onClick={() => s.setEditing(it.ref)}><Wand2 className="size-3.5" /></IconButton>
        )}
        <IconButton label={it.locked ? 'Unlock' : 'Lock in place'} className="size-7" aria-pressed={!!it.locked} onClick={() => set({ locked: !it.locked })}>
          {it.locked ? <Lock className="size-3.5 text-amber-300" /> : <LockOpen className="size-3.5" />}
        </IconButton>
        <IconButton label="Duplicate (⌘D)" className="size-7" onClick={() => s.duplicateItem(it.id)}><Copy className="size-3.5" /></IconButton>
        <IconButton label="Remove (Delete)" className="size-7" onClick={() => s.removeItem(it.id)}><Trash2 className="size-3.5" /></IconButton>
      </div>
      {it.locked ? (
        <Tip className="mt-2">Locked in place: it can’t be dragged, and clicks reach the flowers over it first.</Tip>
      ) : <>
      <SliderRow
        label="Height" value={it.h * b.paper.h} min={0.3} max={b.paper.h * 1.2} step={0.05} def={b.paper.h / 3}
        format={v => `${v.toFixed(2)} in`} onChange={v => set({ h: v / b.paper.h }, `h-${it.id}`)}
      />
      <SliderRow label="Turn" value={it.rot} min={-180} max={180} step={0.5} def={0} format={v => `${v.toFixed(1)}°`} onChange={v => set({ rot: v }, `rot-${it.id}`)} />
      <div className="mt-1 flex gap-1">
        <IconButton label="Mirror" variant="outline" className="size-8" aria-pressed={it.flip} onClick={() => set({ flip: !it.flip })}><FlipHorizontal2 /></IconButton>
        <span className="flex-1" />
        <IconButton label="Send to back (⇧[)" variant="outline" className="size-8" disabled={i === 0} onClick={() => s.restack(it.id, -Infinity)}><ArrowDownToLine /></IconButton>
        <IconButton label="Send backward ([)" variant="outline" className="size-8" disabled={i === 0} onClick={() => s.restack(it.id, -1)}><ChevronDown /></IconButton>
        <IconButton label="Bring forward (])" variant="outline" className="size-8" disabled={i === last} onClick={() => s.restack(it.id, 1)}><ChevronUp /></IconButton>
        <IconButton label="Bring to front (⇧])" variant="outline" className="size-8" disabled={i === last} onClick={() => s.restack(it.id, Infinity)}><ArrowUpToLine /></IconButton>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <Button variant="outline" size="sm" onClick={() => set({ x: 0.5 })}><AlignCenterVertical />Center</Button>
        <Button variant="outline" size="sm" onClick={() => set({ y: 1 - itemBounds(it, b.paper.w, b.paper.h).y1 / b.paper.h + it.y })} title="Move it down until it touches the bottom edge">
          <PanelBottom />On bottom edge
        </Button>
      </div>
      </>}
      {it.kind === 'flower' && <>
        <ToggleGroup
          type="single" variant="outline" className="mt-3 w-full" value={it.style} aria-label="How the flower prints"
          onValueChange={v => v && set({ style: v as Item['style'] })}
        >
          <ToggleGroupItem value="photo" className={cn('flex-1', onItem)}>As scanned</ToggleGroupItem>
          <ToggleGroupItem value="silhouette" className={cn('flex-1', onItem)}>Solid shape</ToggleGroupItem>
        </ToggleGroup>
        <Tip className="mt-1.5">
          {it.style === 'photo'
            ? 'Its tones print as shades of blue, like a thin petal letting light through.'
            : 'One flat colour, like an opaque flower laid straight on the paper. White prints paper-white.'}
        </Tip>
      </>}
      {(it.kind === 'vase' || it.style === 'silhouette') && <>
        <div className="mt-3 mb-1.5 text-xs text-muted-foreground">Colour</div>
        <Swatches label="Colour" value={it.color} options={FILLS} onChange={c => set({ color: c }, `color-${it.id}`)} />
      </>}
      {it.kind === 'vase' && <PatternControls s={s} it={it} set={set} />}
    </section>
  );
}

function PaperControls({ s, b }: { s: BouquetState; b: Bouquet }) {
  const P = b.paper, landscape = P.w > P.h;
  function setSize(id: string) {
    const p = PAPERS.find(x => x.id === id);
    if (!p) return;
    const [w, h] = landscape ? [Math.max(p.w, p.h), Math.min(p.w, p.h)] : [Math.min(p.w, p.h), Math.max(p.w, p.h)];
    s.change(x => ({ ...x, paper: { size: id, w, h } }));
  }
  return <>
    <SubHeading>Paper</SubHeading>
    <div className="flex gap-1.5">
      <Select value={P.size} onValueChange={setSize}>
        <SelectTrigger className="min-w-0 flex-1" aria-label="Paper size"><SelectValue /></SelectTrigger>
        <SelectContent>{PAPERS.map(p => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}</SelectContent>
      </Select>
      <ToggleGroup
        type="single" variant="outline" value={landscape ? 'l' : 'p'} aria-label="Orientation"
        onValueChange={v => { if (v && (v === 'l') !== landscape) s.change(x => ({ ...x, paper: { ...x.paper, w: x.paper.h, h: x.paper.w } })); }}
      >
        <ToggleGroupItem value="p" className={onItem} aria-label="Portrait"><RectangleVertical /></ToggleGroupItem>
        <ToggleGroupItem value="l" className={onItem} aria-label="Landscape"><RectangleHorizontal /></ToggleGroupItem>
      </ToggleGroup>
    </div>
    <div className="mt-3 mb-1.5 text-xs text-muted-foreground">Background</div>
    <Swatches label="Background" value={b.background} options={BACKGROUNDS} onChange={c => s.change(x => ({ ...x, background: c }), 'background')} />
    <Tip className="mt-1.5">Black prints as the deepest blue. Everything is a positive here; Negative Studio inverts it.</Tip>
  </>;
}

function ExportControls({ s, b }: { s: BouquetState; b: Bouquet }) {
  const [dpi, setDpi] = useState<number>(300);
  const [busy, run] = useBusy();
  const [sending, send] = useBusy();
  const limit = canvasLimit(), fit = fittingDpi(b.paper, dpi, limit);
  const name = `${fileName(b.name)} - ${b.paper.size} ${fit}dpi.png`;
  const missing = b.items.some(it => it.kind === 'flower' && !s.loaded.has(it.ref));

  async function render() {
    const c = document.createElement('canvas');
    c.width = Math.round(b.paper.w * fit); c.height = Math.round(b.paper.h * fit);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error(`This browser can't make an image ${c.width} × ${c.height} px.`);
    drawBouquet(ctx, b, c.width, c.height, makeSources(s.loaded, s.patternImages, 8000));
    const blob = await pngWithDpi(c, fit);
    c.width = c.height = 0;
    return blob;
  }

  return <>
    <SubHeading>Save</SubHeading>
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">Resolution</span>
      <ToggleGroup type="single" variant="outline" size="sm" className="flex-1" value={String(dpi)} onValueChange={v => v && setDpi(+v)} aria-label="Resolution">
        {DPIS.map(d => <ToggleGroupItem key={d} value={String(d)} className={cn('flex-1', onItem)}>{d} dpi</ToggleGroupItem>)}
      </ToggleGroup>
    </div>
    <Tip className="mt-1.5">
      {Math.round(b.paper.w * fit)} × {Math.round(b.paper.h * fit)} px PNG, the positive as arranged (not mirrored).
      {fit < dpi && ` This browser can only make images up to ${(limit.area / 1e6).toFixed(1)} megapixels, so it saves at ${fit} dpi.`}
    </Tip>
    {missing && <Tip className="mt-1 text-warning">Some flowers in this bouquet are no longer in your garden and are left out.</Tip>}
    <div className="mt-2 grid gap-2">
      <BusyButton busy={sending} icon={<Wand2 />} disabled={!b.items.length || busy} onClick={() => send(async () => {
        const blob = await render();
        await Promise.all([leaveFile(new File([blob], name, { type: 'image/png' })), s.flush()]);
        // A full page load, so Negative Studio loads its own data.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = `/tools/negative-studio?${HANDOFF_PARAM}=bouquet`;
      })}>
        Make a negative in Negative Studio
      </BusyButton>
      <BusyButton busy={busy} variant="outline" icon={<Download />} disabled={!b.items.length || sending} onClick={() => run(async () => {
        download(await render(), name);
        toast.success('Saved', { description: name });
      })}>
        Download PNG
      </BusyButton>
    </div>
  </>;
}

/** A vase's pattern: pick one of yours or add a new image, then size and place it. */
function PatternControls({ s, it, set }: { s: BouquetState; it: Item; set: (patch: Partial<Item>, key?: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const zoom = it.patternZoom ?? 1;
  return <>
    <div className="mt-3 mb-1.5 flex items-center text-xs text-muted-foreground">
      Pattern
      {it.pattern && <button type="button" className="ml-auto hover:text-foreground" onClick={() => set({ pattern: null })}>Plain</button>}
    </div>
    <div className="grid grid-cols-5 gap-1.5">
      {s.patterns.map(p => {
        const img = s.patternImages.get(p.id);
        return (
          <div key={p.id} className="group relative">
            <button
              type="button" title={p.name} aria-label={`Fill with ${p.name}`} aria-pressed={it.pattern === p.id}
              onClick={() => set({ pattern: p.id, patternZoom: 1, patternX: 0, patternY: 0 })}
              className={cn('block aspect-square w-full overflow-hidden rounded-md border bg-muted', it.pattern === p.id && 'ring-2 ring-primary ring-offset-1 ring-offset-card')}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL */}
              {img && <img src={img.url} alt="" className="size-full object-cover" draggable={false} />}
            </button>
            <button
              type="button" aria-label={`Delete the pattern ${p.name}`} onClick={() => s.removePattern(p)}
              className="absolute -top-1.5 -right-1.5 hidden size-4 place-items-center rounded-full border bg-background text-muted-foreground group-hover:grid hover:text-foreground"
            ><X className="size-3" /></button>
          </div>
        );
      })}
      <button
        type="button" title="Add a pattern image" aria-label="Add a pattern image" onClick={() => picker.current?.click()} disabled={s.addingPattern}
        className="grid aspect-square place-items-center rounded-md border border-dashed text-muted-foreground hover:border-primary hover:text-foreground"
      >
        {s.addingPattern ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
      </button>
    </div>
    <input
      ref={picker} type="file" accept="image/*" multiple hidden
      onChange={e => { s.addPatterns([...(e.target.files ?? [])]); e.target.value = ''; }}
    />
    {it.pattern ? <>
      <SliderRow label="Pattern size" value={zoom} min={1} max={6} step={0.05} def={1} format={v => `${v.toFixed(2)}×`} onChange={v => set({ patternZoom: v }, `pz-${it.id}`)} />
      {zoom > 1.01 && <>
        <SliderRow label="Across" value={it.patternX ?? 0} min={-1} max={1} step={0.01} def={0} format={v => v.toFixed(2)} onChange={v => set({ patternX: v }, `px-${it.id}`)} />
        <SliderRow label="Up and down" value={it.patternY ?? 0} min={-1} max={1} step={0.01} def={0} format={v => v.toFixed(2)} onChange={v => set({ patternY: v }, `py-${it.id}`)} />
      </>}
      <Tip>The pattern prints as it looks: dark parts deep blue, light parts paper white.</Tip>
    </> : !s.patterns.length && <Tip className="mt-1.5">Add an image, like a scan of blue and white china or a printed paper, to fill the vase with it.</Tip>}
  </>;
}
