import { deleteRecord, getAll, getSetting, put, putMany } from '../core/db.js';
import { scheduleAutomaticBackup, setBackupStatusListener, connectBackupFolder, getBackupSummary, downloadFullBackup, restoreBackupFile } from '../core/backup.js';
import { countDirect, escapeHtml, formatDate, formatDuration, naturalCompare, sortEntries, typeMeta, TYPES, uid } from '../core/utils.js';
import { openActivity } from './trainer.js';
import { appRoot, closeDialog, confirmAction, openDialog, setAppContent, showToast } from './dom.js';
import { openEntryForm, showCreateChallengeForm, showImportDialog } from './forms.js';

const state = {
  view: 'home',
  challengeId: null,
  parentId: null,
  entryId: null,
  challengeSort: 'manual',
  challengeTab: 'active',
  listSort: 'manual',
  expandedItems: new Set(),
  nestedListSorts: {},
  appData: { challenges: [], entries: [], sessions: [], annotations: [] },
};

function active(items) { return items.filter((item) => !item.deletedAt); }
function dateNow() { return new Date().toISOString(); }
function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function compareCompletionDate(a, b, newestFirst = true) {
  const aTime = Date.parse(a.completedAt || '') || 0;
  const bTime = Date.parse(b.completedAt || '') || 0;
  if (!aTime && bTime) return 1;
  if (aTime && !bTime) return -1;
  if (aTime !== bTime) return newestFirst ? bTime - aTime : aTime - bTime;
  return naturalCompare(a.title, b.title);
}
function sortSettingKey(challengeId, parentId) { return `sort:${challengeId}:${parentId || 'root'}`; }

function getChallenge() { return state.appData.challenges.find((item) => item.id === state.challengeId && !item.deletedAt); }
function getEntry(id) { return state.appData.entries.find((item) => item.id === id && !item.deletedAt); }

function directChildren(challengeId, parentId) {
  return state.appData.entries.filter((entry) => entry.challengeId === challengeId && (entry.parentId || null) === (parentId || null) && !entry.deletedAt);
}

function nextOrder(items, field) {
  return items.reduce((max, item, index) => Math.max(max, Number.isFinite(item[field]) ? item[field] : index), -1) + 1;
}

function getDescendants(parentEntryId) {
  const descendants = [];
  const queue = [parentEntryId];
  while (queue.length) {
    const current = queue.shift();
    const children = state.appData.entries.filter((entry) => entry.parentId === current && !entry.deletedAt);
    for (const child of children) {
      descendants.push(child);
      if (child.type === 'item') queue.push(child.id);
    }
  }
  return descendants;
}

function findPath(parentId) {
  if (!parentId) return [];
  const path = [];
  let current = getEntry(parentId);
  while (current) {
    path.unshift(current);
    current = current.parentId ? getEntry(current.parentId) : null;
  }
  return path;
}

function childCountLabel(children) {
  const count = countDirect(children);
  return count.total ? `${count.complete}/${count.total} complete` : 'No child entries';
}

function dashboardPanel(entries, title, sessions = []) {
  const total = entries.length;
  const complete = entries.filter((entry) => entry.completed).length;
  const percent = total ? Math.round((complete / total) * 100) : 0;
  const typeStats = TYPES.map((type) => {
    const typed = entries.filter((entry) => entry.type === type.id);
    const typedComplete = typed.filter((entry) => entry.completed).length;
    const typedPercent = typed.length ? Math.round((typedComplete / typed.length) * 100) : 0;
    return `<div class="type-stat type-stat-${type.id}"><div class="type-stat-heading"><span><i>${type.icon}</i>${escapeHtml(type.label)}s</span><b>${typedComplete}/${typed.length}</b></div><div class="type-stat-track"><span style="width:${typedPercent}%"></span></div></div>`;
  }).join('');
  const practiceTime = sessions.reduce((sum, session) => sum + (session.durationSeconds || 0), 0);
  const practiceSummary = sessions.length ? `<div class="dashboard-practice-summary"><span><b>${sessions.length}</b> practice session${sessions.length === 1 ? '' : 's'}</span><span><b>${formatDuration(practiceTime)}</b> spent practising</span></div>` : '<div class="dashboard-practice-summary"><span>No practice sessions yet</span><span>0s spent practising</span></div>';
  return `<section class="dashboard-panel" aria-label="${escapeHtml(title)}">
    <div class="dashboard-progress-summary"><strong>${escapeHtml(title)}</strong><div class="dashboard-progress-row"><div class="dashboard-ring" style="--progress:${percent}%"><span>${percent}%</span></div><div><b>${total ? `${complete} of ${total} entries complete` : 'No entries yet'}</b><small>${total ? `${total - complete} remaining` : 'Add lessons to track progress'}</small></div></div>${sessions.length || title.includes('challenge') ? practiceSummary : ''}</div>
    <div class="dashboard-type-stats">${typeStats}</div>
  </section>`;
}

function entryPreview(entry) {
  if (entry.type === 'note') {
    const temp = document.createElement('div');
    temp.innerHTML = entry.content || '';
    return (temp.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  }
  if (entry.type === 'puzzle') return entry.theme || 'Interactive position';
  if (entry.type === 'line') return `${entry.moveCount || 0} half-moves · Train or analyse`;
  if (entry.type === 'game') return `${entry.whiteName || 'White'} vs ${entry.blackName || 'Black'}`;
  if (entry.type === 'diagram') return entry.caption || 'Static FEN position';
  return '';
}

function challengeCard(challenge) {
  const children = directChildren(challenge.id, null);
  const count = countDirect(children);
  const sessions = state.appData.sessions.filter((session) => session.challengeId === challenge.id && session.status === 'completed');
  const latest = sessions.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))[0];
  const range = [challenge.startDate ? `Starts ${formatDate(challenge.startDate)}` : '', challenge.targetDate ? `Target ${formatDate(challenge.targetDate)}` : ''].filter(Boolean).join(' · ');
  const completionLabel = challenge.completed ? `<span class="challenge-completed-badge">✓ Completed</span>` : '';
  const completionDate = challenge.completed ? `<span class="challenge-completed-date">${challenge.completedAt ? `Completed ${escapeHtml(formatDateTime(challenge.completedAt))}` : 'Completion date not recorded'}</span>` : '';
  return `<article class="challenge-card ${challenge.completed ? 'is-completed' : ''}" data-challenge="${challenge.id}">
    <div class="challenge-card-top"><span class="eyebrow">Chess challenge</span><div class="card-top-actions">${completionLabel}${state.challengeSort === 'manual' ? `<button type="button" class="drag-handle" draggable="true" data-challenge-drag="${challenge.id}" title="Drag to reorder" aria-label="Drag to reorder">⠿</button>` : ''}<button type="button" class="icon-button" data-challenge-menu="${challenge.id}" aria-label="Challenge actions">•••</button></div></div>
    <button type="button" class="challenge-card-open" data-open-challenge="${challenge.id}"><h2>${escapeHtml(challenge.title)}</h2><p>${escapeHtml(challenge.description || challenge.objective || 'A personal chess learning programme.')}</p></button>
    <div class="challenge-card-meta"><span class="progress-pill">${count.total ? `${count.complete}/${count.total} child entries complete` : 'No child entries yet'}</span>${completionDate}${range ? `<span>${escapeHtml(range)}</span>` : ''}</div>
    <div class="challenge-card-footer"><span>${sessions.length} training session${sessions.length === 1 ? '' : 's'}${latest ? ` · ${formatDate(latest.completedAt?.slice(0, 10))}` : ''}</span><button type="button" class="text-button" data-open-challenge="${challenge.id}">Open challenge →</button></div>
  </article>`;
}

