import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const ADMIN_EMAIL = 'arvindarigela1@gmail.com';
const VALID_STATUSES = new Set([
  'Saved',
  'Ready to Apply',
  'Applied',
  'Assessment / OA',
  'Interview',
  'Offer',
  'Rejected'
]);

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

let app = null;
let auth = null;
let db = null;
let googleProvider = null;
let initError = null;
let currentUser = null;
let authReady = false;
const ensuredProfiles = new Set();
const knownAppDocs = new Map(); // key `${uid}:${docId}` -> { status, createdAt }

function emitAuthChanged() {
  window.dispatchEvent(
    new CustomEvent('dreamjob:auth-changed', {
      detail: {
        authReady,
        user: currentUser,
        isAdmin: Boolean(currentUser?.email && currentUser.email.toLowerCase() === ADMIN_EMAIL),
        initError
      }
    })
  );
}

function handleFirestoreError(error, operationType, path) {
  const errCode = error?.code || '';
  const errMsg = error instanceof Error ? error.message : String(error);

  if (errCode === 'resource-exhausted' || /quota|resource-exhausted/i.test(errMsg)) {
    window.dispatchEvent(
      new CustomEvent('dreamjob:firebase-notice', {
        detail: {
          type: 'warning',
          message: 'Cloud sync hit the daily free Firebase quota. Your current screen stays safe — please try saving again later.'
        }
      })
    );
  }

  const errInfo = {
    error: errMsg,
    code: errCode,
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo: (auth?.currentUser?.providerData || []).map((p) => ({
        providerId: p.providerId,
        displayName: p.displayName,
        email: p.email,
        photoUrl: p.photoURL
      }))
    },
    operationType,
    path
  };

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  const wrapped = new Error(JSON.stringify(errInfo));
  wrapped.firestoreCode = errCode;
  wrapped.originalMessage = errMsg;
  throw wrapped;
}

