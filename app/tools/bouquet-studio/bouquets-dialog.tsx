'use client';

// Your bouquets, with a picture of each, to open one. They are saved to your account.
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { BouquetState } from './bouquet-studio';

const when = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

export function BouquetsDialog({ s }: { s: BouquetState }) {
  const [open, setOpen] = useState(false);
  const b = s.bouquet;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-w-0 flex-1 justify-between font-normal" aria-label="Open a bouquet">
          <span className="truncate">{b?.name || 'Untitled'}</span>
          <ChevronDown className="opacity-60" />
        </Button>
      </DialogTrigger>
      <DialogContent className="studio max-w-3xl sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Your bouquets</DialogTitle>
          <DialogDescription>Saved to your account, so they open on any computer.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-4">
          {s.bouquets.map(x => (
            <button
              key={x.id} type="button" aria-current={x.id === b?.id ? 'true' : undefined}
              onClick={() => { s.switchTo(x.id); setOpen(false); }}
              className={cn('group text-left', x.id === b?.id && '[&>div]:ring-2 [&>div]:ring-primary')}
            >
              <div className="grid aspect-[2/3] place-items-center overflow-hidden rounded-md border bg-muted group-hover:border-primary">
                {/* eslint-disable-next-line @next/next/no-img-element -- a small data URL */}
                {x.thumbnail ? <img src={x.thumbnail} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground">Not saved yet</span>}
              </div>
              <div className="mt-1.5 truncate text-[13px]">{x.name || 'Untitled'}</div>
              <div className="text-xs text-muted-foreground">{x.paper.size} · {when(x.updatedAt)}</div>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
