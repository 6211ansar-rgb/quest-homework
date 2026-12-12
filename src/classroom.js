// Google Classroom through Google Identity Services (token in memory + sessionStorage, ~1 h).
const SCOPES = [
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
].join(' ');

export const getClientId = () => localStorage.getItem('hw.gclient') || '';
export const setClientId = (id) => localStorage.setItem('hw.gclient', id.trim());

let token = JSON.parse(sessionStorage.getItem('hw.gtoken') || 'null');
export const signedIn = () => !!token && token.exp > Date.now() + 60_000;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = res; s.onerror = () => rej(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

/** Must run from a click in the 2D page (it opens Google's popup). */
export async function signIn() {
  if (!getClientId()) throw new Error('Add your Google OAuth client ID first (see SETUP.md).');
  await loadGis();
  return new Promise((res, rej) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: getClientId(),
      scope: SCOPES,
      callback: (r) => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        token = { v: r.access_token, exp: Date.now() + r.expires_in * 1000 };
        sessionStorage.setItem('hw.gtoken', JSON.stringify(token)); localStorage.setItem('hw.gcOk', '1');
        res();
      },
      error_callback: (e) => rej(new Error(e.message || e.type || 'Sign-in closed')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function api(url, opts = {}) {
  if (!signedIn()) throw new Error('Google sign-in expired. Exit AR and tap "Sign in to Classroom".');
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token.v}`, ...(opts.body && typeof opts.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  if (r.status === 403 && !opts.method) throw new Error('Your school blocked this app from reading Classroom. Use "Scan key" instead.');
  if (r.status === 403) throw new Error('403 Permission denied');
  if (!r.ok) throw new Error(`Classroom error ${r.status}`);
  return r;
}
const get = async (path) => (await api(`https://classroom.googleapis.com/v1/${path}`)).json();

const due = (w) => (w.dueDate ? new Date(Date.UTC(w.dueDate.year, w.dueDate.month - 1, w.dueDate.day, w.dueTime?.hours ?? 23, w.dueTime?.minutes ?? 59)) : null);
const files = (mats = []) => mats.flatMap((m) => {
  if (m.driveFile) return [{ kind: 'drive', id: m.driveFile.driveFile.id, title: m.driveFile.driveFile.title }];
  if (m.link) return [{ kind: 'link', url: m.link.url, title: m.link.title || m.link.url }];
  if (m.youtubeVideo) return [{ kind: 'link', url: m.youtubeVideo.alternateLink, title: m.youtubeVideo.title }];
  return [];
});
const KEYWORDS = /answer|key|solution|check|correct/i;

/** Everything due recently or soon, newest first, plus posts that look like answer keys. */
export async function loadClassroom() {
  const { courses = [] } = await get('courses?studentId=me&courseStates=ACTIVE&pageSize=30');
  const out = [];
  await Promise.all(courses.map(async (c) => {
    const [cw, mats, ann, subs] = await Promise.all([
      get(`courses/${c.id}/courseWork?pageSize=20&orderBy=updateTime%20desc`).catch(() => ({})),
      get(`courses/${c.id}/courseWorkMaterials?pageSize=20&orderBy=updateTime%20desc`).catch(() => ({})),
      get(`courses/${c.id}/announcements?pageSize=15&orderBy=updateTime%20desc`).catch(() => ({})),
      get(`courses/${c.id}/courseWork/-/studentSubmissions?userId=me&pageSize=50`).catch(() => ({})),
    ]);
    const sub = Object.fromEntries((subs.studentSubmissions || []).map((x) => [x.courseWorkId, x]));
    for (const w of cw.courseWork || []) {
      const sb = sub[w.id];
      out.push({ type: 'work', id: w.id, courseId: c.id, course: c.name, title: w.title, text: (w.description || '').slice(0, 600), due: due(w), updated: new Date(w.updateTime), files: files(w.materials), link: w.alternateLink,
        state: sb?.state || 'NEW', late: !!sb?.late, subId: sb?.id, done: ['TURNED_IN', 'RETURNED'].includes(sb?.state), workType: w.workType, points: w.maxPoints });
    }
    for (const m of mats.courseWorkMaterial || []) out.push({ type: 'material', id: m.id, courseId: c.id, course: c.name, title: m.title, text: (m.description || '').slice(0, 400), updated: new Date(m.updateTime), files: files(m.materials), link: m.alternateLink, key: KEYWORDS.test(m.title) });
    for (const a of ann.announcements || []) {
      const f = files(a.materials);
      if (f.length) out.push({ type: 'post', id: a.id, courseId: c.id, text: (a.text || '').slice(0, 400), course: c.name, title: (a.text || 'Post').split('\n')[0].slice(0, 80), updated: new Date(a.updateTime), files: f, link: a.alternateLink, key: KEYWORDS.test(a.text || '') });
    }
  }));
  out.sort((a, b) => (b.key - a.key) || (b.updated - a.updated));
  localStorage.setItem('hw.gcCache', JSON.stringify(out));
  return out;
}

/** Download a Drive attachment as a Blob (Docs/Slides/Sheets exported to PDF). */
export async function fetchDriveFile(id) {
  const meta = await (await api(`https://www.googleapis.com/drive/v3/files/${id}?fields=mimeType,name&supportsAllDrives=true`)).json();
  const google = meta.mimeType.startsWith('application/vnd.google-apps');
  const url = google
    ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=application/pdf`
    : `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
  const blob = await (await api(url)).blob();
  return { blob, mime: google ? 'application/pdf' : meta.mimeType, name: meta.name };
}

/** Upload photos of finished work to the student's Drive (a "Homework Desk" folder). */
async function folderId() {
  const cached = localStorage.getItem('hw.folder'); if (cached) return cached;
  const r = await api('https://www.googleapis.com/drive/v3/files', { method: 'POST', body: JSON.stringify({ name: 'Homework Desk', mimeType: 'application/vnd.google-apps.folder' }) });
  const id = (await r.json()).id; localStorage.setItem('hw.folder', id); return id;
}
export async function uploadPhotos(dataUrls, name) {
  const parent = await folderId().catch(() => null), ids = [];
  for (let i = 0; i < dataUrls.length; i++) {
    const blob = await (await fetch(dataUrls[i])).blob(), b = 'hwdesk' + Date.now();
    const meta = { name: `${name} (page ${i + 1}).jpg`, mimeType: 'image/jpeg', ...(parent ? { parents: [parent] } : {}) };
    const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: image/jpeg\r\n\r\n`, blob, `\r\n--${b}--`]);
    const r = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${b}` } });
    ids.push(await r.json());
  }
  return ids;
}