function renderHome() {
  const challenges = active(state.appData.challenges);
  const challengeSort = state.challengeSort;
  const visibleChallenges = challenges.filter((challenge) => state.challengeTab === 'completed' ? challenge.completed : !challenge.completed);
  let ordered = [...visibleChallenges];
  if (challengeSort === 'title-asc') ordered.sort((a, b) => naturalCompare(a.title, b.title));
  else if (challengeSort === 'title-desc') ordered.sort((a, b) => naturalCompare(b.title, a.title));
  else if (challengeSort === 'modified-newest') ordered.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  else if (challengeSort === 'modified-oldest') ordered.sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || ''));
  else if (challengeSort === 'completed-newest') ordered.sort((a, b) => compareCompletionDate(a, b, true));
  else if (challengeSort === 'completed-oldest') ordered.sort((a, b) => compareCompletionDate(a, b, false));
  else if (challengeSort === 'original') ordered.sort((a, b) => {
    const createdDiff = (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0);
    return createdDiff || (a.originalOrder ?? a.sortOrder ?? 0) - (b.originalOrder ?? b.sortOrder ?? 0) || naturalCompare(a.title, b.title);
  });
  else ordered.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const totalSessions = state.appData.sessions.filter((session) => session.status === 'completed').length;
  const totalTime = state.appData.sessions.filter((session) => session.status === 'completed').reduce((sum, session) => sum + (session.durationSeconds || 0), 0);
  const allEntries = state.appData.entries.filter((entry) => !entry.deletedAt);
  const completedEntries = allEntries.filter((entry) => entry.completed).length;
  const completedChallenges = challenges.filter((item) => item.completed).length;
  setAppContent(`<section class="home-page">
    <div class="page-heading-row"><div><div class="eyebrow">Your chess learning workspace</div><h1>Challenges</h1><p class="page-lede">Organize your study material, practise it, and keep track of what you’ve completed.</p></div><button type="button" class="button button-primary button-large" id="new-challenge">＋ New Challenge</button></div>
    <div class="overview-strip"><div><span class="overview-number">${challenges.length}</span><span>Challenges</span></div><div><span class="overview-number">${completedChallenges}/${challenges.length - completedChallenges}</span><span>Done / active</span></div><div><span class="overview-number">${completedEntries}/${allEntries.length}</span><span>Entries complete / total</span></div><div><span class="overview-number">${totalSessions}</span><span>Training sessions</span></div><div><span class="overview-number">${formatDuration(totalTime)}</span><span>Practice time</span></div></div>
    ${dashboardPanel(allEntries, 'Overall learning progress')}
    <div class="challenge-tabs" role="tablist" aria-label="Challenge status"><button type="button" class="challenge-tab ${state.challengeTab === 'active' ? 'is-active' : ''}" data-challenge-tab="active" role="tab" aria-selected="${state.challengeTab === 'active'}">Active <span>${challenges.length - completedChallenges}</span></button><button type="button" class="challenge-tab ${state.challengeTab === 'completed' ? 'is-active' : ''}" data-challenge-tab="completed" role="tab" aria-selected="${state.challengeTab === 'completed'}">Completed <span>${completedChallenges}</span></button></div>
    <div class="list-toolbar"><div class="section-title"><h2>${state.challengeTab === 'completed' ? 'Completed challenges' : 'Active challenges'}</h2><span>${visibleChallenges.length}</span></div><label class="sort-control"><span>Sort</span><select id="challenge-sort"><option value="manual">Manual order</option><option value="original">Original order</option><option value="title-asc">Title A–Z</option><option value="title-desc">Title Z–A</option><option value="modified-newest">Recently modified</option><option value="modified-oldest">Oldest modified</option><option value="completed-newest">Completion date: newest</option><option value="completed-oldest">Completion date: oldest</option></select></label></div>
    ${ordered.length ? `<div class="challenge-grid">${ordered.map(challengeCard).join('')}</div>` : state.challengeTab === 'completed' ? `<div class="empty-state compact-empty"><div class="empty-icon">✓</div><h2>No completed challenges yet</h2><p>When you mark a challenge complete, it will be kept here with its completion date.</p></div>` : challenges.length ? `<div class="empty-state compact-empty"><div class="empty-icon">✓</div><h2>All challenges are completed</h2><p>Your completed challenges are in the Completed tab.</p><button type="button" class="button button-secondary" data-challenge-tab="completed">View completed challenges</button></div>` : `<div class="empty-state"><div class="empty-icon">♞</div><h2>Start with a challenge</h2><p>Create a chess learning challenge, then fill it with Items, Puzzles, Lines, Diagrams, Games, and Notes.</p><button type="button" class="button button-primary" id="empty-new-challenge">Create your first challenge</button></div>`}
  </section>`);
  const sort = appRoot.querySelector('#challenge-sort');
  sort.value = challengeSort;
  sort.addEventListener('change', async () => { state.challengeSort = sort.value; await put('settings', { key: 'challenge-sort', value: state.challengeSort }); scheduleAutomaticBackup(); renderHome(); });
  appRoot.querySelectorAll('[data-challenge-tab]').forEach((button) => button.addEventListener('click', () => { state.challengeTab = button.dataset.challengeTab; renderHome(); }));
  appRoot.querySelector('#new-challenge')?.addEventListener('click', createChallenge);
  appRoot.querySelector('#empty-new-challenge')?.addEventListener('click', createChallenge);
  appRoot.querySelectorAll('[data-open-challenge]').forEach((button) => button.addEventListener('click', () => openChallenge(button.dataset.openChallenge)));
  appRoot.querySelectorAll('[data-challenge-menu]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); showChallengeMenu(button.dataset.challengeMenu, button); }));
  if (challengeSort === 'manual') bindChallengeOrdering(ordered);
  if (!challenges.length) appRoot.querySelector('.overview-strip').classList.add('is-empty-overview');
}

function bindChallengeOrdering(challenges) {
  let draggedId = null;
  const onDragOver = (event) => { if (draggedId) autoScrollDuringDrag(event); };
  const stopAutoScroll = () => window.removeEventListener('dragover', onDragOver);
  appRoot.querySelectorAll('[data-challenge-drag]').forEach((handle) => {
    handle.addEventListener('dragstart', (event) => { draggedId = handle.dataset.challengeDrag; event.dataTransfer.effectAllowed = 'move'; window.addEventListener('dragover', onDragOver); });
    handle.addEventListener('dragend', stopAutoScroll);
  });
  appRoot.querySelectorAll('[data-challenge]').forEach((card) => {
    card.addEventListener('dragover', (event) => { if (draggedId) { event.preventDefault(); card.classList.add('drop-target'); } });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', async (event) => {
      event.preventDefault();
      card.classList.remove('drop-target');
      if (!draggedId || draggedId === card.dataset.challenge) return;
      const ordered = [...challenges];
      const from = ordered.findIndex((item) => item.id === draggedId);
      const to = ordered.findIndex((item) => item.id === card.dataset.challenge);
      if (from < 0 || to < 0) return;
      const [moving] = ordered.splice(from, 1);
      ordered.splice(to, 0, moving);
      const now = dateNow();
      const sortSlots = ordered.map((item, index) => item.sortOrder ?? index).sort((a, b) => a - b);
      const updated = ordered.map((item, index) => ({ ...item, sortOrder: sortSlots[index], updatedAt: now }));
      await putMany({ challenges: updated });
      stopAutoScroll();
      state.appData.challenges = state.appData.challenges.map((item) => updated.find((row) => row.id === item.id) || item);
      scheduleAutomaticBackup();
      renderHome();
    });
  });
}

