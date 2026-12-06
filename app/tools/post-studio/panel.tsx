'use client';

// The left-hand side: layout, background, photos and export.
import { useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpToLine, Columns2, Crop, Download, Frame, GalleryHorizontal, Image as ImageIcon, Images, LayoutGrid, MoveVertical, Plus, RectangleHorizontal, RotateCcw, Rows2, Share, Shuffle, Square, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CELL_RATIOS, FORMATS, format, NO_VIEW, type CellRatio, type FormatId } from '@/lib/post-studio/layout';
import { LAYOUTS, layoutBoxes, slidesOf } from '@/lib/post-studio/carousel';
import { exportName, exportPhoto, exportPost, exportSlides, photoExportName, type Cell, type ExportSettings, type Photo } from '@/lib/post-studio/render';
import { download } from '@/lib/negative-studio/output';
import { downloadAll } from '@/lib/panels/panels';
import { cn } from '@/lib/utils';
import { BusyButton, SliderRow, SubHeading, Tip, useBusy } from '../negative-studio/controls';
import { MAX_TILES, type PostState } from './post-studio';
import { PHOTO_DRAG } from './stage';

const BACKGROUNDS = [
  ['#ffffff', 'White'], ['#f4efe4', 'Paper'], ['#e6e6e6', 'Light gray'], ['#1f2a44', 'Cyan night'], ['#000000', 'Black'],
] as const;
const pct = (v: number) => `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`;
const onItem = 'data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

export function Panel({ s }: { s: PostState }) {
  const { design: d } = s;
  return (
    <div className="p-4">
      <PhotoTray s={s} />

      <SubHeading className="mt-5">Kind of post</SubHeading>
      <ToggleGroup
        type="single" variant="outline" className="w-full" value={d.mode} aria-label="Kind of post"
        onValueChange={v => {
          if (!v) return;
          s.update(x => ({ ...x, mode: v as typeof d.mode }));
          if (v === 'carousel' && d.format === 'story') s.setFormat('portrait'); // stories aren't carousels
        }}
      >
        <ToggleGroupItem value="border" className={cn('flex-1', onItem)}><Square />Border</ToggleGroupItem>
        <ToggleGroupItem value="collage" className={cn('flex-1', onItem)}><LayoutGrid />Collage</ToggleGroupItem>
        <ToggleGroupItem value="carousel" className={cn('flex-1', onItem)}><GalleryHorizontal />Carousel</ToggleGroupItem>
      </ToggleGroup>

      <SubHeading>Post shape</SubHeading>
      <div className={cn('grid gap-1.5', d.mode === 'carousel' ? 'grid-cols-4' : 'grid-cols-5')} role="radiogroup" aria-label="Post shape">
        {FORMATS.filter(f => d.mode !== 'carousel' || f.id !== 'story').map(f => (
          <button
            key={f.id} type="button" role="radio" aria-checked={d.format === f.id} title={`${f.label} · ${f.w} × ${f.h}`}
            onClick={() => s.setFormat(f.id as FormatId)}
            className={cn(
              'flex flex-col items-center gap-1 rounded-md border py-2 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground',
              d.format === f.id && 'border-primary bg-primary/15 text-foreground',
            )}
          >
            <span className="grid h-7 place-items-center">
              <span className="block border border-current" style={{ width: 22 * Math.min(1, f.w / f.h), height: 22 * Math.min(1, f.h / f.w) }} />
            </span>
            {f.ratio}
          </button>
        ))}
      </div>
      <Tip className="mt-1.5">
        {format(d.format).label}, {format(d.format).w} × {format(d.format).h}{d.mode === 'carousel' && ' per slide'}. Portrait 4:5 fills the most of the feed.
      </Tip>

      {d.mode === 'border' ? <BorderControls s={s} /> : d.mode === 'collage' ? <CollageControls s={s} /> : <CarouselControls s={s} />}

      <SubHeading>Background</SubHeading>
      <div className="flex items-center gap-2">
        {BACKGROUNDS.map(([c, name]) => (
          <button
            key={c} type="button" title={name} aria-label={`${name} background`} aria-pressed={d.background === c}
            onClick={() => s.update(x => ({ ...x, background: c }))}
            className={cn('size-7 rounded-full border border-white/20', d.background === c && 'ring-2 ring-primary ring-offset-2 ring-offset-card')}
            style={{ background: c }}
          />
        ))}
        <label className="relative ml-1 flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-white/30" title="Pick any color">
          <Plus className="size-3.5" />
          <input type="color" value={d.background} onChange={e => s.update(x => ({ ...x, background: e.target.value }))} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Custom background color" />
        </label>
      </div>

      <ExportControls s={s} />
    </div>
  );
}