/** Attach uploaded files and hand in. Google only allows this for work created by this app's own
 *  Cloud project, so teacher-made assignments return {handedIn:false} and the student finishes in Classroom. */
export async function turnIn(item, files) {
  const base = `https://classroom.googleapis.com/v1/courses/${item.courseId}/courseWork/${item.id}/studentSubmissions/${item.subId}`;
  try {
    await api(`${base}:modifyAttachments`, { method: 'POST', body: JSON.stringify({ addAttachments: files.map((f) => ({ driveFile: { id: f.id } })) }) });
    await api(`${base}:turnIn`, { method: 'POST', body: '{}' });
    return { handedIn: true };
  } catch (e) {
    return { handedIn: false, reason: /403|blocked|Permission/i.test(e.message) ? 'Google lets outside apps attach work only to assignments they created, so finish this one in Classroom.' : e.message };
  }
}

/** Split a homework post's description into the units it lists ("1. Unit 3 — due Dec 15", "- Unit 3"). */
export function unitsOf(item) {
  const out = [];
  for (const l of String(item?.text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
    const m = l.match(/^(?:\d+[.)]|[-•*])\s*(.+?)\s*(?:[-–—]\s*due\b.*)?$/i);
    if (m) out.push(m[1].replace(/\s*\([^)]*\)\s*$/, '').trim());
  }
  return out;
}
const toks = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 || /^[0-9]+$/.test(w)));
const GENERIC = new Set(['unit', 'chapter', 'lesson', 'homework', 'page', 'notes', 'due', 'the', 'and', 'for']);
/** How much of a unit name's MEANINGFUL vocabulary a post mentions (title + description + attachment names).
    Generic words like "unit" appear in every title, so they never count — only the distinguishing tokens do. */
function score(unit, it) {
  const u = [...toks(unit)].filter((w) => !GENERIC.has(w)); if (!u.length) return 0;
  const hay = toks([it.title, it.text, ...(it.files || []).map((f) => f.title)].join(' '));
  let hit = 0; for (const w of u) if (hay.has(w)) hit++;
  return hit / u.length;
}
/** Everything the class posted about one unit — coursework, materials, announcements — best match first. */
export function matchesFor(list, unit) {
  return list.map((it) => ({ it, s: score(unit, it) })).filter((x) => x.s > 0.34).sort((a, b) => b.s - a.s).map((x) => x.it);
}

/** Last loaded list, instantly (dates revived). */
export function cached() {
  try { return JSON.parse(localStorage.getItem('hw.gcCache') || '[]').map((i) => ({ ...i, due: i.due ? new Date(i.due) : null, updated: new Date(i.updated) })); } catch { return []; }
}