async function createChallenge() {
  showCreateChallengeForm(async (fields) => {
    const now = dateNow();
    const siblings = active(state.appData.challenges);
    const challenge = { id: uid(), title: fields.title, description: String(fields.description || '').trim(), objective: String(fields.objective || '').trim(), startDate: fields.startDate || '', targetDate: fields.targetDate || '', completed: false, completedAt: null, sortOrder: nextOrder(siblings, 'sortOrder'), originalOrder: nextOrder(siblings, 'originalOrder'), createdAt: now, updatedAt: now, version: 1 };
    await put('challenges', challenge);
    state.appData.challenges.push(challenge);
    scheduleAutomaticBackup();
    showToast('Challenge created.');
    openChallenge(challenge.id);
  });
}

function showChallengeMenu(id, anchor) {
  document.querySelectorAll('.floating-menu').forEach((node) => node.remove());
  const menu = document.createElement('div');
  menu.className = 'floating-menu';
  menu.innerHTML = `<button type="button" data-edit>✎ Edit challenge</button><button type="button" data-settings>⚙ Challenge settings</button><button type="button" data-complete>${getChallengeFrom(id)?.completed ? '↻ Reopen challenge' : '✓ Mark complete'}</button><button type="button" class="menu-danger" data-delete>⌫ Delete challenge</button>`;
  anchor.parentElement.append(menu);
  menu.querySelector('[data-edit]').addEventListener('click', () => { menu.remove(); editChallenge(id); });
  menu.querySelector('[data-settings]').addEventListener('click', () => { menu.remove(); showChallengeSettings(id); });
  menu.querySelector('[data-complete]').addEventListener('click', () => { menu.remove(); toggleChallengeComplete(id); });
  menu.querySelector('[data-delete]').addEventListener('click', () => { menu.remove(); deleteChallenge(id); });
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 0);
}

function getChallengeFrom(id) { return state.appData.challenges.find((item) => item.id === id); }

function editChallenge(id) {
  const challenge = getChallengeFrom(id);
  if (!challenge) return;
  const body = openDialog({ title: 'Edit challenge', body: `<form class="challenge-form"><div class="form-grid">
    <label class="field"><span>Challenge name *</span><input name="title" required value="${escapeHtml(challenge.title)}"></label>
    <label class="field"><span>Main objective</span><input name="objective" value="${escapeHtml(challenge.objective || '')}"></label>
    <label class="field"><span>Start date</span><input type="date" name="startDate" value="${escapeHtml(challenge.startDate || '')}"></label>
    <label class="field"><span>Target date</span><input type="date" name="targetDate" value="${escapeHtml(challenge.targetDate || '')}"></label>
    <div class="full-width"><label class="field"><span>Description</span><textarea name="description" rows="3">${escapeHtml(challenge.description || '')}</textarea></label></div>
    </div><div class="form-error" data-error></div><div class="dialog-actions"><button class="button button-quiet" type="button" data-cancel>Cancel</button><button class="button button-primary">Save changes</button></div></form>` });
  const form = body.querySelector('form');
  body.querySelector('[data-cancel]').addEventListener('click', closeDialog);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    challenge.title = String(data.get('title') || '').trim();
    challenge.objective = String(data.get('objective') || '').trim();
    challenge.startDate = String(data.get('startDate') || '');
    challenge.targetDate = String(data.get('targetDate') || '');
    challenge.description = String(data.get('description') || '').trim();
    challenge.updatedAt = dateNow();
    challenge.version = (challenge.version || 1) + 1;
    await put('challenges', challenge);
    scheduleAutomaticBackup();
    closeDialog();
    showToast('Challenge saved.');
    render();
  });
}

async function toggleChallengeComplete(id) {
  const challenge = getChallengeFrom(id);
  if (!challenge) return;
  const now = dateNow();
  challenge.completed = !challenge.completed;
  if (challenge.completed) challenge.completedAt = now;
  challenge.updatedAt = now;
  await put('challenges', challenge);
  scheduleAutomaticBackup();
  state.challengeTab = challenge.completed ? 'completed' : 'active';
  showToast(challenge.completed ? 'Challenge marked complete.' : 'Challenge reopened.');
  render();
}

async function deleteChallenge(id) {
  const challenge = getChallengeFrom(id);
  if (!challenge) return;
  const children = state.appData.entries.filter((item) => item.challengeId === id && !item.deletedAt);
  const ok = await confirmAction({ title: 'Delete challenge and its contents?', message: `This will remove “${challenge.title}” and all ${children.length} content entries from your active lists. Past training history will be retained.` });
  if (!ok) return;
  const now = dateNow();
  challenge.deletedAt = now;
  challenge.updatedAt = now;
  const entries = children.map((item) => ({ ...item, deletedAt: now, updatedAt: now }));
  await putMany({ challenges: [challenge], entries });
  state.appData.entries = state.appData.entries.map((item) => item.challengeId === id ? { ...item, deletedAt: now, updatedAt: now } : item);
  scheduleAutomaticBackup();
  showToast('Challenge and its contents deleted. Training history was retained.');
  state.view = 'home';
  state.challengeId = null;
  render();
}

async function openChallenge(id) {
  state.challengeId = id;
  state.parentId = null;
  state.expandedItems.clear();
  state.nestedListSorts = {};
  state.view = 'list';
  state.listSort = await getSetting(sortSettingKey(id, null)) || 'manual';
  render();
}

