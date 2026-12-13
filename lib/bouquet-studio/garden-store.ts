// The Garden, vase patterns and bouquets, saved to the signed-in account (Supabase), so they follow
// you to any computer or browser. Images go in the private `garden` bucket; rows are limited to
// their owner by row-level security. Each image is also cached in this browser (IndexedDB), by its
// path: a saved file never changes (a new version gets a new name), so the cache never goes stale.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import type { Bouquet, Design } from './bouquet';
import { DEFAULT_CUT, type CutSettings } from './cutout';

type DB = SupabaseClient<Database>;
const BUCKET = 'garden';

export type Flower = {
  id: string;
  name: string;
  notes: string;
  createdAt: number;
  cut: CutSettings;
  /** The cut-out's size in pixels. */
  w: number; h: number;
  /** The scan or photo (at most WORK_MAX), the cut-out PNG, and brush marks (a PNG, see cutout.ts) if any. */
  originalPath: string; cutoutPath: string; editsPath: string | null;
};

export type Pattern = { id: string; name: string; path: string; w: number; h: number };

/** Largest side kept of a scan. A flower filling half of a 16 × 20 in print at 300 dpi needs about 3000 px. */
export const WORK_MAX = 3000;

type FlowerRow = Database['public']['Tables']['garden_flowers']['Row'];
const toFlower = (r: FlowerRow): Flower => ({
  id: r.id, name: r.name, notes: r.notes, createdAt: Date.parse(r.created_at),
  cut: { ...DEFAULT_CUT, ...(r.cut as Partial<CutSettings>) }, w: r.width, h: r.height,
  originalPath: r.original_path, cutoutPath: r.cutout_path, editsPath: r.edits_path,
});

function check<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  if (res.data == null) throw new Error('No data returned');
  return res.data as NonNullable<T>;
}

const extOf = (b: Blob) => (b.type === 'image/png' ? 'png' : b.type === 'image/webp' ? 'webp' : 'jpg');
const revision = () => crypto.randomUUID().slice(0, 8);

