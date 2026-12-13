'use client';

// The Garden: every flower cut out so far, to name, touch up, or put in the bouquet.
import { useRef, useState } from 'react';
import { Flower as FlowerIcon, ImagePlus, Loader2, Pencil, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { IconButton, Tip } from '../negative-studio/controls';
import type { BouquetState } from './bouquet-studio';

/** A checkerboard, so cut-outs show what is see-through. */
export const CHECKER = 'bg-[conic-gradient(#2a2d33_25%,#34373e_0_50%,#2a2d33_0_75%,#34373e_0)] bg-[length:16px_16px]';

export function Garden({ s }: { s: BouquetState }) {
  const picker = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [dropping, setDropping] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = s.flowers.filter(f => !q || f.name.toLowerCase().includes(q) || f.notes.toLowerCase().includes(q));

  return (
    <main
      className={cn('relative min-h-0 flex-1 overflow-y-auto md:col-span-2', dropping && 'bg-primary/5')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDropping(false); }}
      onDrop={e => { e.preventDefault(); setDropping(false); s.addFiles([...e.dataTransfer.files]); }}
    >
      <div className="mx-auto max-w-6xl p-6">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-lg font-semibold">Your garden</h1>
            <Tip>Scans of pressed flowers and photos from the garden, cut out from their background.</Tip>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {s.flowers.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a flower" className="h-9 w-52 pl-8" aria-label="Find a flower" />
              </div>
            )}
            <Button onClick={() => picker.current?.click()}>
              {s.adding ? <Loader2 className="animate-spin" /> : <ImagePlus />}
              {s.adding ? `Cutting out ${s.adding}…` : 'Add scans or photos'}
            </Button>
          </div>
        </div>
        <input
          ref={picker} type="file" accept="image/*,.heic,.heif,.tif,.tiff" multiple hidden
          onChange={e => { s.addFiles([...(e.target.files ?? [])]); e.target.value = ''; }}
        />

        {!s.ready ? (
          <div className="grid h-60 place-items-center text-muted-foreground"><Loader2 className="animate-spin" /></div>
        ) : !s.flowers.length ? (
          <button
            type="button" onClick={() => picker.current?.click()}
            className="mt-6 flex w-full flex-col items-center gap-3 rounded-xl border-2 border-dashed p-14 text-center text-muted-foreground hover:border-primary/60 hover:text-foreground"
          >
            <FlowerIcon className="size-10 text-cyan-ink" />
            <span className="text-base font-medium text-foreground">Plant your first flower</span>
            <span className="max-w-md text-[13px] leading-relaxed">
              Drop scans of pressed flowers here, or photos of flowers from the garden. The background is removed for you;
              scans on plain white paper work best. A PNG that is already cut out is kept as it is.
            </span>
          </button>
        ) : (
          <ul className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4">
            {shown.map(f => {
              const l = s.loaded.get(f.id);
              return (
                <li key={f.id} className="group relative overflow-hidden rounded-lg border bg-card">
                  <button type="button" onClick={() => s.setEditing(f.id)} className={cn('block aspect-square w-full p-3', CHECKER)} aria-label={`Edit ${f.name}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- local blob URL */}
                    {l && <img src={l.url} alt="" className="size-full object-contain" draggable={false} />}
                  </button>
                  <div className="flex items-center gap-1 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium" title={f.name}>{f.name}</div>
                      {f.notes && <div className="truncate text-xs text-muted-foreground" title={f.notes}>{f.notes}</div>}
                    </div>
                    <IconButton label="Edit cut-out" className="size-7" onClick={() => s.setEditing(f.id)}><Pencil className="size-3.5" /></IconButton>
                    <IconButton label="Remove from garden" className="size-7" onClick={() => s.removeFlower(f.id)}><Trash2 className="size-3.5" /></IconButton>
                  </div>
                  <Button
                    size="sm" className="absolute top-2 right-2 opacity-0 shadow group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => { s.addFlower(f.id); s.setView('arrange'); }}
                  >
                    Add to bouquet
                  </Button>
                </li>
              );
            })}
            {q && !shown.length && <li className="col-span-full py-10 text-center text-muted-foreground">No flower matches “{query}”.</li>}
          </ul>
        )}
      </div>
      {dropping && <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-primary" />}
    </main>
  );
}
