/** Keeps the current work in the browser, so a closed tab does not lose it. Photos are too big for localStorage. */
const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const r = indexedDB.open('pegboard-holder', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('work');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const t = db.transaction('work', mode), r = f(t.objectStore('work'));
        t.oncomplete = () => resolve(r.result);
        t.onerror = t.onabort = () => reject(t.error);
      });
    } finally { db.close(); }
  } catch { return undefined; } // private mode, or storage is full: the app works without it
}
export const keep = (json: string) => run('readwrite', (s) => s.put(json, 'last'));
export const kept = () => run<string | undefined>('readonly', (s) => s.get('last') as IDBRequest<string | undefined>);