function fnv1aHex(input) {
  let hash = 0x811c9dc5;
  const str = String(input || '');
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function toSafeDocId(rawId) {
  const str = String(rawId || '').trim();
  const base = str
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  const suffix = fnv1aHex(str);
  return `${base || 'job'}_${suffix}`.slice(0, 128);
}

function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizeStringList(arr, maxItems, maxItemLen = 80) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const clean = clampStr(item, maxItemLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeMapList(arr, maxItems) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .slice(0, maxItems)
    .map((item) => {
      const cleanObj = {};
      for (const [k, v] of Object.entries(item)) {
        if (typeof v === 'string') {
          cleanObj[k] = v.slice(0, 500);
        } else if (Array.isArray(v)) {
          cleanObj[k] = v.slice(0, 12).map((b) => String(b ?? '').slice(0, 300));
        } else if (typeof v === 'number' || typeof v === 'boolean') {
          cleanObj[k] = v;
        }
      }
      return cleanObj;
    });
}

function buildProfileMutableFields(appProfile = {}, fallbackUser = null) {
  const workAuth = appProfile.work_auth && typeof appProfile.work_auth === 'object' ? appProfile.work_auth : {};
  return {
    fullName: clampStr(appProfile.full_name ?? appProfile.fullName ?? fallbackUser?.displayName ?? '', 120),
    email: clampStr(appProfile.email ?? fallbackUser?.email ?? '', 160),
    phone: clampStr(appProfile.phone ?? '', 40),
    location: clampStr(appProfile.location ?? 'London, UK', 120),
    linkedin: clampStr(appProfile.linkedin ?? '', 300),
    github: clampStr(appProfile.github ?? '', 300),
    headline: clampStr(appProfile.headline ?? '', 240),
    summary: clampStr(appProfile.summary ?? '', 1500),
    visaStatus: clampStr(
      appProfile.visa_status ?? appProfile.visaStatus ?? 'Need Skilled Worker Visa Sponsorship',
      120
    ) || 'Need Skilled Worker Visa Sponsorship',
    expectedGraduation: clampStr(
      appProfile.expected_graduation ?? appProfile.expectedGraduation ?? workAuth.expected_graduation ?? '',
      60
    ),
    requireSponsorshipUk: clampStr(
      workAuth.require_sponsorship_uk ?? appProfile.requireSponsorshipUk ?? '',
      400
    ),
    rightToWorkUk: clampStr(
      workAuth.right_to_work_uk ?? appProfile.rightToWorkUk ?? '',
      400
    ),
    skills: sanitizeStringList(appProfile.skills, 60, 80),
    education: sanitizeMapList(appProfile.education, 15),
    experience: sanitizeMapList(appProfile.experience, 20),
    projects: sanitizeMapList(appProfile.projects, 20),
    rawCv: String(appProfile.raw_cv ?? appProfile.rawCv ?? '').slice(0, 40000)
  };
}

function firestoreProfileToApp(data, fallbackUser = null) {
  const d = data || {};
  const expectedGrad = d.expectedGraduation || '';
  return {
    full_name: d.fullName || fallbackUser?.displayName || '',
    email: d.email || fallbackUser?.email || '',
    phone: d.phone || '',
    location: d.location || 'London, UK',
    linkedin: d.linkedin || '',
    github: d.github || '',
    portfolio: '',
    headline: d.headline || '',
    summary: d.summary || '',
    visa_status: d.visaStatus || 'Need Skilled Worker Visa Sponsorship',
    expected_graduation: expectedGrad,
    work_auth: {
      require_sponsorship_uk: d.requireSponsorshipUk || '',
      right_to_work_uk: d.rightToWorkUk || '',
      expected_graduation: expectedGrad
    },
    skills: Array.isArray(d.skills) ? d.skills : [],
    education: Array.isArray(d.education) ? d.education : [],
    experience: Array.isArray(d.experience) ? d.experience : [],
    projects: Array.isArray(d.projects) ? d.projects : [],
    preferences: {
      preferred_locations: ['London', 'UK', 'Remote'],
      excluded_keywords: []
    },
    raw_cv: d.rawCv || ''
  };
}

function timestampToIso(ts) {
  if (!ts) return '';
  if (typeof ts.toDate === 'function') {
    try {
      return ts.toDate().toISOString();
    } catch {
      return '';
    }
  }
  return typeof ts === 'string' ? ts : '';
}

function firestoreAppToClient(docId, data) {
  return {
    _docId: docId,
    job_id: data.jobId || docId,
    title: data.title || 'Untitled Role',
    company: data.company || 'Company',
    location: data.location || 'UK',
    apply_url: data.applyUrl || '',
    visa_signal: data.visaSignal || 'Check Policy',
    role_category: data.category || 'General',
    work_mode: data.workMode || 'On-site',
    salary: data.salary || '',
    status: data.status || 'Saved',
    deadline: data.deadline || '',
    notes: data.notes || '',
    cover_letter: data.coverLetter || '',
    applied_at: data.appliedAt || '',
    updated_at: timestampToIso(data.updatedAt) || timestampToIso(data.createdAt) || new Date().toISOString(),
    created_at: timestampToIso(data.createdAt),
    screening_answers: [],
    job_is_expired: false
  };
}

function firestoreCustomJobToClient(docId, data) {
  return {
    id: `custom:${docId}`,
    _customDocId: docId,
    source: 'custom',
    title: data.title || '',
    company: data.company || '',
    location: data.location || 'London, UK',
    country: 'UK',
    work_mode: /remote/i.test(`${data.location || ''} ${data.description || ''}`)
      ? 'Remote'
      : (/hybrid/i.test(`${data.location || ''} ${data.description || ''}`) ? 'Hybrid' : 'On-site'),
    role_category: 'General',
    level: /intern/i.test(data.title || '') ? 'Internship' : 'Graduate',
    visa_signal: /no\s+sponsorship|cannot\s+sponsor/i.test(data.description || '')
      ? 'No Sponsorship'
      : (/sponsor|skilled\s+worker/i.test(data.description || '') ? 'Likely Sponsors' : 'Check Policy'),
    visa_notes: 'Personal job link saved in your private cloud account.',
    salary: data.salary || '',
    apply_url: data.applyUrl || '',
    description: data.description || '',
    tags: Array.isArray(data.tags) ? data.tags : [],
    closing_date: data.closingDate || '',
    posted_at: (timestampToIso(data.createdAt) || new Date().toISOString()).slice(0, 10),
    is_custom: 1,
    is_expired: 0
  };
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. The Firestore client appears offline.');
    }
    // Other errors (like permission-denied on /test/connection) confirm the server is reachable.
  }
}