function BorderControls({ s }: { s: PostState }) {
  const { design: d } = s;
  return <>
    <SubHeading>Border</SubHeading>
    <SliderRow
      label="Border width" value={d.border.margin} min={0} max={0.25} step={0.0025} def={0.08} format={pct}
      onChange={v => s.update(x => ({ ...x, border: { margin: v } }))}
      hint="The narrowest edge around the photo, as a share of the post's width. The photo is centered, so the other edges are wider when its shape differs from the post's."
    />
    <Tip>Add several photos to give them all the same border, then download them together for a carousel.</Tip>
  </>;
}

function CollageControls({ s }: { s: PostState }) {
  const { design: d, cells, photos } = s, c = d.collage;
  const sel = s.selected != null && s.selected < cells.length ? cells[s.selected] : null;
  return <>
    <SubHeading>Grid</SubHeading>
    <SliderRow label="Columns" value={c.cols} min={1} max={6} step={1} def={2} format={String} onChange={v => s.setCollage({ cols: v })} />
    <SliderRow label="Rows" value={c.rows} min={1} max={6} step={1} def={2} format={String} onChange={v => s.setCollage({ rows: v })} />
    {photos.length > 1 && (
      <Button variant="outline" size="sm" className="mt-1 w-full" onClick={s.fitGrid}>
        Fit the grid to {photos.length} photos
      </Button>
    )}
    <SliderRow label="Outer border" value={c.margin} min={0} max={0.2} step={0.0025} def={0.06} format={pct} onChange={v => s.setCollage({ margin: v })} />
    <SliderRow label="Space between" value={c.gap} min={0} max={0.1} step={0.0025} def={0.025} format={pct} onChange={v => s.setCollage({ gap: v })} />

    <SubHeading>Cell shape</SubHeading>
    <ToggleGroup type="single" variant="outline" size="sm" className="w-full" value={c.cellRatio} onValueChange={v => v && s.setCollage({ cellRatio: v as CellRatio })} aria-label="Cell shape">
      {CELL_RATIOS.map(r => <ToggleGroupItem key={r} value={r} className={cn('flex-1 px-0 text-xs', onItem)}>{r === 'auto' ? 'Auto' : r}</ToggleGroupItem>)}
    </ToggleGroup>
    <Tip className="mt-1.5">Auto stretches the cells to fill the post; a fixed shape centers the grid and makes the border wider where needed.</Tip>

    <SubHeading>Photos in cells</SubHeading>
    <ToggleGroup type="single" variant="outline" size="sm" className="w-full" value={c.fit} onValueChange={v => v && s.setCollage({ fit: v as 'fit' | 'fill' })} aria-label="Photos in cells">
      <ToggleGroupItem value="fill" className={cn('flex-1', onItem)}>Fill (crop)</ToggleGroupItem>
      <ToggleGroupItem value="fit" className={cn('flex-1', onItem)}>Whole photo</ToggleGroupItem>
    </ToggleGroup>
    <Tip className="mt-1.5">
      {c.fit === 'fill'
        ? <>Drag a photo to choose what shows, scroll over it to zoom, double-click to recenter. Drag photos from the list below onto cells to swap them.</>
        : <>Each photo is shown whole and centered in its cell. Drag photos from the list below onto cells to swap them.</>}
    </Tip>

    {sel?.photoId != null && c.fit === 'fill' && <>
      <SliderRow label={`Zoom, cell ${s.selected! + 1}`} value={sel.zoom} min={1} max={5} step={0.01} def={1} format={v => `${v.toFixed(2)}×`} onChange={v => s.setView(s.selected!, { zoom: v })} />
      <Button variant="ghost" size="sm" onClick={() => s.setView(s.selected!, NO_VIEW)}><RotateCcw />Recenter</Button>
    </>}
    {cells.some(x => x.photoId != null) && (
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={s.clearCells}><X />Empty all cells</Button>
    )}
  </>;
}

