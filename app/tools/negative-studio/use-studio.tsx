'use client';

// All of the studio's state, and every change to it. Components read it through useStudio().
// Image processing stays in the browser. Settings, profiles and curves go to Supabase through
// `repo`; a photo is uploaded only when it's saved as a negative to the library. Open photos are
// kept in this browser by `photo-store`.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Autosaver, type SaveStatus } from '@/lib/negative-studio/autosave';
import { backgroundMask } from '@/lib/negative-studio/background';
import {
  buildLuts, fitAspect, grayIndex, histogram, orientedCanvas, previewPixels, type Crop, type Readings, type Source,
} from '@/lib/negative-studio/canvas';
import { decodeAcv, encodeAcv, normalizeImportedCurve, parseLutText } from '@/lib/negative-studio/files';
import type { Pt, RGB } from '@/lib/negative-studio/math';
import {
  buildProjectFile, photoObjects, photoSettings, PROJECT_SUFFIX, restoredPhotoSettings, readProjectFile, recipeKey, recipeOf, safeFileName,
  type NegativeRecipe, type PhotoSettings,
} from '@/lib/negative-studio/negatives';
import { cyanotypePreview, download, jpeg, type Photo } from '@/lib/negative-studio/output';
import { deleteFile, loadSession, saveFile, saveSession, type StoredSession } from '@/lib/negative-studio/photo-store';
import { HANDOFF_PARAM, takeFile } from '@/lib/handoff';
import {
  curveFn, fitCurve as fitCurveFor, LINEAR, readingsToDarkness, responseFn as responseFor, toneFn as toneFor,
} from '@/lib/negative-studio/pipeline';
import type { NewCalibration, ProfileFields, Repo } from '@/lib/negative-studio/repo';
import {
  DEFAULT_SETTINGS, mergeSettings, type Profile, type SavedCurve, type SavedNegative, type Settings, type StudioData, type StudioUser,
} from '@/lib/negative-studio/types';
import { useConfirm } from './confirm';

// The photo keys of `settings` (PHOTO_KEYS) belong to the active tab; the other tabs keep their own copy.

/** A point to go back to: the editor settings and how the photo is turned and cropped. */
type Snapshot = { settings: Settings; photo: Pick<Photo, 'rot' | 'flip' | 'crop'> | null };
/** Undo history. Edits with the same key in quick succession (one slider drag) make one step. */
type History = { past: Snapshot[]; future: Snapshot[]; key: string; at: number };
const NO_HISTORY: History = { past: [], future: [], key: '', at: 0 };
const HISTORY_LIMIT = 100, COALESCE_MS = 1000;

/** Which library negative a tab is, and its recipe when it was last saved (to spot unsaved changes). */
export type SavedLink = { id: string; key: string };
/**
 * `key` names the tab's file in the browser's photo store; `id` only lasts until the page is reloaded.
 * `file` is the original photo, as opened.
 */
export type Tab = Photo & {
  id: number; key: string; name: string; info: string; file: Blob; settings: PhotoSettings; history: History; saved: SavedLink | null;
};

type State = {
  settings: Settings;
  profiles: Profile[];
  curves: SavedCurve[];
  tabs: Tab[];
  activeId: number | null;
  /** The crop being drawn, while crop mode is on. */
  cropDraft: Crop | null | undefined;
  /** The active tab's undo history; the other tabs keep their own. */
  history: History;
  nextId: number;
};

export type CalibrationTarget = { kind: 'new'; name: string | null; paper: string | null; lightSource: string | null; sensitizer: string | null; printerFilm: string | null; rinse: string | null; notes: string | null } | { kind: 'retest'; profileId: string };

const toSeconds = (minutes: number | null) => minutes != null && isFinite(minutes) && minutes >= 0 ? Math.round(minutes * 60) : null;
const calibrated = (profiles: Profile[], id: string) => id === 'model' ? null : profiles.find(p => p.id === id && p.calibration) ?? null;
const refit = (s: Settings, profiles: Profile[]): Settings =>
  ({ ...s, curve: fitCurveFor(responseFor(calibrated(profiles, s.profile)?.calibration ?? null, s.model)), curveAuto: true });

/** Leaves the active tab: its settings and crop go back into the tab list. */
function stash(st: State): Tab[] {
  return st.tabs.map(t => t.id !== st.activeId ? t
    : { ...t, settings: photoSettings(st.settings), crop: st.cropDraft !== undefined ? st.cropDraft : t.crop, history: st.history });
}
function activateState(st: State, id: number | null): Partial<State> {
  const tabs = stash(st), next = tabs.find(t => t.id === id) ?? null;
  let settings = st.settings;
  if (next) {
    settings = { ...settings, ...structuredClone(next.settings) };
    // The process profile is shared, so it may have changed since this tab was last shown.
    if (settings.curveAuto || !settings.curve) settings = refit(settings, st.profiles);
  }
  return { tabs, activeId: next?.id ?? null, settings, cropDraft: undefined, history: next?.history ?? NO_HISTORY };
}