async function initFirebase() {
  try {
    let res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) {
      res = await fetch('/api/firebase-applet-config.json', { cache: 'no-store' });
    }
    if (!res.ok) {
      throw new Error(`Could not load Firebase config (${res.status})`);
    }
    const cfg = await res.json();
    if (!cfg || !cfg.apiKey || !cfg.projectId) {
      throw new Error('Firebase configuration is incomplete.');
    }

    app = initializeApp(cfg);
    auth = getAuth(app);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    db = cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app);

    await testConnection();

    return await new Promise((resolve) => {
      let resolved = false;
      onAuthStateChanged(auth, (user) => {
        currentUser = user || null;
        authReady = true;
        if (!currentUser) {
          ensuredProfiles.clear();
          knownAppDocs.clear();
        }
        emitAuthChanged();
        if (!resolved) {
          resolved = true;
          resolve(api);
        }
      });
    });
  } catch (err) {
    initError = err instanceof Error ? err.message : String(err);
    authReady = true;
    console.error('Firebase initialization failed:', initError);
    emitAuthChanged();
    return api;
  }
}

async function signInWithGoogle() {
  if (!auth || !googleProvider) {
    throw new Error(initError || 'Firebase Auth is not initialized yet.');
  }
  const result = await signInWithPopup(auth, googleProvider);
  currentUser = result.user;
  if (currentUser) {
    await ensureUserProfileDoc(currentUser);
  }
  return currentUser;
}

async function signOutUser() {
  if (!auth) return;
  await signOut(auth);
  currentUser = null;
  ensuredProfiles.clear();
  knownAppDocs.clear();
}