function CarouselControls({ s }: { s: PostState }) {
  const { design: d, frames } = s, c = d.carousel, f = format(d.format);
  const sel = frames.find(x => x.id === s.selectedFrame) ?? null;
  return <>
    <SubHeading>Slides</SubHeading>
    <SliderRow label="Slides" value={c.slides} min={2} max={10} step={1} def={3} format={String} onChange={v => s.setCarousel({ slides: v })} />

    <SubHeading>Starting layout</SubHeading>
    <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Starting layout">
      {LAYOUTS.map(l => (
        <button
          key={l.id} type="button" role="radio" aria-checked={c.layout === l.id} title={l.hint}
          onClick={() => s.setCarousel({ layout: l.id })}
          className={cn(
            'flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground',
            c.layout === l.id && 'border-primary bg-primary/15 text-foreground',
          )}
        >
          <LayoutIcon id={l.id} aspect={f.h / f.w} />
          {l.label}
        </button>
      ))}
    </div>
    <Tip className="mt-1.5">
      {c.layout === 'custom'
        ? <>You’ve arranged the frames by hand, so the settings above won’t move them. Pick a layout to start over (photos stay in order).</>
        : LAYOUTS.find(l => l.id === c.layout)!.hint}
    </Tip>
    {c.layout === 'mosaic' && <>
      <SliderRow label="Photos in the mosaic" value={c.count} min={2} max={MAX_TILES} step={1} def={c.slides * 2} format={String} onChange={v => s.setCarousel({ count: v })} />
      <Button variant="outline" size="sm" className="w-full" onClick={s.shuffle}><Shuffle />Shuffle the mosaic</Button>
    </>}
    <SliderRow label="Outer border" value={c.margin} min={0} max={0.2} step={0.0025} def={0.06} format={pct} onChange={v => s.setCarousel({ margin: v })} />
    <SliderRow label="Space between" value={c.gap} min={0} max={0.1} step={0.0025} def={0.025} format={pct} onChange={v => s.setCarousel({ gap: v })} />

    <SubHeading className="flex items-center">
      Frames · {frames.length}
      <Button variant="ghost" size="sm" className="ml-auto h-6 normal-case tracking-normal" onClick={s.addFrame}><Plus />Add frame</Button>
    </SubHeading>
    <Tip>
      Drag a frame to move it and its handles to resize it; edges snap to the slides, the borders and other frames (hold Option/Alt to stop snapping).
      Frames can overlap and run off the edges. Double-click a photo to crop it, and scroll over it to zoom.
      Drag a photo from the list below onto an empty spot to give it a frame of its own shape.
    </Tip>
    {sel && <div className="mt-2 grid gap-1 rounded-md border p-2">
      <div className="text-xs text-muted-foreground">
        Selected frame{sel.photoId != null && <> · {s.photoMap.get(sel.photoId)?.name}</>} · on slide{slidesOf(sel, c.slides).length > 1 ? 's' : ''} {slidesOf(sel, c.slides).map(i => i + 1).join(', ') || 'none'}
      </div>
      {sel.photoId != null && <>
        <SliderRow label="Zoom" value={sel.zoom} min={1} max={5} step={0.01} def={1} format={v => `${v.toFixed(2)}×`} onChange={v => s.setFrameView(sel.id, { zoom: v })} />
        <div className="flex flex-wrap gap-1">
          <Button variant={s.cropping === sel.id ? 'default' : 'outline'} size="sm" onClick={() => s.setCropping(s.cropping === sel.id ? null : sel.id)}><Crop />{s.cropping === sel.id ? 'Done cropping' : 'Crop'}</Button>
          <Button variant="ghost" size="sm" onClick={() => s.setFrameView(sel.id, NO_VIEW)}><RotateCcw />Recenter</Button>
          <Button variant="ghost" size="sm" onClick={() => s.clearFrame(sel.id)}><X />Empty</Button>
        </div>
      </>}
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" title="Cut this frame into two, side by side" onClick={() => s.splitFrame(sel.id, 'v')}><Columns2 />Split</Button>
        <Button variant="ghost" size="sm" title="Cut this frame into two, one above the other" onClick={() => s.splitFrame(sel.id, 'h')}><Rows2 />Split</Button>
        <Button variant="ghost" size="sm" title="Stretch from the top of the slides to the bottom" onClick={() => s.fullHeight(sel.id)}><MoveVertical />Full height</Button>
        {sel.photoId != null && <Button variant="ghost" size="sm" title="Reshape the frame so the whole photo shows, uncropped" onClick={() => s.fitFrameToPhoto(sel.id)}><RectangleHorizontal />Photo’s shape</Button>}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => s.restack(sel.id, 1)}><ArrowUpToLine />To front</Button>
        <Button variant="ghost" size="sm" onClick={() => s.restack(sel.id, -1)}><ArrowDownToLine />To back</Button>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => s.removeFrame(sel.id)}><Trash2 />Delete frame</Button>
      </div>
    </div>}
  </>;
}