async function renderList() {
  const challenge = getChallenge();
  if (!challenge) { state.view = 'home'; return renderHome(); }
  await Promise.all([...state.expandedItems].map(async (id) => {
    if (state.nestedListSorts[id] === undefined) state.nestedListSorts[id] = await getSetting(sortSettingKey(challenge.id, id)) || 'manual';
  }));
  const parent = state.parentId ? getEntry(state.parentId) : null;
  const path = findPath(state.parentId);
  const entries = sortEntries(directChildren(challenge.id, state.parentId), state.listSort);
  const title = parent?.title || challenge.title;
  const directCount = countDirect(entries);
  const itemIsComplete = parent?.completed ?? challenge.completed;
  const breadcrumb = `<button type="button" class="crumb" data-home>Challenges</button><span>›</span><button type="button" class="crumb" data-challenge-root>${escapeHtml(challenge.title)}</button>${path.map((entry) => `<span>›</span><button type="button" class="crumb" data-crumb="${entry.id}">${escapeHtml(entry.title)}</button>`).join('')}`;
  setAppContent(`<section class="contents-page">
    <div class="contents-navigation"><button type="button" class="back-link back-link-strong" data-back-level>${parent ? `← Back to ${escapeHtml(getEntry(parent.parentId)?.title || challenge.title)}` : '← All challenges'}</button><div class="breadcrumbs">${breadcrumb}</div></div>
    <div class="page-heading-row challenge-heading"><div><div class="eyebrow">${parent ? 'Syllabus Item' : 'Challenge'}</div><h1>${escapeHtml(title)}</h1><p class="page-lede">${escapeHtml(parent?.description || challenge.description || challenge.objective || '')}</p></div>
      <div class="heading-actions">${parent ? '' : '<button class="button button-secondary" type="button" data-challenge-settings>⚙ Challenge settings</button>'}<button class="button ${itemIsComplete ? 'button-complete' : 'button-quiet'}" type="button" data-toggle-current-complete>${itemIsComplete ? '✓ Completed' : 'Mark complete'}</button><div class="action-group"><button class="button button-primary" type="button" data-open-add>＋ Add</button><button class="button button-secondary" type="button" data-open-import>⇧ Import</button></div></div>
    </div>
    ${parent ? '' : dashboardPanel(state.appData.entries.filter((entry) => entry.challengeId === challenge.id && !entry.deletedAt), 'This challenge at a glance', state.appData.sessions.filter((session) => session.challengeId === challenge.id))}
    <div class="contents-toolbar"><div><strong>${directCount.total ? `${directCount.total} entries` : 'Empty container'}</strong><span class="small-muted">${parent ? ' · ' + childCountLabel(entries) : ` · ${childCountLabel(entries)} in this challenge`}</span></div><label class="sort-control"><span>Sort</span><select id="entry-sort"><option value="manual">Manual order</option><option value="original">Original order</option><option value="title-asc">Title A–Z</option><option value="title-desc">Title Z–A</option><option value="modified-newest">Recently modified</option><option value="modified-oldest">Oldest modified</option></select></label></div>
    ${entries.length ? renderEntryLevel(challenge.id, state.parentId, state.listSort) : `<div class="empty-state compact-empty"><div class="empty-icon">＋</div><h2>Add the first entry</h2><p>This container can hold Items, Puzzles, Lines, Diagrams, Games, and Notes.</p><div class="empty-add-anchor"><button class="button button-primary" type="button" data-empty-add>Choose what to add</button></div></div>`}
  </section>`);
  const sort = appRoot.querySelector('#entry-sort');
  sort.value = state.listSort;
  sort.addEventListener('change', async () => { state.listSort = sort.value; await put('settings', { key: sortSettingKey(challenge.id, state.parentId), value: state.listSort }); scheduleAutomaticBackup(); renderList(); });
  appRoot.querySelector('[data-home]').addEventListener('click', goHome);
  appRoot.querySelector('[data-challenge-root]').addEventListener('click', async () => { state.parentId = null; state.listSort = await getSetting(sortSettingKey(challenge.id, null)) || 'manual'; renderList(); });
  appRoot.querySelectorAll('[data-crumb]').forEach((button) => button.addEventListener('click', async () => { state.parentId = button.dataset.crumb; state.listSort = await getSetting(sortSettingKey(challenge.id, state.parentId)) || 'manual'; renderList(); }));
  appRoot.querySelector('[data-back-level]').addEventListener('click', async () => {
    if (!parent) { goHome(); return; }
    state.parentId = parent.parentId || null;
    state.listSort = await getSetting(sortSettingKey(challenge.id, state.parentId)) || 'manual';
    renderList();
  });
  appRoot.querySelector('[data-toggle-current-complete]').addEventListener('click', () => toggleCurrentComplete(parent, challenge));
  appRoot.querySelector('[data-challenge-settings]')?.addEventListener('click', () => showChallengeSettings(challenge.id));
  appRoot.querySelectorAll('[data-open-add]').forEach((button) => button.addEventListener('click', () => showTypeMenu('add', button, button.dataset.parentId || state.parentId)));
  appRoot.querySelector('[data-empty-add]')?.addEventListener('click', (event) => showTypeMenu('add', event.currentTarget, state.parentId));
  appRoot.querySelectorAll('[data-open-import]').forEach((button) => button.addEventListener('click', () => showTypeMenu('import', button, button.dataset.parentId || state.parentId)));
  appRoot.querySelectorAll('[data-expand-item]').forEach((button) => button.addEventListener('click', async (event) => {
    event.stopPropagation();
    const id = button.dataset.expandItem;
    if (state.expandedItems.has(id)) state.expandedItems.delete(id);
    else {
      state.expandedItems.add(id);
      state.nestedListSorts[id] = state.nestedListSorts[id] || await getSetting(sortSettingKey(challenge.id, id)) || 'manual';
    }
    renderList();
  }));
  appRoot.querySelectorAll('[data-nested-sort]').forEach((select) => select.addEventListener('change', async () => {
    const parentId = select.dataset.nestedSort;
    state.nestedListSorts[parentId] = select.value;
    await put('settings', { key: sortSettingKey(challenge.id, parentId), value: select.value });
    scheduleAutomaticBackup();
    renderList();
  }));
  bindEntryTileActions(challenge);
}

function renderEntryLevel(challengeId, parentId, sortMode, depth = 0) {
  const entries = sortEntries(directChildren(challengeId, parentId), sortMode);
  return `<div class="entry-list" data-entry-level data-parent-id="${escapeHtml(parentId || '')}" data-sort-mode="${escapeHtml(sortMode)}">${entries.map((entry, index) => entryTile(entry, challengeId, index, depth)).join('')}</div>`;
}

function entryTile(entry, challengeId, index, depth = 0) {
  const meta = typeMeta(entry.type);
  const children = entry.type === 'item' ? directChildren(challengeId, entry.id) : [];
  const status = entry.type === 'item' ? `${entry.completed ? '✓ Item complete · ' : ''}${childCountLabel(children)}` : (entry.completed ? 'Complete' : 'Incomplete');
  const preview = entryPreview(entry);
  const icon = `<span class="type-icon type-${entry.type}">${meta.icon}</span>`;
  const expanded = entry.type === 'item' && state.expandedItems.has(entry.id);
  const childSort = state.nestedListSorts[entry.id] || 'manual';
  const branch = expanded ? `<div class="entry-children"><div class="entry-level-toolbar"><span><strong>${escapeHtml(entry.title)}</strong><small>${children.length} child ${children.length === 1 ? 'entry' : 'entries'}</small></span><div class="entry-level-actions action-group"><button class="button button-primary" type="button" data-open-add data-parent-id="${escapeHtml(entry.id)}">＋ Add</button><button class="button button-secondary" type="button" data-open-import data-parent-id="${escapeHtml(entry.id)}">⇧ Import</button></div><label class="sort-control"><span>Sort</span><select data-nested-sort="${escapeHtml(entry.id)}"><option value="manual" ${childSort === 'manual' ? 'selected' : ''}>Manual order</option><option value="original" ${childSort === 'original' ? 'selected' : ''}>Original order</option><option value="title-asc" ${childSort === 'title-asc' ? 'selected' : ''}>Title A–Z</option><option value="title-desc" ${childSort === 'title-desc' ? 'selected' : ''}>Title Z–A</option><option value="modified-newest" ${childSort === 'modified-newest' ? 'selected' : ''}>Recently modified</option><option value="modified-oldest" ${childSort === 'modified-oldest' ? 'selected' : ''}>Oldest modified</option></select></label></div>${children.length ? renderEntryLevel(challengeId, entry.id, childSort, depth + 1) : '<div class="entry-level-empty">No entries yet. Use Add or Import to fill this Item.</div>'}</div>` : '';
  return `<div class="entry-tree-node" style="--tree-depth:${depth}"><article class="entry-tile" draggable="${(depth === 0 ? state.listSort : state.nestedListSorts[entry.parentId] || 'manual') === 'manual'}" data-entry-tile="${escapeHtml(entry.id)}" data-index="${index}">
    <div class="entry-main">${entry.type === 'item' ? `<button class="item-expand-button ${expanded ? 'is-expanded' : ''}" type="button" data-expand-item="${escapeHtml(entry.id)}" aria-expanded="${expanded}" aria-label="${expanded ? 'Collapse' : 'Expand'} ${escapeHtml(entry.title)}" title="${expanded ? 'Collapse Item' : 'Expand Item'}"><span>›</span></button>` : '<span class="entry-tree-spacer"></span>'}${icon}<button type="button" class="entry-open-button" data-open-entry="${escapeHtml(entry.id)}" aria-label="${entry.type === 'item' ? 'Open Item contents' : 'Open'} ${escapeHtml(entry.title)}"><span class="entry-copy"><span class="entry-title-row"><strong>${escapeHtml(entry.title)}</strong><span class="type-label">${escapeHtml(meta.label)}</span></span>${preview ? `<span class="entry-preview">${escapeHtml(preview)}</span>` : ''}</span><span class="entry-status ${entry.completed ? 'is-complete' : ''}">${entry.completed ? '✓ ' : ''}${escapeHtml(status)}</span></button></div>
    <div class="entry-actions"><button class="icon-button" type="button" data-entry-edit="${escapeHtml(entry.id)}" aria-label="Edit ${escapeHtml(entry.title)}">✎</button><button class="icon-button ${entry.completed ? 'is-complete' : ''}" type="button" data-entry-complete="${escapeHtml(entry.id)}" aria-label="${entry.completed ? 'Reopen' : 'Mark complete'}">✓</button><button class="icon-button danger-icon" type="button" data-entry-delete="${escapeHtml(entry.id)}" aria-label="Delete ${escapeHtml(entry.title)}">⌫</button></div>
  </article>${branch}</div>`;
}

