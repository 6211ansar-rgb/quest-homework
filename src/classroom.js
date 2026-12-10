// Google Classroom through Google Identity Services (token in memory + sessionStorage, ~1 h).
const SCOPES = [
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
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
        sessionStorage.setItem('hw.gtoken', JSON.stringify(token));
        res();
      },
      error_callback: (e) => rej(new Error(e.message || e.type || 'Sign-in closed')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function api(url) {
  if (!signedIn()) throw new Error('Google sign-in expired. Exit AR and tap "Sign in to Classroom".');
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token.v}` } });
  if (r.status === 403) throw new Error('Your school blocked this app from reading Classroom. Use "Scan key" instead.');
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
    const [cw, mats, ann] = await Promise.all([
      get(`courses/${c.id}/courseWork?pageSize=20&orderBy=updateTime%20desc`).catch(() => ({})),
      get(`courses/${c.id}/courseWorkMaterials?pageSize=20&orderBy=updateTime%20desc`).catch(() => ({})),
      get(`courses/${c.id}/announcements?pageSize=15&orderBy=updateTime%20desc`).catch(() => ({})),
    ]);
    for (const w of cw.courseWork || []) out.push({ type: 'work', course: c.name, title: w.title, due: due(w), updated: new Date(w.updateTime), files: files(w.materials), link: w.alternateLink });
    for (const m of mats.courseWorkMaterial || []) out.push({ type: 'material', course: c.name, title: m.title, updated: new Date(m.updateTime), files: files(m.materials), link: m.alternateLink, key: KEYWORDS.test(m.title) });
    for (const a of ann.announcements || []) {
      const f = files(a.materials);
      if (f.length) out.push({ type: 'post', course: c.name, title: (a.text || 'Post').split('\n')[0].slice(0, 80), updated: new Date(a.updateTime), files: f, link: a.alternateLink, key: KEYWORDS.test(a.text || '') });
    }
  }));
  out.sort((a, b) => (b.key - a.key) || (b.updated - a.updated));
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
