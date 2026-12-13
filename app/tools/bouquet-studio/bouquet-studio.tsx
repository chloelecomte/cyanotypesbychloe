'use client';

// Bouquet Studio: a Garden of cut-out flowers, vase patterns, and bouquets arranged from them on
// paper. Everything is saved to the signed-in account (see garden-store), so it follows you to any
// computer or browser; images are also kept in this browser so they load quickly.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CloudAlert, CloudCheck, Flower as FlowerIcon, Loader2, LogOut, Redo2, Sprout, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { drawBouquet, duplicateOf, newBouquet, type Bouquet, type Item } from '@/lib/bouquet-studio/bouquet';
import { createGardenRepo, type Flower, type Pattern } from '@/lib/bouquet-studio/garden-store';
import { loadFlower, newDrafts, preparePattern, type Draft, type Loaded } from '@/lib/bouquet-studio/images';
import { vase as vaseShape } from '@/lib/bouquet-studio/vases';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { ConfirmProvider, useConfirm } from '../negative-studio/confirm';
import { IconButton } from '../negative-studio/controls';
import { ArrangePanel } from './arrange-panel';
import { ArrangeStage } from './arrange-stage';
import { CutoutDialog, type FlowerChange } from './cutout-dialog';
import { Garden } from './garden';
import { makeSources, type LoadedPattern } from './sources';

export type BouquetUser = { id: string; name: string; avatarUrl: string | null };

const noSubscribe = () => () => {};
export function BouquetStudio({ user }: { user: BouquetUser }) {
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!inBrowser) return <div className="studio grid h-dvh place-items-center bg-background text-sm text-muted-foreground">Loading Bouquet Studio…</div>;
  return (
    <TooltipProvider delayDuration={300}>
      <ConfirmProvider>
        <Studio user={user} />
      </ConfirmProvider>
      <Toaster position="bottom-right" />
    </TooltipProvider>
  );
}