function bindEntryTileActions(challenge) {
  appRoot.querySelectorAll('[data-open-entry]').forEach((element) => {
    element.addEventListener('click', () => void openEntry(element.dataset.openEntry));
  });
  appRoot.querySelectorAll('[data-entry-edit]').forEach((button) => button.addEventListener('click', () => editEntry(button.dataset.entryEdit)));
  appRoot.querySelectorAll('[data-entry-complete]').forEach((button) => button.addEventListener('click', () => toggleEntryComplete(button.dataset.entryComplete)));
  appRoot.querySelectorAll('[data-entry-delete]').forEach((button) => button.addEventListener('click', () => deleteEntry(button.dataset.entryDelete)));
  appRoot.querySelectorAll('[data-entry-level]').forEach((list) => {
    const parentId = list.dataset.parentId || null;
    const sortMode = list.dataset.sortMode;
    if (sortMode === 'manual') bindDragOrdering(sortEntries(directChildren(challenge.id, parentId), sortMode), list);
  });
}

function bindDragOrdering(entries, list) {
  let draggedId = null;
  const onDragOver = (event) => { if (draggedId) autoScrollDuringDrag(event); };
  const stopAutoScroll = () => window.removeEventListener('dragover', onDragOver);
  list.querySelectorAll(':scope > .entry-tree-node > [data-entry-tile]').forEach((tile) => {
    tile.addEventListener('dragstart', (event) => { draggedId = tile.dataset.entryTile; event.dataTransfer.effectAllowed = 'move'; window.addEventListener('dragover', onDragOver); });
    tile.addEventListener('dragend', stopAutoScroll);
    tile.addEventListener('dragover', (event) => { if (!draggedId) return; event.preventDefault(); tile.classList.add('drop-target'); });
    tile.addEventListener('dragleave', () => tile.classList.remove('drop-target'));
    tile.addEventListener('drop', async (event) => {
      event.preventDefault();
      tile.classList.remove('drop-target');
      if (!draggedId || draggedId === tile.dataset.entryTile) return;
      const ordered = [...entries];
      const from = ordered.findIndex((entry) => entry.id === draggedId);
      const to = ordered.findIndex((entry) => entry.id === tile.dataset.entryTile);
      if (from < 0 || to < 0) return;
      const [moving] = ordered.splice(from, 1);
      ordered.splice(to, 0, moving);
      const now = dateNow();
      const updated = ordered.map((entry, index) => ({ ...entry, sortOrder: index, updatedAt: now }));
      await putMany({ entries: updated });
      stopAutoScroll();
      state.appData.entries = state.appData.entries.map((entry) => updated.find((item) => item.id === entry.id) || entry);
      scheduleAutomaticBackup();
      renderList();
    });
  });
}

function autoScrollDuringDrag(event) {
  const edge = 72;
  const y = event.clientY;
  const height = window.innerHeight;
  if (y < edge) window.scrollBy(0, -Math.max(7, Math.ceil((edge - y) / 3)));
  else if (y > height - edge) window.scrollBy(0, Math.max(7, Math.ceil((y - (height - edge)) / 3)));
}

async function toggleCurrentComplete(parent, challenge) {
  if (parent) await toggleEntryComplete(parent.id);
  else {
    const now = dateNow();
    challenge.completed = !challenge.completed;
    if (challenge.completed) challenge.completedAt = now;
    challenge.updatedAt = now;
    await put('challenges', challenge);
    scheduleAutomaticBackup();
    state.challengeTab = challenge.completed ? 'completed' : 'active';
    renderList();
  }
}

function showTypeMenu(action, anchor, targetParentId = state.parentId) {
  document.querySelectorAll('.floating-menu').forEach((node) => node.remove());
  const menu = document.createElement('div');
  menu.className = `floating-menu type-menu type-menu-${action}`;
  const isImport = action === 'import';
  menu.innerHTML = `<div class="type-menu-heading"><strong>${isImport ? 'Import in bulk' : 'Add content'}</strong><small>${isImport ? 'Choose a sheet to import' : 'Choose an entry to create; Items can be added in batches'}</small></div>${TYPES.map((type) => `<button type="button" data-type="${type.id}"><span>${type.icon}</span>${isImport ? `${type.label}s` : type.label}</button>`).join('')}`;
  anchor.parentElement.append(menu);
  const anchorBounds = anchor.parentElement.getBoundingClientRect();
  const menuBounds = menu.getBoundingClientRect();
  const roomBelow = window.innerHeight - anchorBounds.bottom;
  const roomAbove = anchorBounds.top;
  if (menuBounds.height + 12 > roomBelow) {
    if (roomAbove > roomBelow) menu.classList.add('opens-upward');
    menu.style.maxHeight = `${Math.max(110, Math.max(roomAbove, roomBelow) - 12)}px`;
  }
  menu.querySelectorAll('[data-type]').forEach((button) => button.addEventListener('click', () => {
    const type = button.dataset.type;
    menu.remove();
    if (action === 'add' && type === 'item') createMultipleItems(targetParentId);
    else if (action === 'add') editEntry(null, type, targetParentId);
    else importEntries(type, targetParentId);
  }));
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 0);
}