/** A small drawing of a starting layout over three slides. */
function LayoutIcon({ id, aspect }: { id: (typeof LAYOUTS)[number]['id']; aspect: number }) {
  const n = 3, sw = 14, sh = Math.min(22, sw * aspect);
  const boxes = layoutBoxes(id, { slides: n, margin: 0.1, gap: 0.08, count: 6, seed: 2 }, aspect);
  return (
    <svg width={sw * n} height={sh} viewBox={`0 0 ${sw * n} ${sh}`} className="text-current" aria-hidden>
      <rect x={0.5} y={0.5} width={sw * n - 1} height={sh - 1} fill="none" stroke="currentColor" strokeOpacity={0.4} />
      {[1, 2].map(i => <line key={i} x1={i * sw} x2={i * sw} y1={0} y2={sh} stroke="currentColor" strokeOpacity={0.4} strokeDasharray="2 2" />)}
      {boxes.map((b, i) => <rect key={i} x={b.x * sw} y={b.y * sh} width={b.w * sw} height={b.h * sh} fill="currentColor" fillOpacity={0.55} />)}
    </svg>
  );
}

function PhotoTray({ s }: { s: PostState }) {
  const { photos, design: d, cells, frames, borderPhoto } = s;
  const input = useRef<HTMLInputElement>(null);
  const used = new Set((d.mode === 'carousel' ? frames : cells).map(c => c.photoId));
  // The photo the Straighten & edit button works on: the one shown or selected, or the only one.
  const currentId = d.mode === 'border' ? borderPhoto?.id
    : d.mode === 'carousel' ? frames.find(f => f.id === s.selectedFrame)?.photoId
    : s.selected != null ? cells[s.selected]?.photoId : null;
  const current = (currentId != null && s.photoMap.get(currentId)) || (photos.length === 1 ? photos[0] : null);
  return <>
    <SubHeading className="mt-0 flex items-center">
      Photos{photos.length > 0 && ` · ${photos.length}`}
      <Button variant="ghost" size="sm" className="ml-auto h-6 normal-case tracking-normal" onClick={() => input.current?.click()}><Plus />Add</Button>
    </SubHeading>
    <input ref={input} type="file" accept="image/*" multiple hidden onChange={e => { s.addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
    {photos.length === 0
      ? (
        <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center gap-1 rounded-md border border-dashed py-6 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
          <Images className="size-5" />Add photos, or drop them anywhere
        </button>
      )
      : (
        <div className="grid grid-cols-4 gap-1.5">
          {photos.map(p => {
            const on = d.mode === 'border' ? borderPhoto?.id === p.id : used.has(p.id);
            return (
              <div key={p.id} className="group relative">
                <button
                  type="button" draggable title={d.mode === 'border' ? `Show ${p.name}` : `${p.name} · drag onto a ${d.mode === 'carousel' ? 'frame' : 'cell'}, or click to place it`}
                  onDragStart={e => { e.dataTransfer.setData(PHOTO_DRAG, String(p.id)); e.dataTransfer.effectAllowed = 'move'; }}
                  onClick={() => s.placeFromTray(p.id)}
                  className={cn('block aspect-square w-full overflow-hidden rounded-md border-2 border-transparent bg-muted', on && 'border-primary', d.mode !== 'border' && !on && 'opacity-60')}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob URL */}
                  <img src={p.thumb} alt={p.name} className="size-full object-cover" draggable={false} />
                </button>
                {p.fix && <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] leading-4 text-white">Edited</span>}
                <button
                  type="button" aria-label={`Straighten & edit ${p.name}`} title="Straighten & edit"
                  onClick={() => s.setFixing(p.id)}
                  className="absolute -top-1.5 -left-1.5 rounded-full bg-card p-0.5 text-muted-foreground opacity-0 shadow ring-1 ring-border transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                ><Frame className="size-3" /></button>
                <button
                  type="button" aria-label={`Remove ${p.name}`} title="Remove this photo"
                  onClick={() => s.removePhoto(p.id)}
                  className="absolute -top-1.5 -right-1.5 rounded-full bg-card p-0.5 text-muted-foreground opacity-0 shadow ring-1 ring-border transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                ><X className="size-3" /></button>
              </div>
            );
          })}
        </div>
      )}
    {photos.length > 0 && <>
      <Button variant="outline" size="sm" className="mt-2 w-full" disabled={!current} onClick={() => current && s.setFixing(current.id)}>
        <Frame />{current ? <span className="truncate">Straighten &amp; edit {current.name}</span> : 'Straighten & edit (select a photo)'}
      </Button>
      <Tip className="mt-1.5">For a phone photo of a print: squares it up, crops it and corrects the colour. Works for scans too, to crop or adjust the colour.</Tip>
    </>}
  </>;
}

function ExportControls({ s }: { s: PostState }) {
  const { design: d, ex, cells, frames, photos, photoMap, borderPhoto } = s;
  const [busy, run] = useBusy();
  const [canShare] = useState(() => {
    try { return !!navigator.canShare?.({ files: [new File([''], 'post.jpg', { type: 'image/jpeg' })] }); } catch { return false; }
  });
  const f = format(d.format);
  const carousel = d.mode === 'carousel';
  const photoOnly = d.mode === 'border' && ex.photoOnly;
  const empty = d.mode === 'border' ? !borderPhoto : !(carousel ? frames : cells).some(c => c.photoId != null);

  /** Every file the Download (or Download all) button makes, in order. */
  async function files(all: boolean): Promise<{ blob: Blob; name: string }[]> {
    if (carousel) {
      const first = frames.find(c => c.photoId != null), name = (first && photoMap.get(first.photoId!)?.name) || 'carousel';
      return (await exportSlides(d, frames, photoMap, ex)).map((blob, i) => ({ blob, name: exportName(name, d, ex, i) }));
    }
    const out = [];
    if (photoOnly) {
      for (const p of all ? photos : borderPhoto ? [borderPhoto] : []) out.push({ blob: await exportPhoto(p, ex), name: photoExportName(p, ex) });
      return out;
    }
    for (const j of jobs(all)) out.push({ blob: await exportPost(d, j.cells, photoMap, ex), name: exportName(j.name, d, ex) });
    return out;
  }

  const jobs = (all: boolean): { cells: Cell[]; name: string }[] => {
    if (d.mode === 'collage') {
      const first = cells.find(c => c.photoId != null);
      return [{ cells, name: (first && photoMap.get(first.photoId!)?.name) || 'collage' }];
    }
    const list: Photo[] = all ? photos : borderPhoto ? [borderPhoto] : [];
    return list.map(p => ({ cells: [{ photoId: p.id, ...NO_VIEW }], name: p.name }));
  };

  async function save(all: boolean) {
    const list = await files(all);
    await downloadAll(list, download);
    if (list.length > 1) toast.success(`Saved ${list.length} ${carousel ? 'slides' : photoOnly ? 'photos' : 'posts'}`);
  }

  // Sharing needs a recent tap, which a slow export can outlast; then the file is kept for a second tap.
  const ready = useRef<{ key: string; files: File[] } | null>(null);
  async function share() {
    const key = JSON.stringify([d, ex, carousel ? frames : cells, borderPhoto?.id]);
    let shared = ready.current?.key === key ? ready.current.files : null;
    if (!shared) {
      shared = (await files(false)).map(f => new File([f.blob], f.name, { type: f.blob.type }));
      ready.current = { key, files: shared };
    }
    try { await navigator.share({ files: shared }); ready.current = null; }
    catch (e) {
      if ((e as Error).name === 'NotAllowedError') toast('Your post is ready', { description: 'Tap Share again to send it to Photos or Instagram.' });
      else if ((e as Error).name !== 'AbortError') throw e;
    }
  }

  return <>
    <SubHeading className="mt-5">Export</SubHeading>
    <div className="grid gap-2">
      {d.mode === 'border' && (
        <ToggleGroup type="single" variant="outline" size="sm" className="w-full" value={photoOnly ? 'photo' : 'post'} onValueChange={v => v && s.setEx(x => ({ ...x, photoOnly: v === 'photo' }))} aria-label="What to save">
          <ToggleGroupItem value="post" className={cn('flex-1 text-xs', onItem)}><Square />With border</ToggleGroupItem>
          <ToggleGroupItem value="photo" className={cn('flex-1 text-xs', onItem)}><ImageIcon />Photo only</ToggleGroupItem>
        </ToggleGroup>
      )}
      {!photoOnly && <ToggleGroup type="single" variant="outline" size="sm" className="w-full" value={String(ex.scale)} onValueChange={v => v && s.setEx(x => ({ ...x, scale: +v as ExportSettings['scale'] }))} aria-label="Size">
        {([1, 2, 3] as const).map(k => (
          <ToggleGroupItem key={k} value={String(k)} className={cn('flex-1 text-xs', onItem)}>{f.w * k} × {f.h * k}</ToggleGroupItem>
        ))}
      </ToggleGroup>}
      <ToggleGroup type="single" variant="outline" size="sm" className="w-full" value={ex.type} onValueChange={v => v && s.setEx(x => ({ ...x, type: v as ExportSettings['type'] }))} aria-label="File type">
        <ToggleGroupItem value="jpeg" className={cn('flex-1 text-xs', onItem)}>JPEG</ToggleGroupItem>
        <ToggleGroupItem value="png" className={cn('flex-1 text-xs', onItem)}>PNG</ToggleGroupItem>
      </ToggleGroup>
      <Tip>
        {photoOnly
          ? <>Saves the photo by itself, straightened and edited if you did, at its own shape and full size{borderPhoto && <> ({borderPhoto.w} × {borderPhoto.h})</>}, with no border.</>
          : <>Instagram shows posts {f.w} px wide; a larger file keeps a little more detail after Instagram compresses it.</>}
        {carousel && <> The carousel saves as {d.carousel.slides} numbered slides; add them to one post in that order.</>}
      </Tip>
      <BusyButton busy={busy} icon={<Download />} disabled={empty} onClick={() => run(() => save(false))}>
        {carousel ? `Download ${d.carousel.slides} slides` : 'Download'}
      </BusyButton>
      {d.mode === 'border' && photos.length > 1 && (
        <Button variant="outline" disabled={busy} onClick={() => run(() => save(true))}><Images />Download all {photos.length}{photoOnly && ' photos'}</Button>
      )}
      {canShare && <Button variant="outline" disabled={busy || empty} onClick={() => run(share)}><Share />Share…</Button>}
    </div>
  </>;
}