async function ensureUserProfileDoc(user = currentUser) {
  if (!db || !user?.uid) return false;
  const uid = user.uid;
  if (ensuredProfiles.has(uid)) return true;

  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      ensuredProfiles.add(uid);
      return true;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const starter = {
    ownerId: uid,
    ...buildProfileMutableFields({}, user),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  try {
    await setDoc(ref, starter);
    ensuredProfiles.add(uid);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return false;
}

async function loadUserProfile(uid = currentUser?.uid) {
  if (!db || !uid) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) {
      await ensureUserProfileDoc(currentUser);
      const freshSnap = await getDoc(doc(db, 'users', uid));
      return freshSnap.exists() ? firestoreProfileToApp(freshSnap.data(), currentUser) : firestoreProfileToApp({}, currentUser);
    }
    ensuredProfiles.add(uid);
    return firestoreProfileToApp(snap.data(), currentUser);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function saveUserProfile(appProfile, uid = currentUser?.uid) {
  if (!db || !uid) throw new Error('Sign in required to save profile.');
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const mutable = buildProfileMutableFields(appProfile, currentUser);

  let exists = ensuredProfiles.has(uid);
  if (!exists) {
    try {
      const snap = await getDoc(ref);
      exists = snap.exists();
      if (exists) ensuredProfiles.add(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        ...mutable,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      ensuredProfiles.add(uid);
      return firestoreProfileToApp(mutable, currentUser);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        ...mutable,
        updatedAt: serverTimestamp()
      });
      return firestoreProfileToApp(mutable, currentUser);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

async function loadUserApplications(uid = currentUser?.uid) {
  if (!db || !uid) return [];
  const path = `users/${uid}/applications`;
  try {
    const q = query(
      collection(db, 'users', uid, 'applications'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    const list = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      knownAppDocs.set(`${uid}:${docSnap.id}`, { status: data.status });
      list.push(firestoreAppToClient(docSnap.id, data));
    });
    list.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function upsertUserApplication(jobOrApp, patch = {}, uid = currentUser?.uid) {
  if (!db || !uid) throw new Error('Sign in required to save applications.');
  await ensureUserProfileDoc(currentUser);

  const rawJobId = clampStr(patch.job_id || jobOrApp?.job_id || jobOrApp?.id, 160);
  if (!rawJobId) throw new Error('job_id is required');
  const docId = toSafeDocId(rawJobId);
  const path = `users/${uid}/applications/${docId}`;
  const ref = doc(db, 'users', uid, 'applications', docId);
  const cacheKey = `${uid}:${docId}`;

  let existingData = null;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      existingData = snap.data();
      knownAppDocs.set(cacheKey, { status: existingData.status });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const rawStatus = patch.status || existingData?.status || 'Saved';
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'Saved';
  const appliedAt = status === 'Applied'
    ? clampStr(patch.applied_at || existingData?.appliedAt || new Date().toISOString().slice(0, 10), 40)
    : clampStr(patch.applied_at ?? existingData?.appliedAt ?? '', 40);

  const mutableFields = {
    title: clampStr(patch.title ?? jobOrApp?.title ?? existingData?.title ?? 'Untitled Role', 200),
    company: clampStr(patch.company ?? jobOrApp?.company ?? existingData?.company ?? 'Company', 140),
    location: clampStr(patch.location ?? jobOrApp?.location ?? existingData?.location ?? 'UK', 140),
    applyUrl: clampStr(patch.apply_url ?? jobOrApp?.apply_url ?? existingData?.applyUrl ?? '', 600),
    visaSignal: clampStr(patch.visa_signal ?? jobOrApp?.visa_signal ?? existingData?.visaSignal ?? 'Check Policy', 80),
    category: clampStr(patch.role_category ?? jobOrApp?.role_category ?? existingData?.category ?? 'General', 80),
    workMode: clampStr(patch.work_mode ?? jobOrApp?.work_mode ?? existingData?.workMode ?? 'On-site', 40),
    salary: clampStr(patch.salary ?? jobOrApp?.salary ?? existingData?.salary ?? '', 80),
    status,
    deadline: clampStr(patch.deadline !== undefined ? patch.deadline : (existingData?.deadline ?? ''), 32),
    notes: clampStr(patch.notes !== undefined ? patch.notes : (existingData?.notes ?? ''), 2000),
    coverLetter: String(patch.cover_letter !== undefined ? patch.cover_letter : (existingData?.coverLetter ?? '')).slice(0, 8000),
    appliedAt
  };

  if (!existingData) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        jobId: rawJobId,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      knownAppDocs.set(cacheKey, { status });
      return firestoreAppToClient(docId, {
        ownerId: uid,
        jobId: rawJobId,
        ...mutableFields,
        updatedAt: new Date().toISOString()
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp()
      });
      knownAppDocs.set(cacheKey, { status });
      return firestoreAppToClient(docId, {
        ownerId: uid,
        jobId: rawJobId,
        ...mutableFields,
        updatedAt: new Date().toISOString()
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

async function deleteUserApplication(jobId, uid = currentUser?.uid) {
  if (!db || !uid) throw new Error('Sign in required to delete application.');
  const docId = toSafeDocId(jobId);
  const path = `users/${uid}/applications/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'applications', docId));
    knownAppDocs.delete(`${uid}:${docId}`);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function loadUserCustomJobs(uid = currentUser?.uid) {
  if (!db || !uid) return [];
  const path = `users/${uid}/customJobs`;
  try {
    const q = query(
      collection(db, 'users', uid, 'customJobs'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const jobs = [];
    snap.forEach((docSnap) => {
      jobs.push(firestoreCustomJobToClient(docSnap.id, docSnap.data()));
    });
    return jobs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function createUserCustomJob(jobInput, uid = currentUser?.uid) {
  if (!db || !uid) throw new Error('Sign in required to add a custom job.');
  await ensureUserProfileDoc(currentUser);

  const title = clampStr(jobInput.title, 200);
  const company = clampStr(jobInput.company, 140);
  if (!title || !company) throw new Error('Job title and company are required.');

  const docId = toSafeDocId(`${company}_${title}_${Date.now()}`);
  const path = `users/${uid}/customJobs/${docId}`;
  const tagsRaw = Array.isArray(jobInput.tags)
    ? jobInput.tags
    : String(jobInput.tags || '').split(',');

  const payload = {
    ownerId: uid,
    title,
    company,
    location: clampStr(jobInput.location || 'London, UK', 140),
    applyUrl: clampStr(jobInput.apply_url || jobInput.applyUrl || '', 600),
    closingDate: clampStr(jobInput.closing_date || jobInput.closingDate || '', 32),
    salary: clampStr(jobInput.salary || '', 80),
    description: String(jobInput.description || '').slice(0, 12000),
    tags: sanitizeStringList(tagsRaw, 25, 60),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, 'users', uid, 'customJobs', docId), payload);
    return firestoreCustomJobToClient(docId, {
      ...payload,
      createdAt: new Date().toISOString()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function getIdToken() {
  if (!currentUser) return '';
  try {
    return await currentUser.getIdToken();
  } catch {
    return '';
  }
}

function clampNonNegInt(val) {
  const n = Math.floor(Number(val) || 0);
  return Math.max(0, Math.min(100000000, n));
}

function sanitizeSourcesMap(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 15) break;
    const cleanKey = clampStr(k, 32).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanKey) continue;
    out[cleanKey] = clampNonNegInt(v);
  }
  return out;
}

function sanitizeDailyList(raw = []) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((d) => d && typeof d === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.day || '')))
    .slice(-31)
    .map((d) => ({
      day: String(d.day),
      visits: clampNonNegInt(d.visits),
      uniqueVisitors: clampNonNegInt(d.uniqueVisitors),
      applyClicks: clampNonNegInt(d.applyClicks),
      coffeeClicks: clampNonNegInt(d.coffeeClicks),
      tailorClicks: clampNonNegInt(d.tailorClicks)
    }));
}

async function syncAndGetAdminAnalytics(serverSummary = null) {
  const uid = currentUser?.uid;
  const isAdmin = Boolean(currentUser?.email && currentUser.email.toLowerCase() === ADMIN_EMAIL);
  if (!db || !uid || !isAdmin) return null;

  const path = 'adminAnalytics/overview';
  const ref = doc(db, 'adminAnalytics', 'overview');
  let existing = null;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) existing = snap.data();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!serverSummary) {
    return existing;
  }

  const srvBootId = clampStr(serverSummary.bootId || 'default', 64) || 'default';
  const srvTotals = {
    visits: clampNonNegInt(serverSummary.totals?.visits),
    uniqueVisitors: clampNonNegInt(serverSummary.totals?.uniqueVisitors),
    applyClicks: clampNonNegInt(serverSummary.totals?.applyClicks),
    coffeeClicks: clampNonNegInt(serverSummary.totals?.coffeeClicks),
    tailorClicks: clampNonNegInt(serverSummary.totals?.tailorClicks)
  };
  const srvSources = sanitizeSourcesMap(serverSummary.sources);
  const srvDaily = sanitizeDailyList(serverSummary.daily);

  if (!existing) {
    const initialDoc = {
      ownerId: uid,
      totalVisits: srvTotals.visits,
      uniqueVisitors: srvTotals.uniqueVisitors,
      applyClicks: srvTotals.applyClicks,
      coffeeClicks: srvTotals.coffeeClicks,
      tailorClicks: srvTotals.tailorClicks,
      lastSyncedServerBootId: srvBootId,
      lastServerVisits: srvTotals.visits,
      lastServerUnique: srvTotals.uniqueVisitors,
      lastServerApplyClicks: srvTotals.applyClicks,
      lastServerCoffeeClicks: srvTotals.coffeeClicks,
      lastServerTailorClicks: srvTotals.tailorClicks,
      sources: srvSources,
      daily: srvDaily,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    try {
      await setDoc(ref, initialDoc);
      return initialDoc;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  const sameBoot = existing.lastSyncedServerBootId === srvBootId;
  const dVisits = sameBoot ? Math.max(0, srvTotals.visits - clampNonNegInt(existing.lastServerVisits)) : srvTotals.visits;
  const dUnique = sameBoot ? Math.max(0, srvTotals.uniqueVisitors - clampNonNegInt(existing.lastServerUnique)) : srvTotals.uniqueVisitors;
  const dApply = sameBoot ? Math.max(0, srvTotals.applyClicks - clampNonNegInt(existing.lastServerApplyClicks)) : srvTotals.applyClicks;
  const dCoffee = sameBoot ? Math.max(0, srvTotals.coffeeClicks - clampNonNegInt(existing.lastServerCoffeeClicks)) : srvTotals.coffeeClicks;
  const dTailor = sameBoot ? Math.max(0, srvTotals.tailorClicks - clampNonNegInt(existing.lastServerTailorClicks)) : srvTotals.tailorClicks;

  const hasChanges = !sameBoot || dVisits > 0 || dUnique > 0 || dApply > 0 || dCoffee > 0 || dTailor > 0;
  if (!hasChanges) {
    return existing;
  }

  const mergedSources = sanitizeSourcesMap(existing.sources);
  for (const [k, val] of Object.entries(srvSources)) {
    if (sameBoot) {
      mergedSources[k] = Math.max(clampNonNegInt(mergedSources[k]), clampNonNegInt(val));
    } else {
      mergedSources[k] = clampNonNegInt(mergedSources[k]) + clampNonNegInt(val);
    }
  }

  const dayMap = new Map();
  for (const row of sanitizeDailyList(existing.daily)) {
    dayMap.set(row.day, { ...row });
  }
  const latestDay = srvDaily[srvDaily.length - 1]?.day || new Date().toISOString().slice(0, 10);
  const curDay = dayMap.get(latestDay) || {
    day: latestDay,
    visits: 0,
    uniqueVisitors: 0,
    applyClicks: 0,
    coffeeClicks: 0,
    tailorClicks: 0
  };
  curDay.visits = clampNonNegInt(curDay.visits + dVisits);
  curDay.uniqueVisitors = clampNonNegInt(curDay.uniqueVisitors + dUnique);
  curDay.applyClicks = clampNonNegInt(curDay.applyClicks + dApply);
  curDay.coffeeClicks = clampNonNegInt(curDay.coffeeClicks + dCoffee);
  curDay.tailorClicks = clampNonNegInt(curDay.tailorClicks + dTailor);
  dayMap.set(latestDay, curDay);

  const mergedDaily = Array.from(dayMap.values())
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-31);

  const nextPayload = {
    ownerId: existing.ownerId,
    totalVisits: clampNonNegInt(existing.totalVisits) + dVisits,
    uniqueVisitors: clampNonNegInt(existing.uniqueVisitors) + dUnique,
    applyClicks: clampNonNegInt(existing.applyClicks) + dApply,
    coffeeClicks: clampNonNegInt(existing.coffeeClicks) + dCoffee,
    tailorClicks: clampNonNegInt(existing.tailorClicks) + dTailor,
    lastSyncedServerBootId: srvBootId,
    lastServerVisits: srvTotals.visits,
    lastServerUnique: srvTotals.uniqueVisitors,
    lastServerApplyClicks: srvTotals.applyClicks,
    lastServerCoffeeClicks: srvTotals.coffeeClicks,
    lastServerTailorClicks: srvTotals.tailorClicks,
    sources: sanitizeSourcesMap(mergedSources),
    daily: mergedDaily,
    createdAt: existing.createdAt,
    updatedAt: serverTimestamp()
  };

  try {
    await updateDoc(ref, nextPayload);
    return nextPayload;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

const api = {
  get ready() {
    return readyPromise;
  },
  get authReady() {
    return authReady;
  },
  get user() {
    return currentUser;
  },
  get isSignedIn() {
    return Boolean(currentUser);
  },
  get isAdmin() {
    return Boolean(currentUser?.email && currentUser.email.toLowerCase() === ADMIN_EMAIL);
  },
  get initError() {
    return initError;
  },
  OperationType,
  toSafeDocId,
  signInWithGoogle,
  signOutUser,
  getIdToken,
  ensureUserProfileDoc,
  loadUserProfile,
  saveUserProfile,
  loadUserApplications,
  upsertUserApplication,
  deleteUserApplication,
  loadUserCustomJobs,
  createUserCustomJob,
  syncAndGetAdminAnalytics
};

const readyPromise = initFirebase();
window.DreamJobFirebase = api;