/** Every new photo starts from the default edits; the print setup (size, resolution, mirror…) carries over. */
function newPhotoSettings(st: State): Settings {
  const d = structuredClone(DEFAULT_SETTINGS);
  return refit({ ...st.settings, aspect: d.aspect, bw: d.bw, tone: d.tone, background: d.background }, st.profiles);
}

// Names some apps give files they hand over (Continuity Camera, pasted images) instead of a real file name.
const PLACEHOLDER_NAME = /^(tempImage\w*|image|img|photo|blob|untitled|screenshot)$/i;
function photoName(file: File, id: number) {
  const base = (file.name || '').replace(/\.[^.]+$/, '').trim();
  return base && !PLACEHOLDER_NAME.test(base) ? base : `Photo ${id}`;
}

export const isProjectFile = (f: File) => /\.zip$/i.test(f.name) || f.type === 'application/zip';

async function decode(file: Blob): Promise<Source> {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    return new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
}

/** What the browser keeps of the open photos: everything but the pixels and the undo history. */
function storedSession(st: State): StoredSession {
  const tabs = stash(st).map(({ key, name, info, rot, flip, crop, settings, saved }) => ({ key, name, info, rot, flip, crop, settings, saved }));
  return { tabs, activeKey: st.tabs.find(t => t.id === st.activeId)?.key ?? null };
}

function snapshot(st: State): Snapshot {
  const t = st.tabs.find(t => t.id === st.activeId);
  return { settings: st.settings, photo: t ? { rot: t.rot, flip: t.flip, crop: t.crop } : null };
}
/** Goes back to a snapshot, keeping what isn't an edit: which view is shown and where the split is. */
function restore(st: State, snap: Snapshot): Partial<State> {
  let settings = { ...snap.settings, view: st.settings.view, split: st.settings.split };
  if (!calibrated(st.profiles, settings.profile)) settings = refit({ ...settings, profile: 'model' }, st.profiles);
  const tabs = snap.photo ? st.tabs.map(t => t.id === st.activeId ? { ...t, ...snap.photo } : t) : st.tabs;
  return { settings, tabs, cropDraft: undefined };
}

/** Which field changed, so drags of different sliders become separate undo steps. */
function changedKey<T extends object>(a: T, b: T) {
  return (Object.keys(b) as (keyof T)[]).find(k => a[k] !== b[k])?.toString() ?? '';
}

function initialState(data: StudioData): State {
  let settings = mergeSettings(data.settings);
  if (!calibrated(data.profiles, settings.profile)) settings.profile = 'model';
  if (!settings.curve) settings = refit(settings, data.profiles);
  return { settings, profiles: data.profiles, curves: data.curves, tabs: [], activeId: null, cropDraft: undefined, history: NO_HISTORY, nextId: 1 };
}