function Studio({ user }: { user: BouquetUser }) {
  const s = useBouquetState(user);
  return (
    <div className="studio flex h-dvh flex-col bg-background text-sm text-foreground md:grid md:grid-cols-[340px_1fr] md:grid-rows-[48px_1fr]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-4 md:col-span-2">
        {/* A full page load, so the studio's styles don't follow you to the public site. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="mr-4 text-[15px] font-semibold tracking-tight">
          Cyanotype <span className="text-cyan-ink">Bouquet</span> Studio
        </a>
        <nav className="flex gap-1" aria-label="Views">
          {([['garden', 'Garden', Sprout], ['arrange', 'Arrange', FlowerIcon]] as const).map(([v, label, Icon]) => (
            <button
              key={v} type="button" aria-current={s.view === v ? 'page' : undefined} onClick={() => s.setView(v)}
              className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground', s.view === v && 'bg-accent text-foreground')}
            >
              <Icon className="size-4" />{label}
              {v === 'garden' && s.flowers.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{s.flowers.length}</span>}
            </button>
          ))}
        </nav>
        {s.view === 'arrange' && (
          <div className="ml-2 flex">
            <IconButton label="Undo (⌘Z)" onClick={s.undo} disabled={!s.canUndo}><Undo2 className="size-[18px]" /></IconButton>
            <IconButton label="Redo (⇧⌘Z)" onClick={s.redo} disabled={!s.canRedo}><Redo2 className="size-[18px]" /></IconButton>
          </div>
        )}
        <span className="ml-auto" />
        <SaveStatus status={s.status} />
        <Account user={user} />
      </header>
      {s.view === 'garden' ? (
        <Garden s={s} />
      ) : <>
        <aside className="order-3 min-h-0 flex-1 overflow-y-auto border-r bg-card md:order-none" aria-label="Arrangement">
          <ArrangePanel s={s} />
        </aside>
        <ArrangeStage s={s} />
      </>}
      <CutoutDialog
        flower={s.editing ? s.flowerMap.get(s.editing) ?? null : null} repo={s.repo}
        onClose={() => s.setEditing(null)} onSave={s.saveFlower} onSplit={s.splitFlower}
      />
    </div>
  );
}

type Status = { kind: 'ok' | 'busy' | 'err'; text: string };

/** An icon on its own when things are fine; the text stays visible when saving failed. */
function SaveStatus({ status }: { status: Status }) {
  const Icon = status.kind === 'busy' ? Loader2 : status.kind === 'ok' ? CloudCheck : CloudAlert;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="status" className={cn('mr-1 flex items-center gap-1.5 text-xs', status.kind === 'err' ? 'text-warning' : status.kind === 'ok' ? 'text-success' : 'text-muted-foreground')}>
          <Icon className={cn('size-[18px]', status.kind === 'busy' && 'animate-spin')} aria-hidden />
          <span className={status.kind === 'err' ? '' : 'sr-only'}>{status.text}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{status.text}</TooltipContent>
    </Tooltip>
  );
}

function Account({ user }: { user: BouquetUser }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account">
          <Avatar className="size-8">
            {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
            <AvatarFallback className="bg-primary text-primary-foreground">{user.name.trim().charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{user.name}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <form action="/auth/signout" method="post">
          <DropdownMenuItem asChild>
            <button type="submit" className="w-full"><LogOut />Sign out</button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type BouquetState = ReturnType<typeof useBouquetState>;
type History = { past: Bouquet[]; future: Bouquet[]; key: string | null };
const NO_HISTORY: History = { past: [], future: [], key: null };
const CURRENT = 'bouquet-studio.current';

/** A small JPEG of the bouquet, for the list of bouquets. */
function thumbnailOf(b: Bouquet, sources: ReturnType<typeof makeSources>) {
  const c = document.createElement('canvas'), w = 200;
  c.width = w; c.height = Math.round(w * b.paper.h / b.paper.w);
  drawBouquet(c.getContext('2d')!, b, c.width, c.height, sources);
  return c.toDataURL('image/jpeg', 0.75);
}

function useBouquetState(user: BouquetUser) {
  const confirm = useConfirm();
  const repo = useMemo(() => createGardenRepo(createClient(), user.id), [user.id]);
  const [view, setView] = useState<'garden' | 'arrange'>('garden');
  const [flowers, setFlowers] = useState<Flower[]>([]);
  const [loaded, setLoaded] = useState<Map<string, Loaded>>(new Map());
  const [patterns, setPatterns] = useState<Pattern[]>([]);
  const [patternImages, setPatternImages] = useState<Map<string, LoadedPattern>>(new Map());
  const [ready, setReady] = useState(false);
  const [adding, setAdding] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [bouquets, setBouquets] = useState<Bouquet[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [hist, setHist] = useState<History>(NO_HISTORY);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'ok', text: 'Everything is saved to your account' });
  const failed = (what: string, e: unknown) => {
    setStatus({ kind: 'err', text: `${what} didn't save` });
    toast.error(`${what} couldn't be saved`, { description: (e as Error).message });
  };

  async function loadPattern(p: Pattern) {
    const file = await repo.file(p.path), img = await createImageBitmap(file);
    setPatternImages(m => new Map(m).set(p.id, { img, w: p.w, h: p.h, url: URL.createObjectURL(file) }));
  }

  // ---------- Loading everything ----------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [fs, ps, bs] = await Promise.all([repo.listFlowers(), repo.listPatterns(), repo.listBouquets()]);
        if (cancelled) return;
        setFlowers(fs);
        setPatterns(ps);
        let list = bs;
        if (!list.length) { list = [newBouquet('My first bouquet')]; dirty.current.add(list[0].id); }
        setBouquets(list);
        const current = localStorage.getItem(CURRENT);
        setCurrentId(list.find(b => b.id === current)?.id ?? list[0].id);
        if (fs.length) setView('arrange');
        setReady(true);
        // Images come one by one, from this browser's copy when there is one.
        await Promise.all([
          ...fs.map(async f => {
            try {
              const l = await loadFlower(f, await repo.file(f.cutoutPath));
              if (!cancelled) setLoaded(m => new Map(m).set(f.id, l));
            } catch { /* shown as a dashed box until it loads */ }
          }),
          ...ps.map(p => loadPattern(p).catch(() => {})),
        ]);
      } catch (e) {
        if (cancelled) return;
        setStatus({ kind: 'err', text: "Your garden couldn't be loaded" });
        toast.error("Your garden couldn't be loaded", { description: `${(e as Error).message}. Reload the page to try again.` });
      }
    })();
    return () => { cancelled = true; };
    // Once, for the signed-in user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo]);
  useEffect(() => { if (currentId) try { localStorage.setItem(CURRENT, currentId); } catch { /* private mode */ } }, [currentId]);

  const bouquet = bouquets.find(b => b.id === currentId) ?? null;

  // ---------- Saving bouquets ----------
  // A moment after the last change, each changed bouquet is saved with a fresh thumbnail.
  const dirty = useRef(new Set<string>());
  const [pending, setPending] = useState(0);
  const bouquetsRef = useRef(bouquets);
  useEffect(() => { bouquetsRef.current = bouquets; }, [bouquets]);
  const sourcesRef = useRef(makeSources(loaded, patternImages, 400));
  useEffect(() => { sourcesRef.current = makeSources(loaded, patternImages, 400); }, [loaded, patternImages]);
  async function flush() {
    const ids = [...dirty.current];
    dirty.current.clear();
    if (!ids.length) return;
    setPending(n => n + 1);
    setStatus({ kind: 'busy', text: 'Saving…' });
    try {
      for (const id of ids) {
        const b = bouquetsRef.current.find(x => x.id === id);
        if (!b) continue;
        let thumbnail = b.thumbnail ?? null;
        try { thumbnail = thumbnailOf(b, sourcesRef.current); } catch { /* keep the old one */ }
        await repo.saveBouquet({ ...b, thumbnail });
        setBouquets(bs => bs.map(x => (x.id === id ? { ...x, thumbnail } : x)));
      }
      setStatus({ kind: 'ok', text: 'Everything is saved to your account' });
    } catch (e) {
      for (const id of ids) dirty.current.add(id);
      failed('The bouquet', e);
    } finally { setPending(n => n - 1); }
  }
  useEffect(() => {
    if (!ready || !dirty.current.size) return;
    setStatus(st => (st.kind === 'err' ? st : { kind: 'busy', text: 'Saving…' }));
    const t = setTimeout(flush, 1200);
    return () => clearTimeout(t);
    // flush reads everything through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bouquets, ready]);
  // Leaving with changes not yet saved: ask first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current.size || pending) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  // ---------- Garden ----------
  function replaceLoaded(id: string, l: Loaded | null) {
    setLoaded(m => {
      const old = m.get(id);
      if (old) { old.bitmap.close(); URL.revokeObjectURL(old.url); }
      const n = new Map(m);
      if (l) n.set(id, l); else n.delete(id);
      return n;
    });
  }

  /** Saves new flowers to the account and shows them. */
  async function plant(drafts: Draft[]) {
    const out: Flower[] = [];
    for (const d of drafts) {
      const f = await repo.saveFlower({ id: crypto.randomUUID(), name: d.name, notes: '', cut: d.cut, w: d.w, h: d.h }, { original: d.original, cutout: d.cutout, edits: null });
      replaceLoaded(f.id, await loadFlower(f, d.cutout));
      setFlowers(fs => [f, ...fs]);
      out.push(f);
    }
    return out;
  }

  async function addFiles(files: File[]) {
    files = files.filter(f => f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|tiff?)$/i.test(f.name));
    if (!files.length) return;
    setAdding(n => n + files.length);
    const added: Flower[] = [];
    for (const file of files) {
      try {
        const drafts = await newDrafts(file);
        added.push(...await plant(drafts));
        if (drafts.length > 1) toast.success(`Found ${drafts.length} flowers in ${file.name || 'that scan'}`, { description: 'Each is in your garden on its own. Click one to name it.' });
      } catch (e) {
        toast.error(`${file.name || 'That image'} couldn't be added`, { description: (e as Error).message });
      } finally { setAdding(n => n - 1); }
    }
    if (added.length === 1) setEditing(added[0].id);
    else if (files.length > 1 && added.length) toast.success(`${added.length} flowers added to your garden`, { description: 'Click one to name it or touch up its cut-out.' });
  }

  /** Saves the cut-out editor's changes: a new version of the images, or only the name and notes. */
  async function saveFlower(f: Flower, c: FlowerChange) {
    setStatus({ kind: 'busy', text: 'Saving…' });
    try {
      let next: Flower;
      if (!c.cutout) {
        await repo.updateFlowerText(f.id, c.name, c.notes);
        next = { ...f, name: c.name, notes: c.notes };
      } else {
        next = await repo.saveFlower({ id: f.id, name: c.name, notes: c.notes, cut: c.cut, w: c.cutout.w, h: c.cutout.h }, { cutout: c.cutout.blob, edits: c.edits }, f);
        replaceLoaded(f.id, await loadFlower(next, c.cutout.blob));
        // Flowers already arranged keep their place and height, with the new cut-out's shape.
        setBouquets(bs => bs.map(b => {
          if (!b.items.some(it => it.ref === f.id && it.kind === 'flower')) return b;
          dirty.current.add(b.id);
          return { ...b, items: b.items.map(it => (it.kind === 'flower' && it.ref === f.id ? { ...it, aspect: next.w / next.h } : it)) };
        }));
      }
      setFlowers(fs => fs.map(x => (x.id === f.id ? next : x)));
      setStatus({ kind: 'ok', text: 'Everything is saved to your account' });
    } catch (e) {
      failed('The flower', e);
      throw e;
    }
  }

  /** Replaces a flower with the separate flowers found on its scan; where it was arranged, the first takes its place. */
  async function splitFlower(f: Flower, drafts: Draft[]) {
    setStatus({ kind: 'busy', text: 'Saving…' });
    try {
      const added = await plant(drafts);
      await repo.deleteFlower(f);
      setFlowers(fs => fs.filter(x => x.id !== f.id));
      replaceLoaded(f.id, null);
      const first = added[0];
      setBouquets(bs => bs.map(b => {
        if (!b.items.some(it => it.ref === f.id && it.kind === 'flower')) return b;
        dirty.current.add(b.id);
        return { ...b, items: b.items.map(it => (it.kind === 'flower' && it.ref === f.id ? { ...it, ref: first.id, aspect: first.w / first.h } : it)) };
      }));
      setHist(NO_HISTORY);
      setStatus({ kind: 'ok', text: 'Everything is saved to your account' });
      toast.success(`Split into ${added.length} flowers`);
    } catch (e) {
      failed('The flowers', e);
      throw e;
    }
  }

  async function removeFlower(id: string) {
    const f = flowers.find(x => x.id === id);
    if (!f) return;
    const using = bouquets.filter(b => b.items.some(it => it.kind === 'flower' && it.ref === id));
    const ok = await confirm({
      title: `Remove “${f.name}” from your garden?`,
      description: using.length
        ? `It is in ${using.length === 1 ? `“${using[0].name}”` : `${using.length} bouquets`} and will be taken out. This can't be undone.`
        : "This can't be undone.",
      action: 'Remove', destructive: true,
    });
    if (!ok) return;
    try { await repo.deleteFlower(f); } catch (e) { failed('Removing the flower', e); return; }
    setFlowers(fs => fs.filter(x => x.id !== id));
    replaceLoaded(id, null);
    setBouquets(bs => bs.map(b => {
      if (!using.includes(b)) return b;
      dirty.current.add(b.id);
      return { ...b, items: b.items.filter(it => !(it.kind === 'flower' && it.ref === id)) };
    }));
    setHist(NO_HISTORY);
  }

  // ---------- Vase patterns ----------
  const [addingPattern, setAddingPattern] = useState(false);
  /** Adds pattern images; with a vase selected, the first fills it. */
  async function addPatterns(files: File[]) {
    setAddingPattern(true);
    try {
      for (const file of files) {
        try {
          const img = await preparePattern(file);
          const p = await repo.addPattern(file.name.replace(/\.[^.]+$/, '') || 'Pattern', img.blob, img.w, img.h);
          setPatterns(ps => [p, ...ps]);
          await loadPattern(p);
          const sel = bouquet?.items.find(it => it.id === selected);
          if (sel?.kind === 'vase' && file === files[0]) setItem(sel.id, { pattern: p.id, patternZoom: 1, patternX: 0, patternY: 0 });
        } catch (e) {
          toast.error(`${file.name || 'That pattern'} couldn't be added`, { description: (e as Error).message });
        }
      }
    } finally { setAddingPattern(false); }
  }
  async function removePattern(p: Pattern) {
    const using = bouquets.filter(b => b.items.some(it => it.pattern === p.id));
    const ok = await confirm({
      title: `Delete the pattern “${p.name}”?`,
      description: using.length ? `Vases in ${using.length === 1 ? `“${using[0].name}”` : `${using.length} bouquets`} use it and go back to plain.` : undefined,
      action: 'Delete', destructive: true,
    });
    if (!ok) return;
    try { await repo.deletePattern(p); } catch (e) { failed('Deleting the pattern', e); return; }
    setPatterns(ps => ps.filter(x => x.id !== p.id));
    setPatternImages(m => { const n = new Map(m); n.get(p.id)?.img.close(); n.delete(p.id); return n; });
    setBouquets(bs => bs.map(b => {
      if (!using.includes(b)) return b;
      dirty.current.add(b.id);
      return { ...b, items: b.items.map(it => (it.pattern === p.id ? { ...it, pattern: null } : it)) };
    }));
    setHist(NO_HISTORY);
  }

  // ---------- The current bouquet, with undo ----------
  /**
   * Changes the current bouquet. Changes with the same `key` in a row (one drag, one slider) are a
   * single step to undo.
   */
  function change(fn: (b: Bouquet) => Bouquet, key: string | null = null) {
    if (!bouquet) return;
    const next = { ...fn(bouquet), updatedAt: Date.now() };
    dirty.current.add(bouquet.id);
    setBouquets(bs => bs.map(b => (b.id === bouquet.id ? next : b)));
    setHist(h => (key && key === h.key ? h : { past: [...h.past.slice(-80), bouquet], future: [], key }));
  }
  const endStep = () => setHist(h => ({ ...h, key: null }));
  function restore(to: Bouquet, h: History) {
    dirty.current.add(to.id);
    setBouquets(bs => bs.map(b => (b.id === to.id ? to : b)));
    setHist(h);
    if (selected && !to.items.some(it => it.id === selected)) setSelected(null);
  }
  function undo() {
    const prev = hist.past.at(-1);
    if (prev && bouquet) restore(prev, { past: hist.past.slice(0, -1), future: [bouquet, ...hist.future], key: null });
  }
  function redo() {
    const next = hist.future[0];
    if (next && bouquet) restore(next, { past: [...hist.past, bouquet], future: hist.future.slice(1), key: null });
  }

  const setItem = (id: string, patch: Partial<Item>, key: string | null = null) =>
    change(b => ({ ...b, items: b.items.map(it => (it.id === id ? { ...it, ...patch } : it)) }), key);

  /**
   * Adds a Garden flower, centred at (x, y) on the paper (shares of its size). Without a place, flowers
   * fan out across the upper middle, so ones added in a row don't hide each other.
   */
  function addFlower(id: string, x?: number, y?: number) {
    const f = flowers.find(q => q.id === id);
    if (!f || !bouquet) return;
    if (x == null || y == null) {
      const n = bouquet.items.filter(it => it.kind === 'flower').length, spots = [0, -1, 1, -2, 2, -0.5, 0.5, -1.5, 1.5];
      x = 0.5 + spots[n % spots.length] * 0.13;
      y = 0.38 + Math.abs(spots[n % spots.length]) * 0.03;
    }
    const aspect = f.w / f.h, P = bouquet.paper;
    // A third of the paper's height, but never wider than half of it.
    const h = Math.min(0.33, (0.5 * P.w) / (aspect * P.h));
    const it: Item = { id: crypto.randomUUID(), kind: 'flower', ref: id, x, y, h, aspect, rot: 0, flip: false, style: 'photo', color: '#ffffff' };
    change(b => ({ ...b, items: [...b.items, it] }));
    setSelected(it.id);
  }
  /** Adds a vase standing on the bottom edge, behind the flowers. */
  function addVase(ref: string) {
    if (!bouquet) return;
    const v = vaseShape(ref), P = bouquet.paper;
    const h = Math.min(0.45, (0.8 * P.w) / (v.aspect * P.h));
    const it: Item = { id: crypto.randomUUID(), kind: 'vase', ref, x: 0.5, y: 1 - h / 2, h, aspect: v.aspect, rot: 0, flip: false, style: 'silhouette', color: '#ffffff' };
    // Flowers go in a vase, so it starts behind them.
    change(b => ({ ...b, items: [it, ...b.items] }));
    setSelected(it.id);
  }
  function removeItem(id: string) {
    change(b => ({ ...b, items: b.items.filter(it => it.id !== id) }));
    if (selected === id) setSelected(null);
  }
  function duplicateItem(id: string) {
    const it = bouquet?.items.find(x => x.id === id);
    if (!it) return;
    const copy = duplicateOf(it, crypto.randomUUID());
    change(b => ({ ...b, items: [...b.items, copy] }));
    setSelected(copy.id);
  }
  /** Moves an item one step forward or back (`by` ±1), or all the way (±Infinity). */
  function restack(id: string, by: number) {
    change(b => {
      const i = b.items.findIndex(it => it.id === id);
      if (i < 0) return b;
      const items = [...b.items], [it] = items.splice(i, 1);
      items.splice(Math.max(0, Math.min(items.length, i + by)), 0, it);
      return { ...b, items };
    });
  }

  // ---------- Bouquets ----------
  function switchTo(id: string) {
    setCurrentId(id);
    setHist(NO_HISTORY);
    setSelected(null);
  }
  function createBouquet(from?: Bouquet) {
    const b: Bouquet = from
      ? { ...structuredClone(from), id: crypto.randomUUID(), name: `${from.name} copy`, updatedAt: Date.now() }
      : { ...newBouquet(`Bouquet ${bouquets.length + 1}`), paper: bouquet?.paper ?? newBouquet('').paper };
    dirty.current.add(b.id);
    setBouquets(bs => [b, ...bs]);
    switchTo(b.id);
  }
  async function removeBouquet(id: string) {
    const b = bouquets.find(x => x.id === id);
    if (!b) return;
    const ok = await confirm({ title: `Delete “${b.name}”?`, description: "The flowers stay in your garden. This can't be undone.", action: 'Delete', destructive: true });
    if (!ok) return;
    dirty.current.delete(id);
    try { await repo.deleteBouquet(id); } catch (e) { failed('Deleting the bouquet', e); return; }
    const rest = bouquets.filter(x => x.id !== id);
    const list = rest.length ? rest : [newBouquet('My bouquet')];
    if (!rest.length) dirty.current.add(list[0].id);
    setBouquets(list);
    if (id === currentId) switchTo(list[0].id);
  }

  const canUndo = hist.past.length > 0, canRedo = hist.future.length > 0;
  const flowerMap = useMemo(() => new Map(flowers.map(f => [f.id, f])), [flowers]);

  return {
    repo, view, setView, ready, flowers, flowerMap, loaded, adding, addFiles, editing, setEditing, saveFlower, splitFlower, removeFlower,
    patterns, patternImages, addPatterns, addingPattern, removePattern,
    bouquets, bouquet, switchTo, createBouquet, removeBouquet, flush, status,
    change, endStep, undo, redo, canUndo, canRedo, setItem, addFlower, addVase, removeItem, duplicateItem, restack,
    selected, setSelected, preview, setPreview,
  };
}

