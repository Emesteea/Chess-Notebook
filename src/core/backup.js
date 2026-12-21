import { getAll, getSetting, replaceAllData, setSetting } from './db.js';
import { safeFilename, sanitizeRichText, startOfDayStamp } from './utils.js';

const FORMAT = 'chess-notebook-backup';
const VERSION = 1;
let backupTimer;
let statusListener = () => {};

export function setBackupStatusListener(listener) {
  statusListener = typeof listener === 'function' ? listener : () => {};
}

function announce(status, message) {
  statusListener({ status, message });
}

export async function createBackupPayload() {
  const [challenges, entries, sessions, annotations, imports, settings] = await Promise.all([
    getAll('challenges'), getAll('entries'), getAll('sessions'), getAll('annotations'), getAll('imports'), getAll('settings'),
  ]);
  return {
    format: FORMAT,
    formatVersion: VERSION,
    appVersion: '1.0.0',
    createdAt: new Date().toISOString(),
    // File-system handles are device-local and cannot be restored from a portable JSON file.
    data: { challenges, entries, sessions, annotations, imports, settings: settings.filter((item) => item.key !== 'backupFolder') },
  };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function validateBackupRecords(data) {
  const uniqueIds = (store) => {
    const seen = new Set();
    for (const row of data[store]) {
      const key = store === 'settings' ? row.key : row.id;
      if (typeof key !== 'string' || !key || seen.has(key)) throw new Error(`The backup contains a missing or duplicate key in ${store}.`);
      seen.add(key);
    }
    return seen;
  };
  const challengeIds = uniqueIds('challenges');
  const entryIds = uniqueIds('entries');
  uniqueIds('sessions');
  uniqueIds('annotations');
  uniqueIds('imports');
  uniqueIds('settings');
  const entriesById = new Map(data.entries.map((entry) => [entry.id, entry]));
  for (const entry of data.entries) {
    if (!challengeIds.has(entry.challengeId)) throw new Error(`Entry “${entry.title || entry.id}” refers to a missing challenge.`);
    if (entry.parentId) {
      const parent = entriesById.get(entry.parentId);
      if (!parent || parent.challengeId !== entry.challengeId || parent.type !== 'item') throw new Error(`Entry “${entry.title || entry.id}” has an invalid parent.`);
    }
  }
  for (const entry of data.entries) {
    const visited = new Set([entry.id]);
    let parentId = entry.parentId;
    while (parentId) {
      if (visited.has(parentId)) throw new Error('The backup contains a circular Item hierarchy.');
      visited.add(parentId);
      parentId = entriesById.get(parentId)?.parentId || null;
    }
  }
  for (const session of data.sessions) {
    if (session.challengeId && !challengeIds.has(session.challengeId)) throw new Error('A training session refers to a missing challenge.');
    if (session.entryId && !entryIds.has(session.entryId)) throw new Error('A training session refers to a missing entry.');
  }
  for (const annotation of data.annotations) {
    if (!entryIds.has(annotation.entryId)) throw new Error('An analysis comment or board mark refers to a missing entry.');
  }
}

export async function downloadFullBackup() {
  const payload = await createBackupPayload();
  const name = `chess-notebook-backup-${startOfDayStamp()}.json`;
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), name);
  announce('success', 'Backup downloaded.');
  return payload;
}

export async function restoreBackupFile(file) {
  const parsed = JSON.parse(await file.text());
  if (parsed.format !== FORMAT || !parsed.data || !Array.isArray(parsed.data.challenges) || !Array.isArray(parsed.data.entries)) {
    throw new Error('This file is not a supported Chess Notebook backup.');
  }
  if (parsed.formatVersion > VERSION) throw new Error('This backup was created by a newer app version.');
  const data = { ...parsed.data };
  for (const store of ['challenges', 'entries', 'sessions', 'annotations', 'imports', 'settings']) {
    if (data[store] == null) data[store] = [];
    if (!Array.isArray(data[store]) || data[store].some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
      throw new Error(`The backup contains invalid ${store} data.`);
    }
  }
  if (data.challenges.some((item) => !item.id) || data.entries.some((item) => !item.id)) throw new Error('The backup is missing required record IDs.');
  data.entries = data.entries.map((entry) => entry.type === 'note' ? { ...entry, content: sanitizeRichText(entry.content || '') } : entry);
  data.settings = data.settings.filter((item) => item.key !== 'backupFolder');
  validateBackupRecords(data);
  const settings = await getAll('settings');
  const preservedSettings = settings.filter((item) => item.key === 'backupFolder');
  await downloadFullBackup();
  await replaceAllData(data, preservedSettings);
  announce('success', 'Backup restored. Reload the app to see restored data.');
}

export async function connectBackupFolder() {
  if (!('showDirectoryPicker' in window)) throw new Error('Automatic folder backups are not supported in this browser. Use Download backup instead.');
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  const permission = await handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') throw new Error('Folder access was not granted.');
  await setSetting('backupFolder', handle);
  announce('success', 'Backup folder connected.');
  await writeAutomaticBackup();
  return handle.name;
}

export async function getBackupFolderStatus() {
  const handle = await getSetting('backupFolder');
  if (!handle) return { connected: false, name: '' };
  try {
    const permission = await handle.queryPermission({ mode: 'readwrite' });
    return { connected: permission === 'granted', name: handle.name, needsPermission: permission !== 'granted' };
  } catch {
    return { connected: false, name: handle.name, needsPermission: true };
  }
}

export function scheduleAutomaticBackup() {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(() => { writeAutomaticBackup().catch((error) => announce('error', error.message)); }, 900);
}

export async function writeAutomaticBackup() {
  const handle = await getSetting('backupFolder');
  if (!handle) return;
  const permission = await handle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') {
    announce('warning', 'Automatic backup needs folder permission. Download a backup or reconnect the folder.');
    return;
  }
  announce('pending', 'Saving automatic backup…');
  const payload = await createBackupPayload();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `chess-notebook-auto-${stamp}.json`;
  const fileHandle = await handle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(payload));
  await writable.close();
  const verify = await fileHandle.getFile();
  const text = await verify.text();
  const parsed = JSON.parse(text);
  if (parsed.format !== FORMAT || parsed.data.entries.length !== payload.data.entries.length || parsed.data.sessions.length !== payload.data.sessions.length || parsed.data.annotations.length !== payload.data.annotations.length) throw new Error('Automatic backup verification failed.');
  const versions = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind === 'file' && name.startsWith('chess-notebook-auto-') && name.endsWith('.json')) versions.push(name);
  }
  versions.sort();
  while (versions.length > 5) {
    const oldest = versions.shift();
    await handle.removeEntry(oldest);
  }
  await setSetting('lastAutomaticBackupAt', payload.createdAt);
  announce('success', 'Automatic backup saved.');
}

export async function getBackupSummary() {
  const [folder, last] = await Promise.all([getBackupFolderStatus(), getSetting('lastAutomaticBackupAt')]);
  return { ...folder, lastAutomaticBackupAt: last || '' };
}

export function backupFilename(label = '') {
  return `chess-notebook-${safeFilename(label || 'backup')}-${startOfDayStamp()}.json`;
}