function useStudioState({ user, data, repo }: { user: StudioUser; data: StudioData; repo: Repo }) {
  const confirm = useConfirm();
  const [st, setSt] = useState(() => initialState(data));
  const set = (fn: (st: State) => Partial<State>) => setSt(s => ({ ...s, ...fn(s) }));
  /** An undoable change. Changes with the same key less than a second apart are undone together. */
  const edit = (key: string, fn: (st: State) => Partial<State>) => setSt(s => {
    const patch = fn(s);
    if (!Object.keys(patch).length) return s;
    const now = Date.now(), h = s.history, coalesce = key === h.key && now - h.at < COALESCE_MS;
    const past = coalesce ? h.past : [...h.past, snapshot(s)].slice(-HISTORY_LIMIT);
    return { ...s, ...patch, history: { past, future: [], key, at: now } };
  });
  const setSettings = (key: string, fn: (s: Settings, st: State) => Partial<Settings>) =>
    edit(key, st => ({ settings: { ...st.settings, ...fn(st.settings, st) } }));
  const undo = () => set(st => {
    const h = st.history, prev = h.past.at(-1);
    return prev ? { ...restore(st, prev), history: { past: h.past.slice(0, -1), future: [snapshot(st), ...h.future], key: '', at: 0 } } : {};
  });
  const redo = () => set(st => {
    const h = st.history, next = h.future[0];
    return next ? { ...restore(st, next), history: { past: [...h.past, snapshot(st)], future: h.future.slice(1), key: '', at: 0 } } : {};
  });
  const { settings, profiles, tabs, activeId, cropDraft } = st;

  // ---------- Cloud saving ----------
  const [status, setStatus] = useState<SaveStatus>({ kind: 'ok', text: 'Saved to your account' });
  const [saver] = useState(() => new Autosaver(st.settings, s => repo.saveSettings(s), setStatus));
  useEffect(() => saver.update(settings), [saver, settings]);
  useEffect(() => {
    // Best effort: write pending changes when the tab is hidden or closed.
    const onHide = () => { if (document.visibilityState === 'hidden') saver.flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); saver.dispose(); };
  }, [saver]);
  // Something like a delete or a new profile: tell the user if the cloud call fails.
  async function cloud<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
    setStatus({ kind: 'busy', text: 'Saving…' });
    try { const r = await fn(); setStatus({ kind: 'ok', text: 'Saved' }); return r; }
    catch (e) { setStatus({ kind: 'err', text: 'Not saved' }); toast.error(`Couldn't ${what}`, { description: (e as Error).message }); return undefined; }
  }

  // ---------- Derived image data ----------
  const profile = useMemo(() => calibrated(profiles, settings.profile), [profiles, settings.profile]);
  const calibration = profile?.calibration ?? null;
  const response = useMemo(() => responseFor(calibration, settings.model), [calibration, settings.model]);
  const curve = useMemo(() => curveFn(settings.curve), [settings.curve]);
  const tone = useMemo(() => toneFor(settings.tone), [settings.tone]);
  const luts = useMemo(() => buildLuts(tone, curve, response, calibration), [tone, curve, response, calibration]);

  const active = tabs.find(t => t.id === activeId) ?? null;
  const src = active?.src ?? null, rot = active?.rot ?? 0, flip = active?.flip ?? false, crop = active?.crop ?? null;
  const cropping = cropDraft !== undefined;
  const preview = useMemo(() => src && previewPixels(src, { rot, flip }, crop), [src, rot, flip, crop]);
  const gidx = useMemo(() => preview && grayIndex(preview, settings.bw), [preview, settings.bw]);
  const oriented = useMemo(() => cropping && src ? orientedCanvas(src, { rot, flip }) : null, [cropping, src, rot, flip]);
  const background = settings.background;
  /** How much of each preview pixel is subject (255) rather than removed background, or null when nothing is removed. */
  const mask = useMemo(
    () => preview && background.on ? backgroundMask(preview.rgb, preview.w, preview.h, background) : null,
    [preview, background],
  );
  const hist = useMemo(() => gidx && histogram(gidx, tone, mask), [gidx, tone, mask]);

  // ---------- Photo tabs ----------
  /**
   * Opens a photo in a new tab after the current one. A new photo starts from the default edits;
   * a saved negative or project file brings its recipe.
   */
  function addTab(file: Blob, img: Source, opts: { name: (id: number) => string; info: string; recipe?: NegativeRecipe; saved?: SavedLink | null }) {
    const key = crypto.randomUUID();
    saveFile(user.id, key, file).catch(storageFailed);
    set(st => {
      const tabs = stash(st), at = st.activeId != null ? tabs.findIndex(t => t.id === st.activeId) + 1 : tabs.length;
      const r = opts.recipe;
      // A saved negative keeps its own curve; the preview uses the profile it was made with, if it still exists.
      const settings = r
        ? { ...st.settings, ...structuredClone(r.settings), model: r.model, profile: calibrated(st.profiles, r.profile) ? r.profile : 'model' }
        : newPhotoSettings(st);
      const tab: Tab = {
        id: st.nextId, key, src: img, file, name: opts.name(st.nextId), info: opts.info,
        rot: r?.rot ?? 0, flip: r?.flip ?? false, crop: r?.crop ?? null, settings: photoSettings(settings), history: NO_HISTORY, saved: opts.saved ?? null,
      };
      return { tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)], activeId: tab.id, nextId: st.nextId + 1, settings, cropDraft: undefined, history: NO_HISTORY };
    });
  }
  async function loadFile(file: File) {
    let img: Source;
    try { img = await decode(file); } catch {
      toast.error(`${file.name || 'This file'} couldn't be opened`, { description: 'Try exporting it as a JPEG, PNG or TIFF (TIFF works in Safari).' });
      return;
    }
    addTab(file, img, { name: id => photoName(file, id), info: `${file.name || 'Pasted image'} · ${img.width} × ${img.height} px` });
  }
  /** Photos open in new tabs; project files (.zip) open with their edits. */
  async function openFiles(files: File[]) {
    for (const f of files) await (isProjectFile(f) ? importProject(f) : loadFile(f));
  }
  function closeTab(id: number) {
    const tab = tabs.find(t => t.id === id);
    if (!tab) return;
    set(st => {
      const i = st.tabs.findIndex(t => t.id === id);
      const patch = id === st.activeId ? activateState(st, (st.tabs[i + 1] ?? st.tabs[i - 1])?.id ?? null) : {};
      return { ...patch, tabs: (patch.tabs ?? st.tabs).filter(t => t.id !== id) };
    });
    if ('close' in tab.src) tab.src.close();
    deleteFile(user.id, tab.key).catch(() => { /* removed on the next load */ });
  }
  const renameTab = (id: number, name: string) =>
    set(st => ({ tabs: st.tabs.map(t => t.id === id ? { ...t, name } : t) }));
  // Bitmaps are released when the studio goes away.
  const tabsRef = useRef(tabs);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);
  useEffect(() => () => { for (const t of tabsRef.current) if ('close' in t.src) t.src.close(); }, []);

  // ---------- Keeping open photos across reloads ----------
  const storageWarned = useRef(false);
  function storageFailed() {
    if (storageWarned.current) return;
    storageWarned.current = true;
    toast.error("Your photos can't be kept in this browser", { description: 'They will be gone if you reload or close the page. The browser may be out of space or in private mode.' });
  }
  // Nothing is written until the saved photos are back, so an empty studio can't overwrite them.
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await loadSession(user.id);
        if (!saved || cancelled) return;
        const restored: Omit<Tab, 'id'>[] = [];
        for (const t of saved.session.tabs) {
          const file = saved.files.get(t.key)!;
          try { restored.push({ ...t, src: await decode(file), file, settings: t.settings as PhotoSettings, history: NO_HISTORY, saved: t.saved ?? null }); }
          catch { /* a file the browser can no longer open */ }
        }
        if (cancelled) { for (const t of restored) if ('close' in t.src) t.src.close(); return; }
        set(st => {
          // Photos opened while these were loading stay open, after them.
          const back = restored.map((t, i): Tab => ({ ...t, id: st.nextId + i, settings: restoredPhotoSettings(t.settings, photoSettings(st.settings)) }));
          const withBack = { ...st, tabs: [...back, ...st.tabs], nextId: st.nextId + back.length };
          const activeId = st.activeId ?? back.find(t => t.key === saved.session.activeKey)?.id ?? back[0]?.id ?? null;
          return { tabs: withBack.tabs, nextId: withBack.nextId, ...(activeId !== st.activeId ? activateState(withBack, activeId) : {}) };
        });
      } catch { storageFailed(); }
      finally { if (!cancelled) setRestoring(false); }
    })();
    return () => { cancelled = true; };
    // Runs once, for the signed-in user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const stRef = useRef(st);
  useEffect(() => { stRef.current = st; }, [st]);
  useEffect(() => {
    if (restoring) return;
    const t = setTimeout(() => saveSession(user.id, storedSession(st)).catch(storageFailed), 500);
    return () => clearTimeout(t);
  }, [restoring, st, user.id]);
  useEffect(() => {
    if (restoring) return;
    // A reload right after an edit: write it now rather than after the delay.
    const now = () => { if (document.visibilityState === 'hidden') saveSession(user.id, storedSession(stRef.current)).catch(() => {}); };
    document.addEventListener('visibilitychange', now);
    window.addEventListener('pagehide', now);
    return () => { document.removeEventListener('visibilitychange', now); window.removeEventListener('pagehide', now); };
  }, [restoring, user.id]);

  // An image sent from another studio (a bouquet from Bouquet Studio) opens in a new tab once the saved photos are back.
  const handedOff = useRef(false);
  useEffect(() => {
    if (restoring || handedOff.current) return;
    handedOff.current = true;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(HANDOFF_PARAM)) return;
    url.searchParams.delete(HANDOFF_PARAM);
    window.history.replaceState(null, '', url);
    takeFile()
      .then(f => f && loadFile(f))
      .catch(() => toast.error("The image from the other studio couldn't be opened", { description: 'Download it there and open it here instead.' }));
    // Once, when restoring is done; loadFile only reads state through set().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoring]);

  // ---------- Saved negatives (the library) and project files ----------
  const [negatives, setNegatives] = useState<SavedNegative[] | null>(null);
  const [negativesError, setNegativesError] = useState<string | null>(null);
  async function loadNegatives() {
    setNegativesError(null);
    try { setNegatives(await repo.listNegatives()); }
    catch (e) { setNegativesError((e as Error).message); }
  }
  const activeRecipe = useMemo(() => active ? recipeOf({ rot, flip, crop }, settings) : null, [active, rot, flip, crop, settings]);
  /** The active tab is a saved negative with changes since it was saved. */
  const unsaved = !!(active?.saved && activeRecipe && recipeKey(active.name, activeRecipe) !== active.saved.key);
  const profileName = (id: string) => id === 'model' ? null : profiles.find(p => p.id === id)?.name ?? null;

  /** A small picture of the simulated print, for the library. */
  async function thumbnail(t: Tab) {
    try {
      const blob = await jpeg(cyanotypePreview(t, settings.bw, settings.background, luts, 360), 0.8);
      return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
    } catch { return null; }
  }
  /** Saves the active photo to the library, or updates it if it's already there. */
  async function saveNegative() {
    const t = active, recipe = activeRecipe;
    if (!t || !recipe) { toast('Open a photo first.'); return false; }
    const fields = { name: t.name, recipe, info: t.info, thumbnail: await thumbnail(t) };
    const firstSave = !t.saved;
    const n = await cloud('save the negative', () => t.saved
      ? repo.updateNegative(t.saved.id, fields)
      : repo.createNegative(fields, t.file, t.info.split(' · ')[0]));
    if (!n) return false;
    const link = { id: n.id, key: recipeKey(fields.name, recipe) };
    set(st => ({ tabs: st.tabs.map(x => x.key === t.key ? { ...x, saved: link } : x) }));
    setNegatives(list => list && [n, ...list.filter(x => x.id !== n.id)]);
    toast.success(firstSave ? `Saved “${n.name}” to your negatives` : `Updated “${n.name}”`);
    return true;
  }
  /** Opens a library negative in a new tab, or switches to it if it's already open. */
  async function openNegative(n: SavedNegative) {
    const open = st.tabs.find(t => t.saved?.id === n.id);
    if (open) { set(st => open.id === st.activeId ? {} : activateState(st, open.id)); return true; }
    let file: Blob, img: Source;
    try { file = await repo.downloadNegativePhoto(n.photoPath); img = await decode(file); }
    catch (e) { toast.error(`Couldn't open “${n.name}”`, { description: (e as Error).message }); return false; }
    addTab(file, img, { name: () => n.name, info: n.info ?? `${img.width} × ${img.height} px`, recipe: n.recipe, saved: { id: n.id, key: recipeKey(n.name, n.recipe) } });
    return true;
  }
  async function deleteNegative(n: SavedNegative) {
    if (!await confirm({
      title: `Delete “${n.name}” from your negatives?`, action: 'Delete', destructive: true,
      description: 'Its photo and edits are removed from your account. This can’t be undone. Tabs where it’s open stay open.',
    })) return false;
    if (!await cloud('delete the negative', () => repo.deleteNegative(n).then(() => true))) return false;
    setNegatives(list => list && list.filter(x => x.id !== n.id));
    set(st => ({ tabs: st.tabs.map(t => t.saved?.id === n.id ? { ...t, saved: null } : t) }));
    return true;
  }
  /** Downloads a project file (.zip with the original photo and its edits) for the active tab. */
  async function exportProject() {
    const t = active, recipe = activeRecipe;
    if (!t || !recipe) { toast('Open a photo first.'); return; }
    try {
      const blob = await buildProjectFile({ name: t.name, recipe, photo: t.file, photoName: t.info.split(' · ')[0], info: t.info, profileName: profileName(recipe.profile) });
      download(blob, safeFileName(t.name) + PROJECT_SUFFIX);
    } catch (e) { toast.error("Couldn't make the project file", { description: (e as Error).message }); }
  }
  /** The same, for a library negative that may not be open. */
  async function exportSavedNegative(n: SavedNegative) {
    try {
      const photo = await repo.downloadNegativePhoto(n.photoPath);
      const blob = await buildProjectFile({ name: n.name, recipe: n.recipe, photo, photoName: photoObjects(n.photoPath).path.split('/').pop()!, info: n.info, profileName: profileName(n.recipe.profile) });
      download(blob, safeFileName(n.name) + PROJECT_SUFFIX);
    } catch (e) { toast.error("Couldn't make the project file", { description: (e as Error).message }); }
  }
  async function importProject(file: File) {
    try {
      const p = await readProjectFile(file), img = await decode(p.photo);
      addTab(p.photo, img, { name: () => p.name, info: p.info ?? `${p.photoName} · ${img.width} × ${img.height} px`, recipe: p.recipe });
      if (p.recipe.profile !== 'model' && !calibrated(profiles, p.recipe.profile)) {
        toast(`“${p.name}” opened with its own curve`, { description: `It was made with ${p.profileName ? `the profile “${p.profileName}”` : 'a profile'} that isn't in your account, so the preview uses the generic model.` });
      }
    } catch (e) { toast.error(`${file.name} couldn't be opened`, { description: (e as Error).message }); }
  }

  // ---------- Crop & orientation ----------
  function rotate(quarterTurns: 1 | -1) {
    edit('rotate', st => {
      const t = st.tabs.find(t => t.id === st.activeId); if (!t) return {};
      const rot = (t.rot + quarterTurns + 4) % 4, crop = fitAspect(null, st.settings.aspect, t.src, rot);
      return { tabs: st.tabs.map(x => x === t ? { ...t, rot, crop } : x), cropDraft: st.cropDraft === undefined ? undefined : crop ?? fullCrop({ ...t, rot }, st.settings.aspect) };
    });
  }
  function flipPhoto() {
    const mirror = (c: Crop | null) => c && { ...c, x: 1 - c.x - c.w };
    edit('flip', st => ({
      tabs: st.tabs.map(t => t.id === st.activeId ? { ...t, flip: !t.flip, crop: mirror(t.crop) } : t),
      cropDraft: st.cropDraft === undefined ? undefined : mirror(st.cropDraft),
    }));
  }
  function setAspect(aspect: string) {
    edit('aspect', st => {
      const t = st.tabs.find(t => t.id === st.activeId), settings = { ...st.settings, aspect };
      if (!t) return { settings };
      if (st.cropDraft !== undefined) return { settings, cropDraft: fitAspect(st.cropDraft, aspect, t.src, t.rot) };
      return { settings, tabs: st.tabs.map(x => x === t ? { ...t, crop: fitAspect(t.crop, aspect, t.src, t.rot) } : x) };
    });
  }
  /** The largest crop the aspect ratio allows: where a new crop starts, so it can be shrunk from there. */
  const fullCrop = (t: Tab, aspect: string): Crop => fitAspect(null, aspect, t.src, t.rot) ?? { x: 0, y: 0, w: 1, h: 1 };
  const startCrop = () => set(st => {
    const t = st.tabs.find(t => t.id === st.activeId);
    return { cropDraft: t ? t.crop ?? fullCrop(t, st.settings.aspect) : null };
  });
  function finishCrop() {
    edit('crop', st => st.cropDraft === undefined ? {} : {
      tabs: st.tabs.map(t => t.id === st.activeId ? { ...t, crop: st.cropDraft ?? null } : t), cropDraft: undefined,
    });
  }
  function resetCrop() {
    edit('reset-crop', st => {
      const t = st.tabs.find(t => t.id === st.activeId); if (!t) return {};
      if (st.cropDraft !== undefined) return { cropDraft: fullCrop(t, st.settings.aspect) };
      const c = fitAspect(null, st.settings.aspect, t.src, t.rot);
      return { tabs: st.tabs.map(x => x === t ? { ...t, crop: c } : x) };
    });
  }
  const setCropDraft = (c: Crop | null) => set(() => ({ cropDraft: c }));

  // ---------- Curve ----------
  const fitCurve = () => setSettings('fit', (s, st) => refit(s, st.profiles));
  const linearCurve = () => setSettings('linear', () => ({ curve: LINEAR.map(p => [...p] as Pt), curveAuto: false }));
  const setCurvePoints = (curve: Pt[], key = 'curve') => setSettings(key, () => ({ curve, curveAuto: false }));
  /** Changes the generic process model; an auto-fitted curve follows it. */
  const setModel = (model: Settings['model']) =>
    setSettings('model:' + changedKey(settings.model, model), (s, st) => { const n = { ...s, model }; return n.curveAuto ? refit(n, st.profiles) : n; });
  // Remembers the curve per profile, so coming back to a profile restores a hand-tuned curve.
  function selectProfile(id: string) {
    setSettings('profile', (s, st) => {
      const curveByProfile = { ...s.curveByProfile, [s.profile]: { curve: s.curve, curveAuto: s.curveAuto } };
      const n = { ...s, profile: id, curveByProfile }, saved = curveByProfile[id];
      return saved && saved.curve && !saved.curveAuto ? { ...n, curve: structuredClone(saved.curve), curveAuto: false } : refit(n, st.profiles);
    });
  }
  const exportAcv = () => download(new Blob([encodeAcv(settings.curve || LINEAR)]), 'cyanotype-negative-curve.acv');
  async function importCurve(file: File, madeForPositive: boolean) {
    try {
      const pts = /\.acv$/i.test(file.name) ? decodeAcv(await file.arrayBuffer()) : parseLutText(await file.text());
      setCurvePoints(normalizeImportedCurve(pts, madeForPositive), 'import');
    } catch { toast.error("Couldn't read that curve file", { description: 'Supported: Photoshop .acv and 1D LUT .cube files.' }); }
  }
  function loadSavedCurve(id: string) {
    const c = st.curves.find(c => c.id === id);
    if (c) setCurvePoints(structuredClone(c.points), 'load-curve');
  }
  async function saveCurve(name: string) {
    const saved = await cloud('save the curve', () => repo.createCurve({ name, points: settings.curve || LINEAR, profileId: profile?.id ?? null }));
    if (saved) set(st => ({ curves: [...st.curves, saved] }));
    return saved;
  }
  async function deleteCurve(id: string) {
    const c = st.curves.find(c => c.id === id);
    if (!c || !await confirm({ title: `Delete the curve “${c.name}”?`, action: 'Delete', destructive: true })) return false;
    if (!await cloud('delete the curve', () => repo.deleteCurve(id).then(() => true))) return false;
    set(st => ({ curves: st.curves.filter(x => x.id !== id) }));
    return true;
  }

  // ---------- Calibration ----------
  async function saveCalibration(target: CalibrationTarget, readings: Readings, exposureMinutes: number | null, conditions: string | null) {
    const exposureSeconds = toSeconds(exposureMinutes);
    const cal: NewCalibration = {
      darkness: readingsToDarkness(readings.L), colors: readings.colors,
      readingsLstar: readings.L.map(v => +v.toFixed(2)), exposureSeconds, conditions,
    };
    let updated: Profile | undefined;
    if (target.kind === 'new') {
      updated = await cloud('save the profile', () => repo.createProfile({
        name: target.name || `Calibration ${new Date().toLocaleDateString()}`, paper: target.paper, lightSource: target.lightSource,
        sensitizer: target.sensitizer, printerFilm: target.printerFilm, rinse: target.rinse, notes: target.notes, exposureSeconds,
      }, cal));
    } else {
      const p = profiles.find(p => p.id === target.profileId)!;
      const c = await cloud('save the calibration', () => repo.addCalibration(p.id, cal));
      if (c) updated = { ...p, calibration: c, calibrationCount: p.calibrationCount + 1 };
    }
    if (!updated) return false;
    const u = updated;
    set(st => {
      const profiles = st.profiles.some(p => p.id === u.id) ? st.profiles.map(p => p.id === u.id ? u : p) : [...st.profiles, u];
      const s = st.settings, curveByProfile = { ...s.curveByProfile, [s.profile]: { curve: s.curve, curveAuto: s.curveAuto } };
      return { profiles, settings: refit({ ...s, profile: u.id, curveByProfile }, profiles) };
    });
    return true;
  }
  /** Changes a profile's details and its active calibration in place. New readings (a fresh scan) replace the old ones. */
  async function editProfile(id: string, fields: Omit<ProfileFields, 'exposureSeconds'>, readings: Readings | null, exposureMinutes: number | null, conditions: string | null) {
    const p = profiles.find(p => p.id === id), old = p?.calibration;
    if (!p || !old) return false;
    const exposureSeconds = toSeconds(exposureMinutes);
    const cal: NewCalibration = readings
      ? { darkness: readingsToDarkness(readings.L), colors: readings.colors, readingsLstar: readings.L.map(v => +v.toFixed(2)), exposureSeconds, conditions }
      : { darkness: old.darkness, colors: old.colors, readingsLstar: old.readingsLstar, exposureSeconds, conditions };
    const c = await cloud('save the profile', async () => {
      await repo.updateProfile(id, { ...fields, exposureSeconds });
      return repo.updateCalibration(old.id, cal, !!readings);
    });
    if (!c) return false;
    const u: Profile = { ...p, ...fields, exposureSeconds, calibration: c };
    set(st => {
      const profiles = st.profiles.map(p => p.id === id ? u : p);
      // New readings change the response, so refit the curve unless it was tuned by hand.
      const s = st.settings;
      if (!readings || s.profile !== id || !s.curveAuto) return { profiles };
      return { profiles, settings: refit(s, profiles) };
    });
    return true;
  }
  async function deleteProfile() {
    const p = profile;
    if (!p) { toast('Select a calibrated profile in step 4 first.'); return; }
    const history = p.calibrationCount > 1 ? ` and all ${p.calibrationCount} of its calibrations` : '';
    if (!await confirm({ title: `Delete the profile “${p.name}”${history}?`, description: 'Curves saved with it are kept.', action: 'Delete profile', destructive: true })) return;
    if (!await cloud('delete the profile', () => repo.deleteProfile(p.id).then(() => true))) return;
    set(st => {
      const profiles = st.profiles.filter(x => x.id !== p.id);
      const curveByProfile = { ...st.settings.curveByProfile }; delete curveByProfile[p.id];
      return {
        profiles, curves: st.curves.map(c => c.profileId === p.id ? { ...c, profileId: null } : c),
        settings: refit({ ...st.settings, profile: 'model', curveByProfile }, profiles),
      };
    });
  }

  // ---------- Data from the previous, browser-only version ----------
  const legacyChecked = useRef(false);
  useEffect(() => {
    if (legacyChecked.current) return;
    legacyChecked.current = true;
    const flag = 'cns.imported.' + user.id;
    const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem('cns.' + k); return v ? JSON.parse(v) : d; } catch { return d; } };
    if (read<string | null>('imported.' + user.id, null)) return;
    const cals = read<{ name: string; ds: number[]; colors: RGB[] | null }[]>('calibrations', [])
      .filter(c => c && Array.isArray(c.ds) && c.ds.length === 21);
    const legacyCurves = read<{ name: string; curve: Pt[] }[]>('curves', []).filter(c => c && Array.isArray(c.curve));
    const legacyState = data.settings ? null : read<Record<string, unknown> | null>('state', null);
    if (!cals.length && !legacyCurves.length && !legacyState) return;
    const what = [cals.length && `${cals.length} calibration${cals.length > 1 ? 's' : ''}`, legacyCurves.length && `${legacyCurves.length} curve${legacyCurves.length > 1 ? 's' : ''}`, legacyState && 'your settings']
      .filter(Boolean).join(', ');
    const remember = (v: string) => { try { localStorage.setItem(flag, JSON.stringify(v)); } catch { /* private mode */ } };
    (async () => {
      if (!await confirm({
        title: 'Copy your earlier data to your account?', action: 'Copy to my account', cancel: 'Not now',
        description: `This browser has ${what} from the earlier version of Negative Studio.`,
      })) return remember('declined');
      const ids: Record<string, string> = {}, newProfiles: Profile[] = [], newCurves: SavedCurve[] = [];
      const ok = await cloud('import your saved data', async () => {
        for (const [i, c] of cals.entries()) {
          const p = await repo.createProfile(
            { name: String(c.name || `Calibration ${i + 1}`).slice(0, 200), paper: null, lightSource: null, sensitizer: null, printerFilm: null, rinse: null, notes: null, exposureSeconds: null },
            { darkness: c.ds, colors: Array.isArray(c.colors) && c.colors.length === 21 ? c.colors : null, readingsLstar: null, exposureSeconds: null, conditions: null },
          );
          newProfiles.push(p); ids['cal:' + i] = p.id;
        }
        for (const c of legacyCurves) newCurves.push(await repo.createCurve({ name: String(c.name || 'Imported curve').slice(0, 200), points: c.curve, profileId: null }));
        return true;
      });
      if (!ok) return;
      remember('done');
      set(st => {
        const profiles = [...st.profiles, ...newProfiles];
        let settings = st.settings;
        if (legacyState) {
          settings = mergeSettings(legacyState);
          settings.profile = ids[settings.profile] ?? 'model';
          settings.curveByProfile = {};
        }
        if (!settings.curve) settings = refit(settings, profiles);
        return { profiles, curves: [...st.curves, ...newCurves], settings };
      });
    })();
    // Runs once, on the data the page was loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    user, status, settings, profiles, curves: st.curves, tabs, active, cropping, cropDraft,
    profile, calibration, response, curve, tone, luts, preview, gidx, mask, oriented, hist,
    canUndo: st.history.past.length > 0, canRedo: st.history.future.length > 0, undo, redo,
    setBw: (bw: Settings['bw']) => setSettings('bw:' + changedKey(settings.bw, bw), () => ({ bw })),
    setTone: (tone: Settings['tone']) => setSettings('tone:' + changedKey(settings.tone, tone), () => ({ tone })),
    setBackground: (b: Partial<Settings['background']>) => setSettings('background:' + Object.keys(b).join(), s => ({ background: { ...s.background, ...b } })),
    resetTone: () => setSettings('reset-tone', () => ({ tone: structuredClone(DEFAULT_SETTINGS.tone) })),
    setPrint: (p: Partial<Settings['print']>) => setSettings('print:' + Object.keys(p).join(), s => ({ print: { ...s.print, ...p } })),
    // Not edits, so they stay out of the undo history.
    setView: (view: Settings['view']) => set(st => ({ settings: { ...st.settings, view } })),
    setSplit: (split: number) => set(st => ({ settings: { ...st.settings, split } })),
    openFiles, activate: (id: number) => set(st => id === st.activeId ? {} : activateState(st, id)), closeTab, renameTab,
    rotate, flipPhoto, setAspect, startCrop, finishCrop, resetCrop, setCropDraft,
    fitCurve, linearCurve, setCurvePoints, setModel, selectProfile, exportAcv, importCurve, loadSavedCurve, saveCurve, deleteCurve,
    saveCalibration, editProfile, deleteProfile,
    negatives, negativesError, loadNegatives, unsaved, saveNegative, openNegative, deleteNegative, exportProject, exportSavedNegative, profileName,
  };
}

export type Studio = ReturnType<typeof useStudioState>;
const StudioContext = createContext<Studio | null>(null);

export function StudioProvider({ user, data, repo, children }: { user: StudioUser; data: StudioData; repo: Repo; children: React.ReactNode }) {
  const studio = useStudioState({ user, data, repo });
  return <StudioContext.Provider value={studio}>{children}</StudioContext.Provider>;
}

export function useStudio() {
  const s = useContext(StudioContext);
  if (!s) throw new Error('useStudio must be used inside <StudioProvider>');
  return s;
}
