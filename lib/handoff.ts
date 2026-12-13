// Passes one image from a studio to another (Bouquet Studio → Negative Studio) across a page load,
// through this browser's IndexedDB. Nothing is uploaded.

const DB_NAME = 'studio-handoff', STORE = 'files', KEY = 'next';
export const HANDOFF_PARAM = 'open';

function open() {
  return new Promise<IDBDatabase>((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

/** Leaves a file for the next studio to open. */
export async function leaveFile(file: File) {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ blob: file, name: file.name, type: file.type }, KEY);
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
  db.close();
}

/** Takes the file left for this studio, if any; it's gone afterwards. */
export async function takeFile(): Promise<File | null> {
  const db = await open();
  const v = await new Promise<{ blob: Blob; name: string; type: string } | undefined>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE), req = store.get(KEY);
    req.onsuccess = () => store.delete(KEY);
    tx.oncomplete = () => res(req.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
  db.close();
  return v ? new File([v.blob], v.name, { type: v.type }) : null;
}
