const DB_NAME = 'chess-notebook-local';
const DB_VERSION = 1;
const STORES = ['challenges', 'entries', 'sessions', 'annotations', 'settings', 'imports'];

let databasePromise;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Database request failed.'));
  });
}

function transactionDone(tx, fallback = 'Storage transaction failed.') {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(fallback));
    tx.onabort = () => reject(tx.error || new Error(fallback));
  });
}

export function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('challenges')) {
        const store = db.createObjectStore('challenges', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('entries')) {
        const store = db.createObjectStore('entries', { keyPath: 'id' });
        store.createIndex('challengeId', 'challengeId');
        store.createIndex('parentId', 'parentId');
        store.createIndex('updatedAt', 'updatedAt');
        store.createIndex('type', 'type');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const store = db.createObjectStore('sessions', { keyPath: 'id' });
        store.createIndex('challengeId', 'challengeId');
        store.createIndex('entryId', 'entryId');
        store.createIndex('completedAt', 'completedAt');
      }
      if (!db.objectStoreNames.contains('annotations')) {
        const store = db.createObjectStore('annotations', { keyPath: 'id' });
        store.createIndex('entryId', 'entryId');
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('imports')) db.createObjectStore('imports', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
    request.onblocked = () => reject(new Error('The database is being upgraded in another tab. Close other app tabs and retry.'));
  });
  return databasePromise;
}

export async function getAll(storeName) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const result = await requestResult(tx.objectStore(storeName).getAll());
  return result;
}

export async function getById(storeName, id) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  return requestResult(tx.objectStore(storeName).get(id));
}

export async function put(storeName, value) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const done = transactionDone(tx, 'Save failed.');
  try {
    const result = await requestResult(tx.objectStore(storeName).put(value));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* transaction already closed */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function putMany(storeMap) {
  const db = await openDatabase();
  const names = Object.keys(storeMap);
  const tx = db.transaction(names, 'readwrite');
  const done = transactionDone(tx, 'The batch could not be saved.');
  try {
    for (const [storeName, records] of Object.entries(storeMap)) {
      const store = tx.objectStore(storeName);
      for (const record of records) store.put(record);
    }
    await done;
  } catch (error) {
    try { tx.abort(); } catch { /* transaction already closed */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function deleteRecord(storeName, id) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const done = transactionDone(tx, 'Delete failed.');
  tx.objectStore(storeName).delete(id);
  await done;
}

export async function replaceAllData(data, preservedSettings = []) {
  const db = await openDatabase();
  const names = ['challenges', 'entries', 'sessions', 'annotations', 'settings', 'imports'];
  const tx = db.transaction(names, 'readwrite');
  const done = transactionDone(tx, 'Restore failed.');
  try {
    for (const name of names) {
      const store = tx.objectStore(name);
      store.clear();
      for (const record of (data[name] || [])) store.put(record);
    }
    for (const setting of preservedSettings) tx.objectStore('settings').put(setting);
    await done;
  } catch (error) {
    try { tx.abort(); } catch { /* transaction already closed */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function getSetting(key) {
  const setting = await getById('settings', key);
  return setting?.value;
}

export async function setSetting(key, value) {
  return put('settings', { key, value });
}

export const STORE_NAMES = STORES;