async function editEntry(id, forcedType = null, targetParentId = state.parentId) {
  const existing = id ? getEntry(id) : null;
  const type = forcedType || existing?.type;
  if (!type) return;
  openEntryForm(type, existing, { challengeId: state.challengeId, parentId: targetParentId }, async (payload) => {
    const now = dateNow();
    const previous = existing;
    const entry = {
      ...(previous || {}), ...payload,
      id: previous?.id || uid(), challengeId: state.challengeId,
      parentId: previous ? previous.parentId || null : targetParentId || null,
      type, completed: previous?.completed || false,
      sortOrder: previous?.sortOrder ?? nextOrder(directChildren(state.challengeId, targetParentId), 'sortOrder'),
      originalOrder: previous?.originalOrder ?? nextOrder(directChildren(state.challengeId, targetParentId), 'originalOrder'),
      createdAt: previous?.createdAt || now, updatedAt: now,
      version: previous ? (contentChanged(previous, payload) ? (previous.version || 1) + 1 : (previous.version || 1)) : 1,
    };
    await put('entries', entry);
    const index = state.appData.entries.findIndex((item) => item.id === entry.id);
    if (index >= 0) state.appData.entries[index] = entry;
    else state.appData.entries.push(entry);
    scheduleAutomaticBackup();
    showToast(previous ? 'Changes saved.' : `${type[0].toUpperCase()}${type.slice(1)} added.`);
    render();
  });
}

function createMultipleItems(targetParentId = state.parentId) {
  const destination = getEntry(targetParentId)?.title || getChallenge()?.title || 'this challenge';
  const body = openDialog({
    title: 'Add Items',
    body: `<form class="challenge-form item-batch-form"><p class="dialog-copy">Enter one Item title per line. All Items will be added directly inside <strong>${escapeHtml(destination)}</strong>.</p><label class="field"><span>Item titles *</span><textarea data-item-titles rows="8" placeholder="Lesson 1&#10;Lesson 2&#10;Lesson 3" required></textarea></label><div class="form-error" data-item-error aria-live="polite"></div><section class="item-batch-preview" data-item-preview aria-live="polite"><p>Preview the titles before adding them.</p></section><div class="dialog-actions"><button class="button button-quiet" type="button" data-cancel>Cancel</button><button class="button button-secondary" type="button" data-preview>Preview</button><button class="button button-primary" type="button" data-create disabled>Create Items</button></div></form>`,
  });
  const form = body.querySelector('.item-batch-form');
  const titleInput = body.querySelector('[data-item-titles]');
  const preview = body.querySelector('[data-item-preview]');
  const createButton = body.querySelector('[data-create]');
  let previewTitles = [];
  body.querySelector('[data-cancel]').addEventListener('click', closeDialog);
  titleInput.addEventListener('input', () => {
    previewTitles = [];
    createButton.disabled = true;
    body.querySelector('[data-item-error]').textContent = '';
    preview.innerHTML = '<p>Changes made. Preview the titles again before adding them.</p>';
  });
  body.querySelector('[data-preview]').addEventListener('click', () => {
    previewTitles = titleInput.value.split(/\r?\n/).map((title) => title.trim()).filter(Boolean);
    if (!previewTitles.length) {
      body.querySelector('[data-item-error]').textContent = 'Enter at least one title.';
      preview.innerHTML = '<p>No Item titles to preview.</p>';
      createButton.disabled = true;
      return;
    }
    body.querySelector('[data-item-error]').textContent = '';
    preview.innerHTML = `<strong>${previewTitles.length} Item${previewTitles.length === 1 ? '' : 's'} will be created</strong><ol>${previewTitles.map((title) => `<li>${escapeHtml(title)}</li>`).join('')}</ol>`;
    createButton.disabled = false;
  });
  createButton.addEventListener('click', async () => {
    if (!previewTitles.length) return;
    const now = dateNow();
    const siblings = directChildren(state.challengeId, targetParentId);
    const baseOrder = nextOrder(siblings, 'sortOrder');
    const baseOriginalOrder = nextOrder(siblings, 'originalOrder');
    const records = previewTitles.map((title, index) => ({
      id: uid(), challengeId: state.challengeId, parentId: targetParentId || null,
      title, type: 'item', completed: false, sortOrder: baseOrder + index,
      originalOrder: baseOriginalOrder + index, createdAt: now, updatedAt: now, version: 1,
    }));
    try {
      await putMany({ entries: records });
      state.appData.entries.push(...records);
      scheduleAutomaticBackup();
      closeDialog();
      showToast(`${records.length} Item${records.length === 1 ? '' : 's'} added.`);
      render();
    } catch (error) {
      showToast(error.message || 'Items could not be saved.', 'error');
    }
  });
  form.addEventListener('submit', (event) => event.preventDefault());
}

function contentChanged(previous, next) {
  return ['fen', 'pgn', 'solutionPgn', 'content'].some((field) => next[field] && next[field] !== previous[field]);
}

async function toggleEntryComplete(id) {
  const entry = getEntry(id);
  if (!entry) return;
  entry.completed = !entry.completed;
  entry.updatedAt = dateNow();
  await put('entries', entry);
  scheduleAutomaticBackup();
  showToast(entry.completed ? 'Marked complete.' : 'Marked incomplete.');
  render();
}

async function deleteEntry(id) {
  const entry = getEntry(id);
  if (!entry) return;
  const descendants = entry.type === 'item' ? getDescendants(entry.id) : [];
  const total = 1 + descendants.length;
  const ok = await confirmAction({ title: entry.type === 'item' ? 'Delete Item and its contents?' : `Delete ${typeMeta(entry.type).label}?`, message: entry.type === 'item' ? `This removes “${entry.title}” and all ${descendants.length} child Items and content entries from the active syllabus. Past training history will be retained.` : `This removes “${entry.title}” from the active syllabus. Past training history will be retained.` });
  if (!ok) return;
  const now = dateNow();
  const removed = [entry, ...descendants].map((item) => ({ ...item, deletedAt: now, updatedAt: now }));
  await putMany({ entries: removed });
  state.appData.entries = state.appData.entries.map((item) => removed.find((record) => record.id === item.id) || item);
  scheduleAutomaticBackup();
  showToast(`${total} entr${total === 1 ? 'y' : 'ies'} deleted. Training history was retained.`);
  render();
}

async function openEntry(id) {
  const entry = getEntry(id);
  if (!entry) return;
  if (entry.type === 'item') {
    state.parentId = entry.id;
    state.view = 'list';
    state.listSort = await getSetting(sortSettingKey(state.challengeId, state.parentId)) || 'manual';
    renderList();
    return;
  }
  state.parentId = entry.parentId || null;
  state.listSort = state.nestedListSorts[state.parentId] || await getSetting(sortSettingKey(state.challengeId, state.parentId)) || 'manual';
  state.view = 'activity';
  state.entryId = entry.id;
  render();
}

function breadcrumbPath() {
  const challenge = getChallenge();
  return [challenge?.title, ...findPath(state.parentId).map((item) => item.title)].filter(Boolean).join(' › ');
}