export function createGardenRepo(db: DB, userId: string) {
  async function upload(path: string, blob: Blob) {
    const { error } = await db.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined, upsert: false });
    if (error) throw new Error(error.message);
    cachePut(path, blob).catch(() => {});
  }
  const remove = (paths: string[]) => (paths.length ? db.storage.from(BUCKET).remove(paths).then(() => {}) : Promise.resolve());

  return {
    /** An image, from this browser's copy if there is one. */
    async file(path: string): Promise<Blob> {
      const cached = await cacheGet(path).catch(() => undefined);
      if (cached) return cached;
      const { data, error } = await db.storage.from(BUCKET).download(path);
      if (error) throw new Error(error.message);
      cachePut(path, data).catch(() => {});
      return data;
    },

    // ---------- Flowers ----------
    async listFlowers(): Promise<Flower[]> {
      return check(await db.from('garden_flowers').select('*').order('created_at', { ascending: false })).map(toFlower);
    },

    /**
     * Saves a new flower, or a new version of one (`prev`). Only files given are uploaded; the old
     * versions of replaced files are deleted once the row points at the new ones.
     */
    async saveFlower(
      f: Pick<Flower, 'id' | 'name' | 'notes' | 'cut' | 'w' | 'h'>,
      files: { original?: Blob; cutout: Blob; edits: Blob | null },
      prev?: Flower,
    ): Promise<Flower> {
      const dir = `${userId}/flowers/${f.id}/${revision()}`, added: string[] = [];
      try {
        let originalPath = prev?.originalPath;
        if (files.original || !originalPath) {
          if (!files.original) throw new Error('A new flower needs its scan.');
          originalPath = `${dir}-original.${extOf(files.original)}`;
          await upload(originalPath, files.original); added.push(originalPath);
        }
        const cutoutPath = `${dir}-cutout.png`;
        await upload(cutoutPath, files.cutout); added.push(cutoutPath);
        let editsPath: string | null = null;
        if (files.edits) { editsPath = `${dir}-edits.png`; await upload(editsPath, files.edits); added.push(editsPath); }
        const row = {
          id: f.id, name: f.name.slice(0, 200) || 'Flower', notes: f.notes.slice(0, 2000), cut: f.cut as unknown as Json,
          original_path: originalPath, cutout_path: cutoutPath, edits_path: editsPath, width: f.w, height: f.h,
        };
        const saved = toFlower(check(await db.from('garden_flowers').upsert(row).select().single()));
        if (prev) await remove([prev.originalPath, prev.cutoutPath, prev.editsPath].filter((p): p is string => !!p && !added.includes(p) && p !== saved.originalPath)).catch(() => {});
        return saved;
      } catch (e) {
        await remove(added).catch(() => {});
        throw e;
      }
    },

    /** Renames a flower or changes its notes, without touching its images. */
    async updateFlowerText(id: string, name: string, notes: string) {
      const { error } = await db.from('garden_flowers').update({ name: name.slice(0, 200) || 'Flower', notes: notes.slice(0, 2000) }).eq('id', id);
      if (error) throw new Error(error.message);
    },

    async deleteFlower(f: Flower) {
      const { error } = await db.from('garden_flowers').delete().eq('id', f.id);
      if (error) throw new Error(error.message);
      // The row is gone, so files left behind are only wasted space.
      await remove([f.originalPath, f.cutoutPath, f.editsPath].filter((p): p is string => !!p)).catch(() => {});
    },

    // ---------- Vase patterns ----------
    async listPatterns(): Promise<Pattern[]> {
      return check(await db.from('vase_patterns').select('*').order('created_at', { ascending: false }))
        .map(r => ({ id: r.id, name: r.name, path: r.image_path, w: r.width, h: r.height }));
    },
    async addPattern(name: string, image: Blob, w: number, h: number): Promise<Pattern> {
      const id = crypto.randomUUID(), path = `${userId}/patterns/${id}.${extOf(image)}`;
      await upload(path, image);
      try {
        check(await db.from('vase_patterns').insert({ id, name: name.slice(0, 200) || 'Pattern', image_path: path, width: w, height: h }).select().single());
      } catch (e) { await remove([path]).catch(() => {}); throw e; }
      return { id, name, path, w, h };
    },
    async deletePattern(p: Pattern) {
      const { error } = await db.from('vase_patterns').delete().eq('id', p.id);
      if (error) throw new Error(error.message);
      await remove([p.path]).catch(() => {});
    },

    // ---------- Bouquets ----------
    async listBouquets(): Promise<Bouquet[]> {
      return check(await db.from('bouquets').select('*').order('updated_at', { ascending: false })).map(r => ({
        ...(r.design as unknown as Design), id: r.id, name: r.name, thumbnail: r.thumbnail, updatedAt: Date.parse(r.updated_at),
      }));
    },
    async saveBouquet(b: Bouquet) {
      const design: Design = { paper: b.paper, background: b.background, items: b.items };
      const { error } = await db.from('bouquets').upsert({ id: b.id, name: b.name.slice(0, 200) || 'Bouquet', design: design as unknown as Json, thumbnail: b.thumbnail ?? null });
      if (error) throw new Error(error.message);
    },
    async deleteBouquet(id: string) {
      const { error } = await db.from('bouquets').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
  };
}

export type GardenRepo = ReturnType<typeof createGardenRepo>;

// ---------- This browser's copy of the images ----------

let opening: Promise<IDBDatabase> | undefined;
function openCache() {
  opening ??= new Promise((res, rej) => {
    const req = indexedDB.open('bouquet-studio-cache', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => res(req.result);
    req.onerror = () => { opening = undefined; rej(req.error); };
  });
  return opening;
}
async function cacheGet(path: string) {
  const db = await openCache();
  return new Promise<Blob | undefined>((res, rej) => {
    const req = db.transaction('files', 'readonly').objectStore('files').get(path);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
async function cachePut(path: string, blob: Blob) {
  const db = await openCache();
  return new Promise<void>((res, rej) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(blob, path);
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