async function importEntries(selectedType, targetParentId = state.parentId) {
  let importer;
  try {
    importer = await import('../core/importer.js');
  } catch (error) {
    showToast(`Import tools could not load: ${error.message || 'please restart the app and try again.'}`, 'error');
    return;
  }
  const { previewWorkbook, downloadImportTemplate } = importer;
  const body = showImportDialog(downloadImportTemplate, async (file, previewRoot) => {
    previewRoot.innerHTML = '<div class="loading-state">Reading workbook and validating rows…</div>';
    try {
      const result = await previewWorkbook(file, { challenge: getChallenge(), parentId: targetParentId, currentEntries: state.appData.entries, selectedType });
      const issueList = result.issues.length ? `<details class="import-issues" open><summary>${result.issues.length} warning or issue${result.issues.length === 1 ? '' : 's'}</summary><ul>${result.issues.map((issue) => `<li><b>${escapeHtml(issue.sheet)}${issue.row ? ` row ${issue.row}` : ''}:</b> ${escapeHtml(issue.message)}</li>`).join('')}</ul></details>` : '<p class="success-note">No validation issues found.</p>';
      previewRoot.innerHTML = `<div class="import-result"><div class="import-result-summary"><strong>${result.accepted.length} ${escapeHtml(selectedType)} record${result.accepted.length === 1 ? '' : 's'} ready</strong><span>${escapeHtml(file.name)}</span></div>${issueList}${result.accepted.length ? `<div class="import-preview-table"><table><thead><tr><th>Title</th><th>Type</th><th>Parent path</th></tr></thead><tbody>${result.accepted.slice(0, 14).map((entry) => `<tr><td>${escapeHtml(entry.title)}</td><td>${escapeHtml(entry.type)}</td><td>${escapeHtml(entry.parentId ? findPath(entry.parentId).map((x) => x.title).join(' › ') : getChallenge()?.title)}</td></tr>`).join('')}</tbody></table>${result.accepted.length > 14 ? `<small>Showing first 14 of ${result.accepted.length} records.</small>` : ''}</div><button class="button button-primary" type="button" data-commit-import>Import ${result.accepted.length} records</button>` : '<p class="error-note">No valid records are ready to import.</p>'}</div>`;
      previewRoot.querySelector('[data-commit-import]')?.addEventListener('click', async () => {
        const now = dateNow();
        const nextOrderByParent = new Map();
        const nextOriginalOrderByParent = new Map();
        const records = result.accepted.map((entry) => {
          const parentId = entry.parentId || null;
          const siblings = directChildren(state.challengeId, parentId);
          const order = nextOrderByParent.has(parentId) ? nextOrderByParent.get(parentId) : nextOrder(siblings, 'sortOrder');
          const originalOrder = nextOriginalOrderByParent.has(parentId) ? nextOriginalOrderByParent.get(parentId) : nextOrder(siblings, 'originalOrder');
          nextOrderByParent.set(parentId, order + 1);
          nextOriginalOrderByParent.set(parentId, originalOrder + 1);
          return { ...entry, sortOrder: order, originalOrder: entry.originalOrder ?? originalOrder, createdAt: entry.createdAt || now, updatedAt: now };
        });
        try {
          await putMany({ entries: records, imports: [{ id: uid(), challengeId: state.challengeId, fileName: file.name, type: selectedType, importedCount: records.length, issueCount: result.issues.length, createdAt: now }] });
          state.appData.entries.push(...records);
          scheduleAutomaticBackup();
          closeDialog();
          showToast(`${records.length} records imported.`);
          renderList();
        } catch (error) { showToast(error.message || 'Import could not be saved.', 'error'); }
      });
    } catch (error) {
      previewRoot.innerHTML = `<p class="error-note">${escapeHtml(error.message || 'The workbook could not be read.')}</p>`;
    }
  });
  body.querySelector('.dialog-copy').insertAdjacentHTML('afterend', `<p class="selected-import-type">Importing: <strong>${escapeHtml(typeMeta(selectedType).label)}</strong>. Only that sheet will be processed.</p>`);
}

async function renderActivity() {
  const entry = getEntry(state.entryId);
  if (!entry) { state.view = 'list'; return renderList(); }
  const challenge = getChallenge();
  const activitySiblings = challenge ? sortEntries(directChildren(challenge.id, state.parentId).filter((item) => item.type !== 'item'), state.listSort) : [];
  const siblingIndex = activitySiblings.findIndex((item) => item.id === entry.id);
  await openActivity(entry, {
    breadcrumb: breadcrumbPath(),
    previousSibling: siblingIndex > 0 ? activitySiblings[siblingIndex - 1] : null,
    nextSibling: siblingIndex >= 0 && siblingIndex < activitySiblings.length - 1 ? activitySiblings[siblingIndex + 1] : null,
    siblingPosition: siblingIndex + 1,
    siblingCount: activitySiblings.length,
    onBack: () => { state.view = 'list'; render(); },
    onNavigate: (sibling) => { state.entryId = sibling.id; render(); },
    onEdit: (item) => editEntry(item.id),
    onDelete: (item) => deleteEntry(item.id),
    onToggleCompleted: async (value) => {
      const current = getEntry(entry.id);
      if (!current) return;
      current.completed = value;
      current.updatedAt = dateNow();
      await put('entries', current);
      scheduleAutomaticBackup();
      state.appData.entries = state.appData.entries.map((item) => item.id === current.id ? current : item);
      showToast(value ? 'Marked complete.' : 'Marked incomplete.');
    },
    onSessionSaved: async () => { state.appData.sessions = await getAll('sessions'); },
  });
}

let systemThemeQuery;
function applyTheme(theme) {
  if (systemThemeQuery) systemThemeQuery.removeEventListener?.('change', systemThemeQuery.listener);
  const selected = ['light', 'dark', 'system'].includes(theme) ? theme : 'light';
  const update = () => { document.documentElement.dataset.theme = selected === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : selected === 'dark' ? 'dark' : 'light'; };
  update();
  if (selected === 'system') {
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    systemThemeQuery.listener = update;
    systemThemeQuery.addEventListener?.('change', update);
  }
}

async function showSettingsDialog() {
  const theme = await getSetting('appearance-theme') || 'light';
  const body = openDialog({ title: 'Settings', body: `<section class="settings-section"><div><h3>Appearance</h3><p>Choose how Chess Notebook looks on this device.</p></div><label class="field"><span>Theme</span><select data-theme><option value="light">Light</option><option value="dark">Dark</option><option value="system">Use device setting</option></select></label></section>
    <section class="settings-section"><div><h3>Backup & data</h3><p>Download, restore, or connect an automatic backup folder.</p></div><button type="button" class="button button-secondary" data-backup-settings>Open Backup & data</button></section>
    <section class="settings-section settings-section-danger"><div><h3>Progress records</h3><p>These actions preserve your challenges and study content.</p></div><div class="settings-actions"><button type="button" class="button button-secondary" data-reset-all-completion>Reset all completion marks</button><button type="button" class="button button-quiet" data-clear-all-history>Clear all practice history</button></div></section>` });
  const themeSelect = body.querySelector('[data-theme]');
  themeSelect.value = theme;
  themeSelect.addEventListener('change', async () => {
    applyTheme(themeSelect.value);
    await put('settings', { key: 'appearance-theme', value: themeSelect.value });
    scheduleAutomaticBackup();
  });
  body.querySelector('[data-backup-settings]').addEventListener('click', () => showBackupDialog());
  body.querySelector('[data-reset-all-completion]').addEventListener('click', resetAllCompletionMarks);
  body.querySelector('[data-clear-all-history]').addEventListener('click', clearAllPracticeHistory);
}

async function resetAllCompletionMarks() {
  const ok = await confirmAction({ title: 'Reset all completion marks?', message: 'All challenges and content entries will be marked incomplete. Your study content and practice history will be kept.' , confirmText: 'Reset completion', danger: false });
  if (!ok) return;
  const now = dateNow();
  const challenges = state.appData.challenges.filter((item) => item.completed && !item.deletedAt).map((item) => ({ ...item, completed: false, completedAt: null, updatedAt: now }));
  const entries = state.appData.entries.filter((item) => item.completed && !item.deletedAt).map((item) => ({ ...item, completed: false, updatedAt: now }));
  if (challenges.length || entries.length) await putMany({ ...(challenges.length ? { challenges } : {}), ...(entries.length ? { entries } : {}) });
  state.appData.challenges = state.appData.challenges.map((item) => challenges.find((change) => change.id === item.id) || item);
  state.appData.entries = state.appData.entries.map((item) => entries.find((change) => change.id === item.id) || item);
  state.challengeTab = 'active';
  scheduleAutomaticBackup();
  closeDialog();
  showToast('All completion marks were reset.');
  render();
}

async function clearAllPracticeHistory() {
  const sessions = state.appData.sessions;
  const ok = await confirmAction({ title: 'Clear all practice history?', message: `This permanently removes ${sessions.length} saved practice session${sessions.length === 1 ? '' : 's'} from every challenge. Your challenges, content, and completion marks will be kept.`, confirmText: 'Clear history' });
  if (!ok) return;
  await Promise.all(sessions.map((session) => deleteRecord('sessions', session.id)));
  state.appData.sessions = [];
  scheduleAutomaticBackup();
  closeDialog();
  showToast('All practice history was cleared.');
  render();
}

function showChallengeSettings(id) {
  const challenge = getChallengeFrom(id);
  if (!challenge) return;
  const sessions = state.appData.sessions.filter((session) => session.challengeId === id);
  const totalTime = sessions.reduce((sum, session) => sum + (session.durationSeconds || 0), 0);
  const entries = state.appData.entries.filter((entry) => entry.challengeId === id && !entry.deletedAt);
  const body = openDialog({ title: 'Challenge settings', body: `<p class="dialog-copy"><strong>${escapeHtml(challenge.title)}</strong> · These actions affect only this challenge.</p>
    <div class="challenge-settings-stats"><div><strong>${sessions.length}</strong><span>practice sessions</span></div><div><strong>${formatDuration(totalTime)}</strong><span>time spent practising</span></div><div><strong>${entries.filter((entry) => entry.completed).length}/${entries.length}</strong><span>entries complete</span></div></div>
    <section class="settings-section settings-section-danger"><div><h3>Reset this challenge</h3><p>Choose which records to clear. Study content remains in place.</p></div><div class="settings-actions"><button type="button" class="button button-secondary" data-reset-challenge-completion>Reset completion marks</button><button type="button" class="button button-quiet" data-clear-challenge-history>Clear practice history</button></div></section>` });
  body.querySelector('[data-reset-challenge-completion]').addEventListener('click', async () => {
    const ok = await confirmAction({ title: 'Reset this challenge’s completion marks?', message: `“${challenge.title}” and all of its entries will be marked incomplete. Practice history will be kept.`, confirmText: 'Reset completion', danger: false });
    if (!ok) return;
    const now = dateNow();
    challenge.completed = false;
    challenge.completedAt = null;
    challenge.updatedAt = now;
    const changedEntries = entries.map((entry) => ({ ...entry, completed: false, updatedAt: now }));
    await putMany({ challenges: [challenge], ...(changedEntries.length ? { entries: changedEntries } : {}) });
    state.appData.challenges = state.appData.challenges.map((item) => item.id === challenge.id ? challenge : item);
    state.appData.entries = state.appData.entries.map((item) => changedEntries.find((change) => change.id === item.id) || item);
    state.challengeTab = 'active';
    scheduleAutomaticBackup();
    closeDialog();
    showToast('This challenge’s completion marks were reset.');
    render();
  });
  body.querySelector('[data-clear-challenge-history]').addEventListener('click', async () => {
    const challengeSessions = state.appData.sessions.filter((session) => session.challengeId === id);
    const ok = await confirmAction({ title: 'Clear this challenge’s practice history?', message: `This permanently removes ${challengeSessions.length} saved session${challengeSessions.length === 1 ? '' : 's'} for “${challenge.title}”. Other challenges and completion marks will be kept.`, confirmText: 'Clear history' });
    if (!ok) return;
    await Promise.all(challengeSessions.map((session) => deleteRecord('sessions', session.id)));
    state.appData.sessions = state.appData.sessions.filter((session) => session.challengeId !== id);
    scheduleAutomaticBackup();
    closeDialog();
    showToast('This challenge’s practice history was cleared.');
    render();
  });
}

async function showBackupDialog() {
  const summary = await getBackupSummary();
  const body = openDialog({ title: 'Backup & data', body: `<p class="dialog-copy">Your challenges, content, comments, and practice history are stored on this device.</p>
    <div class="backup-status-card"><strong>${summary.connected ? 'Automatic backups connected' : summary.name ? 'Backup folder needs permission' : 'No backup folder connected'}</strong><span>${summary.name ? escapeHtml(summary.name) : 'Automatic folder backups are optional; downloadable backups always work.'}</span><small>${summary.lastAutomaticBackupAt ? `Last automatic backup: ${new Date(summary.lastAutomaticBackupAt).toLocaleString()}` : 'No automatic backup has completed yet.'}</small></div>
    <div class="backup-actions"><button type="button" class="button button-primary" data-download-backup>Download full backup</button><button type="button" class="button button-secondary" data-connect-folder>${summary.name ? 'Connect / reconnect folder' : 'Choose backup folder'}</button><label class="button button-quiet file-button">Restore from backup<input type="file" accept="application/json,.json" data-restore></label></div>
    <p class="small-muted">Automatic folder backups keep the latest five verified versions when supported by your browser. Manual downloads are never rotated.</p>` });
  body.querySelector('[data-download-backup]').addEventListener('click', () => downloadFullBackup().catch((error) => showToast(error.message, 'error')));
  body.querySelector('[data-connect-folder]').addEventListener('click', async () => {
    try { const name = await connectBackupFolder(); showToast(`Backups will be saved to ${name}.`); closeDialog(); showBackupDialog(); }
    catch (error) { showToast(error.message || 'Could not connect the folder.', 'error'); }
  });
  body.querySelector('[data-restore]').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const ok = await confirmAction({ title: 'Restore this backup?', message: 'Restoring replaces the current challenges and content. A download of the current data is created first.' });
    if (!ok) return;
    try {
      await restoreBackupFile(file);
      const loaded = await loadData();
      state.appData = loaded;
      state.view = 'home';
      state.challengeId = null;
      closeDialog();
      render();
      showToast('Backup restored.');
    } catch (error) { showToast(error.message || 'Restore failed.', 'error'); }
  });
}

function goHome() { state.view = 'home'; state.challengeId = null; state.parentId = null; render(); }

function render() {
  if (state.view === 'home') renderHome();
  else if (state.view === 'list') renderList();
  else if (state.view === 'activity') renderActivity();
}

async function loadData() {
  const [challenges, entries, sessions, annotations] = await Promise.all([getAll('challenges'), getAll('entries'), getAll('sessions'), getAll('annotations')]);
  return { challenges, entries, sessions, annotations };
}

export async function startApp() {
  try {
    state.appData = await loadData();
    state.challengeSort = await getSetting('challenge-sort') || 'manual';
    applyTheme(await getSetting('appearance-theme') || 'light');
    setBackupStatusListener(({ status, message }) => {
      if (status === 'error' || status === 'warning') showToast(message, status === 'error' ? 'error' : 'info');
    });
    document.querySelector('#home-button').addEventListener('click', goHome);
    document.querySelector('#settings-button').addEventListener('click', showSettingsDialog);
    render();
  } catch (error) {
    setAppContent(`<div class="fatal-state"><h1>Chess Notebook could not open local storage</h1><p>${escapeHtml(error.message)}</p><button class="button button-primary" onclick="location.reload()">Try again</button></div>`);
  }
}
