import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, getProfile, updateProfile, getSettings, updateSettings, recordAnalyticsEvent, getAnalyticsSummary } from './src/db.js';
import { scoreJob, inferLevel, inferRoleCategory, inferWorkMode, inferCountry, inferInternshipType, detectVisaSignal, evaluateJobExpiration, parseDateToIso, getJobAgeDays } from './src/matcher.js';
import { syncLiveSources, insertCustomJob, getSeedFallbackJobs, validateApplyUrl, revalidateJobLinks, deduplicateJobsInDb, dedupeJobList } from './src/sources.js';
import { buildApplicationPackage } from './src/tailor.js';
import { parseCvContent } from './src/cvParser.js';
import { lookupCompanyContacts, getContactProviderStatus } from './src/contacts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const FIREBASE_CONFIG_PATH = path.join(__dirname, 'firebase-applet-config.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sanitizeHttpUrl(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function sanitizeGaMeasurementId(raw = '') {
  const cleaned = String(raw || '').trim().toUpperCase();
  if (!cleaned) return '';
  return /^G-[A-Z0-9]{4,20}$/.test(cleaned) ? cleaned : '';
}

const ADMIN_EMAIL = 'arvindarigela1@gmail.com';
let cachedGoogleCerts = { certs: null, expiresAt: 0 };

function readFirebaseProjectId() {
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_PATH)) return '';
    const cfg = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8'));
    return String(cfg?.projectId || '').trim();
  } catch {
    return '';
  }
}

async function getGoogleSecureTokenCerts() {
  const now = Date.now();
  if (cachedGoogleCerts.certs && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('Failed to load Firebase verification keys');
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = await res.json();
  cachedGoogleCerts = { certs, expiresAt: now + Math.max(60, maxAgeSec) * 1000 };
  return certs;
}

async function verifyFirebaseIdTokenDefault(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (header?.alg !== 'RS256' || !header?.kid) return null;

  const projectId = readFirebaseProjectId();
  if (!projectId) return null;

  const certs = await getGoogleSecureTokenCerts();
  const certPem = certs?.[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(certPem, signature)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!payload.sub || typeof payload.sub !== 'string') return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  return payload;
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString('utf8');
      return str ? JSON.parse(str) : {};
    }
    if (typeof req.body === 'object') return req.body;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

function hydrateJobRow(row) {
  const normalizedPosted = parseDateToIso(row.posted_at) || row.posted_at || '';
  return {
    ...row,
    posted_at: normalizedPosted,
    tags: safeParse(row.tags_json, []),
    internship_type: inferInternshipType(row.title, row.description, row.level)
  };
}

function safeParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function normalizeStatelessProfile(raw = {}) {
  const workAuth = raw.work_auth && typeof raw.work_auth === 'object' ? raw.work_auth : {};
  return {
    full_name: String(raw.full_name ?? raw.fullName ?? '').slice(0, 120),
    email: String(raw.email ?? '').slice(0, 160),
    phone: String(raw.phone ?? '').slice(0, 40),
    location: String(raw.location ?? 'London, UK').slice(0, 120),
    linkedin: String(raw.linkedin ?? '').slice(0, 300),
    github: String(raw.github ?? '').slice(0, 300),
    portfolio: String(raw.portfolio ?? '').slice(0, 300),
    headline: String(raw.headline ?? '').slice(0, 240),
    summary: String(raw.summary ?? '').slice(0, 1500),
    education: Array.isArray(raw.education) ? raw.education.slice(0, 15) : [],
    experience: Array.isArray(raw.experience) ? raw.experience.slice(0, 20) : [],
    projects: Array.isArray(raw.projects) ? raw.projects.slice(0, 20) : [],
    skills: Array.isArray(raw.skills)
      ? raw.skills.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 60)
      : [],
    visa_status: String(raw.visa_status ?? raw.visaStatus ?? 'Need Skilled Worker Visa Sponsorship').slice(0, 120),
    expected_graduation: String(raw.expected_graduation ?? raw.expectedGraduation ?? workAuth.expected_graduation ?? '').slice(0, 60),
    work_auth: {
      require_sponsorship_uk: String(workAuth.require_sponsorship_uk ?? raw.requireSponsorshipUk ?? '').slice(0, 400),
      right_to_work_uk: String(workAuth.right_to_work_uk ?? raw.rightToWorkUk ?? '').slice(0, 400),
      expected_graduation: String(raw.expected_graduation ?? raw.expectedGraduation ?? workAuth.expected_graduation ?? '').slice(0, 60)
    },
    preferences: raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {}
  };
}

function hydrateStatelessJob(raw = {}) {
  const title = String(raw.title || '').slice(0, 200);
  const company = String(raw.company || '').slice(0, 140);
  const location = String(raw.location || 'London, UK').slice(0, 140);
  const description = String(raw.description || '').slice(0, 12000);
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 25)
    : [];
  const level = raw.level || inferLevel(title, description);
  const visaInfo = raw.visa_signal
    ? { visa_signal: raw.visa_signal, visa_notes: raw.visa_notes || '' }
    : detectVisaSignal({ company, description, level });
  return {
    id: String(raw.id || `custom:${Date.now()}`).slice(0, 160),
    source: raw.source || 'custom',
    title,
    company,
    location,
    country: raw.country || inferCountry(location),
    work_mode: raw.work_mode || inferWorkMode(location, title, description),
    role_category: raw.role_category || inferRoleCategory(title, tags, description),
    level,
    internship_type: inferInternshipType(title, description, level),
    visa_signal: visaInfo.visa_signal,
    visa_notes: visaInfo.visa_notes,
    salary: String(raw.salary || '').slice(0, 80),
    apply_url: String(raw.apply_url || raw.applyUrl || '').slice(0, 600),
    description,
    tags,
    posted_at: parseDateToIso(raw.posted_at) || new Date().toISOString().slice(0, 10),
    closing_date: String(raw.closing_date || raw.closingDate || '').slice(0, 32),
    is_custom: 1
  };
}

const UK_HERO_LOC_RE = /\b(united kingdom|uk|england|scotland|wales|northern ireland|london|manchester|birmingham|edinburgh|glasgow|bristol|cambridge|oxford|leeds|brighton|belfast|sheffield|nottingham|newcastle|liverpool|cardiff|southampton|reading|guildford|bath|york|coventry|leicester|exeter|warwick|aberdeen|dundee|swansea|milton keynes)\b/i;
const NON_UK_HERO_REGION_RE = /\b(americas|emea|apac|latam|worldwide|global|usa|united states|u\.s\.|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|d\.c\.|west virginia|wisconsin|wyoming|canada|toronto|vancouver|montreal|ontario|germany|berlin|munich|france|paris|netherlands|amsterdam|ireland|dublin|switzerland|zurich|spain|madrid|italy|milan|india|bangalore|bengaluru|singapore|australia|sydney|melbourne|tokyo|japan|brazil|sao paulo)\b|(?:^|[\s,/(-])(?:us|eu|al|ca|tx|ny|dc|va|wa|ma|il|ga|fl)(?:$|[\s,/)-])/i;

export function isUkHeroLocation(location = '') {
  const loc = String(location || '').trim();
  if (!loc) return false;
  if (NON_UK_HERO_REGION_RE.test(loc)) return false;
  return UK_HERO_LOC_RE.test(loc);
}

export function buildHeroJobs(scoredActiveJobs, maxCount = 3) {
  const candidates = scoredActiveJobs
    .filter((j) => {
      if (j.is_expired) return false;
      const age = j.age_days;
      if (age !== null && age > 60) return false;
      if (!isUkHeroLocation(j.location)) return false;
      return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(String(j.apply_url || '').trim());
    })
    .map((j) => {
      let rank = Number(j.match?.score || 0);
      if (j.visa_signal === 'Likely Sponsors') rank += 18;
      else if (j.visa_signal === 'Visa Friendly / Student OK') rank += 12;
      else if (j.visa_signal === 'No Sponsorship') rank -= 30;
      if (j.closing_soon) rank += 20;
      if (j.age_days !== null && j.age_days < 4) rank += 14;
      else if (j.age_days !== null && j.age_days < 14) rank += 6;
      return { ...j, _heroRank: rank };
    })
    .sort((a, b) => b._heroRank - a._heroRank);

  const picked = [];
  const seenCompanies = new Set();
  for (const job of candidates) {
    const compKey = String(job.company || '').trim().toLowerCase();
    if (!seenCompanies.has(compKey)) {
      seenCompanies.add(compKey);
      picked.push(job);
      if (picked.length >= maxCount) break;
    }
  }
  if (picked.length < Math.min(3, candidates.length)) {
    const pickedIds = new Set(picked.map((p) => p.id));
    for (const job of candidates) {
      if (pickedIds.has(job.id)) continue;
      picked.push(job);
      pickedIds.add(job.id);
      if (picked.length >= Math.min(3, maxCount)) break;
    }
  }
  return picked.map(({ _heroRank, ...rest }) => rest);
}

export function createRequestHandler({ dbPath, linkFetcher = fetch, contactFetcher = fetch, contactEnv = process.env, verifyAdminToken = null } = {}) {
  const db = initDb(dbPath);

  // Keep starter roles up to date on startup without disturbing user applications or synced/custom jobs
  const insertSeed = db.prepare(`
    INSERT INTO jobs (
      id, external_id, source, title, company, location, country, work_mode,
      role_category, level, visa_signal, visa_notes, salary, apply_url,
      description, tags_json, posted_at, closing_date, is_custom
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(id) DO UPDATE SET
      location = excluded.location,
      salary = excluded.salary,
      description = excluded.description,
      tags_json = excluded.tags_json,
      posted_at = excluded.posted_at,
      is_expired = 0,
      expiration_reason = ''
  `);
  for (const j of getSeedFallbackJobs().filter((item) => !item.is_expired)) {
    insertSeed.run(
      j.id, j.external_id, j.source, j.title, j.company, j.location, j.country,
      j.work_mode, j.role_category, j.level, j.visa_signal, j.visa_notes,
      j.salary, j.apply_url, j.description, JSON.stringify(j.tags), j.posted_at,
      j.closing_date || ''
    );
  }
  deduplicateJobsInDb(db);

  const resolveRequestUrl = (req) => {
    const base = `http://${req.headers?.host || 'localhost'}`;
    const urlObj = new URL(req.url || '/', base);
    let pathname = urlObj.pathname;

    if (pathname === '/api/index.js' || pathname === '/api/index' || pathname === '/api') {
      const rawRewritten =
        urlObj.searchParams.get('__path') ??
        (typeof req.query?.__path === 'string' ? req.query.__path : '');
      if (rawRewritten) {
        const cleaned = String(rawRewritten).replace(/^\/+/, '');
        pathname = cleaned.startsWith('api/') ? `/${cleaned}` : `/api/${cleaned}`;
        urlObj.searchParams.delete('__path');
      } else {
        const origHeader =
          req.headers?.['x-vercel-original-url'] ||
          req.headers?.['x-forwarded-uri'] ||
          req.headers?.['x-invoke-path'] ||
          '';
        if (origHeader) {
          const origUrl = new URL(String(origHeader), base);
          pathname = origUrl.pathname;
          for (const [k, v] of origUrl.searchParams.entries()) {
            if (!urlObj.searchParams.has(k)) urlObj.searchParams.set(k, v);
          }
        }
      }
    }

    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }

    return { urlObj, pathname };
  };

  const lastSyncByIp = new Map();
  const analyticsRateByIp = new Map();

  async function requireAdminRequest(req) {
    const authHeader = String(req.headers?.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return { ok: false, status: 401, error: 'Sign in required' };
    }
    try {
      const claims = verifyAdminToken
        ? await verifyAdminToken(match[1].trim())
        : await verifyFirebaseIdTokenDefault(match[1].trim());
      if (!claims || !claims.sub) {
        return { ok: false, status: 401, error: 'Invalid authentication token' };
      }
      if (claims.email_verified !== true || String(claims.email || '').toLowerCase() !== ADMIN_EMAIL) {
        return { ok: false, status: 403, error: 'Admin access required' };
      }
      return { ok: true, claims };
    } catch {
      return { ok: false, status: 401, error: 'Authentication verification failed' };
    }
  }

  const handleRequest = async (req, res) => {
    const { urlObj, pathname } = resolveRequestUrl(req);

    try {
      // --- Firebase Public Web Config ---
      if ((pathname === '/firebase-applet-config.json' || pathname === '/api/firebase-applet-config.json') && req.method === 'GET') {
        if (!fs.existsSync(FIREBASE_CONFIG_PATH)) {
          return sendJson(res, 404, { error: 'Firebase config not provisioned' });
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=60'
        });
        return fs.createReadStream(FIREBASE_CONFIG_PATH).pipe(res);
      }

      // --- API Routes ---
      if (pathname === '/api/health' && req.method === 'GET') {
        const counts = {
          jobs: db.prepare('SELECT COUNT(*) AS c FROM jobs').get().c,
          applications: db.prepare('SELECT COUNT(*) AS c FROM applications').get().c,
          boards: db.prepare('SELECT COUNT(*) AS c FROM ats_boards WHERE enabled = 1').get().c
        };
        const settings = getSettings(db);
        return sendJson(res, 200, {
          ok: true,
          counts,
          supportCoffeeUrl: sanitizeHttpUrl(settings.coffee_url || '')
        });
      }

      if (pathname === '/api/support-config' && req.method === 'GET') {
        const settings = getSettings(db);
        return sendJson(res, 200, {
          coffee_url: sanitizeHttpUrl(settings.coffee_url || ''),
          ga_measurement_id: sanitizeGaMeasurementId(settings.ga_measurement_id || '')
        });
      }

      if (pathname === '/api/analytics/event' && req.method === 'POST') {
        const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
        const clientIp = forwarded || req.socket?.remoteAddress || 'global';
        const now = Date.now();
        const bucket = analyticsRateByIp.get(clientIp);
        if (bucket && now - bucket.windowStart < 60_000) {
          if (bucket.count >= 90) {
            return sendJson(res, 429, { error: 'Too many analytics events' });
          }
          bucket.count += 1;
        } else {
          analyticsRateByIp.set(clientIp, { windowStart: now, count: 1 });
        }

        const body = await readBody(req);
        const eventType = String(body.event_type || '').trim();
        const ok = recordAnalyticsEvent(db, {
          eventType,
          isUnique: Boolean(body.is_unique),
          source: String(body.source || 'direct')
        });
        if (!ok) {
          return sendJson(res, 400, { error: 'Unsupported analytics event_type' });
        }
        return sendJson(res, 202, { ok: true });
      }

      if (pathname === '/api/analytics/summary' && req.method === 'GET') {
        const authCheck = await requireAdminRequest(req);
        if (!authCheck.ok) {
          return sendJson(res, authCheck.status, { error: authCheck.error });
        }
        return sendJson(res, 200, getAnalyticsSummary(db));
      }

      if (pathname === '/api/contacts/status' && req.method === 'GET') {
        return sendJson(res, 200, getContactProviderStatus(contactEnv));
      }

      if (pathname === '/api/contacts/lookup' && req.method === 'POST') {
        const body = await readBody(req);
        const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
        const clientKey = forwarded || req.socket?.remoteAddress || 'global';
        try {
          const result = await lookupCompanyContacts(
            {
              company: body.company || '',
              domain: body.domain || '',
              role_title: body.role_title || '',
              role_category: body.role_category || ''
            },
            { env: contactEnv, fetchImpl: contactFetcher, clientKey }
          );
          return sendJson(res, 200, result);
        } catch (err) {
          const code = Number(err.statusCode) || 500;
          return sendJson(res, code, { error: err.message || 'Contact lookup failed' });
        }
      }

      if (pathname === '/api/profile' && req.method === 'GET') {
        return sendJson(res, 200, getProfile(db));
      }

      if (pathname === '/api/profile' && req.method === 'PUT') {
        const body = await readBody(req);
        return sendJson(res, 200, updateProfile(db, body));
      }

      if (pathname === '/api/profile/parse-cv' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          const parsed = await parseCvContent({
            fileName: body.fileName || '',
            base64Data: body.base64Data || '',
            text: body.text || ''
          });
          return sendJson(res, 200, parsed);
        } catch (err) {
          return sendJson(res, 400, { error: err.message || 'Failed to parse resume file.' });
        }
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        const s = getSettings(db);
        // Mask secret keys when returning to UI, while indicating presence
        return sendJson(res, 200, {
          ...s,
          coffee_url: sanitizeHttpUrl(s.coffee_url || ''),
          ga_measurement_id: sanitizeGaMeasurementId(s.ga_measurement_id || ''),
          ai_api_key_set: Boolean(s.ai_api_key),
          ai_api_key: '',
          adzuna_app_key_set: Boolean(s.adzuna_app_key),
          adzuna_app_key: '',
          reed_api_key_set: Boolean(s.reed_api_key),
          reed_api_key: ''
        });
      }

      if (pathname === '/api/settings' && req.method === 'PUT') {
        const body = await readBody(req);
        const patch = {};
        for (const [k, v] of Object.entries(body)) {
          // Only overwrite secret fields if user typed a new non-empty value or explicitly cleared
          if (['ai_api_key', 'adzuna_app_key', 'reed_api_key'].includes(k)) {
            if (typeof v === 'string' && v.trim() !== '') patch[k] = v;
          } else if (k === 'coffee_url') {
            const rawCoffee = String(v ?? '').trim();
            if (!rawCoffee) {
              patch.coffee_url = '';
            } else {
              const cleanCoffee = sanitizeHttpUrl(rawCoffee);
              if (!cleanCoffee) {
                return sendJson(res, 400, { error: 'Support URL must start with http:// or https://' });
              }
              patch.coffee_url = cleanCoffee;
            }
          } else if (k === 'ga_measurement_id') {
            const rawGa = String(v ?? '').trim();
            if (!rawGa) {
              patch.ga_measurement_id = '';
            } else {
              const cleanGa = sanitizeGaMeasurementId(rawGa);
              if (!cleanGa) {
                return sendJson(res, 400, { error: 'Google Analytics ID must look like G-XXXXXXXXXX' });
              }
              patch.ga_measurement_id = cleanGa;
            }
          } else if (k === 'analytics_boot_id') {
            continue;
          } else if (typeof v === 'string') {
            patch[k] = v;
          }
        }
        updateSettings(db, patch);
        const s = getSettings(db);
        return sendJson(res, 200, {
          ...s,
          coffee_url: sanitizeHttpUrl(s.coffee_url || ''),
          ga_measurement_id: sanitizeGaMeasurementId(s.ga_measurement_id || ''),
          ai_api_key_set: Boolean(s.ai_api_key),
          ai_api_key: '',
          adzuna_app_key_set: Boolean(s.adzuna_app_key),
          adzuna_app_key: '',
          reed_api_key_set: Boolean(s.reed_api_key),
          reed_api_key: ''
        });
      }

      if (pathname === '/api/boards' && req.method === 'GET') {
        const rows = db.prepare('SELECT * FROM ats_boards ORDER BY company_name ASC').all();
        return sendJson(res, 200, rows);
      }

      if (pathname === '/api/boards' && req.method === 'POST') {
        const body = await readBody(req);
        const provider = String(body.provider || '').trim().toLowerCase();
        const slug = String(body.slug || body.board_slug || '').trim().toLowerCase();
        const companyName = String(body.company_name || body.company || '').trim();
        const sponsorsUk = String(body.sponsors_uk || body.uk_sponsor_hint || 'unknown').trim().toLowerCase();
        if (!provider || !slug || !companyName) {
          return sendJson(res, 400, { error: 'provider, slug, and company_name are required' });
        }
        db.prepare(`
          INSERT OR REPLACE INTO ats_boards (provider, slug, company_name, category, sponsors_uk, enabled)
          VALUES (?, ?, ?, ?, ?, 1)
        `).run(
          provider,
          slug,
          companyName,
          body.category || 'General',
          sponsorsUk
        );
        return sendJson(res, 201, db.prepare('SELECT * FROM ats_boards ORDER BY company_name ASC').all());
      }

      if (pathname.startsWith('/api/boards/') && req.method === 'DELETE') {
        const id = Number(pathname.split('/').pop());
        db.prepare('DELETE FROM ats_boards WHERE id = ?').run(id);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname.startsWith('/api/boards/') && req.method === 'PATCH') {
        const id = Number(pathname.split('/').pop());
        const body = await readBody(req);
        db.prepare('UPDATE ats_boards SET enabled = ? WHERE id = ?').run(body.enabled ? 1 : 0, id);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/jobs/sync' && req.method === 'POST') {
        const body = await readBody(req);
        const clientIp = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
        const now = Date.now();
        const lastTs = lastSyncByIp.get(clientIp) || 0;
        const cooldownMs = 4000;
        if (process.env.NODE_ENV !== 'test' && !body.auto && now - lastTs < cooldownMs) {
          const waitSec = Math.ceil((cooldownMs - (now - lastTs)) / 1000);
          return sendJson(res, 429, { error: `Live sync recently ran. Please wait ${waitSec}s before syncing again.` });
        }
        lastSyncByIp.set(clientIp, now);
        const settings = getSettings(db);
        const result = await syncLiveSources(db, settings, body);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/jobs/custom' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body.title || !body.company) {
          return sendJson(res, 400, { error: 'Job title and company are required' });
        }
        try {
          const job = insertCustomJob(db, body);
          return sendJson(res, 201, job);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message });
        }
      }

      if (pathname === '/api/jobs/revalidate' && req.method === 'POST') {
        const body = await readBody(req);
        const linkReport = await revalidateJobLinks(db, { limit: Number(body.limit) || 40, fetchImpl: linkFetcher });
        let syncReport = null;
        if (body.sync) {
          const settings = getSettings(db);
          syncReport = await syncLiveSources(db, settings, body);
        }
        return sendJson(res, 200, { ...linkReport, syncReport });
      }

      if (pathname === '/api/jobs/check-url' && req.method === 'POST') {
        const body = await readBody(req);
        const jobRow = body.job_id ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(body.job_id) : null;
        const targetUrl = body.url || jobRow?.apply_url || '';
        const check = await validateApplyUrl(targetUrl, linkFetcher);
        if (check.expired && jobRow) {
          db.prepare("UPDATE jobs SET is_expired = 1, expiration_reason = ?, url_checked_at = datetime('now') WHERE id = ?")
            .run(check.reason || 'Apply URL returned 404/410', jobRow.id);
        } else if (jobRow) {
          db.prepare("UPDATE jobs SET url_checked_at = datetime('now') WHERE id = ?").run(jobRow.id);
        }
        return sendJson(res, 200, check);
      }

      if (pathname === '/api/jobs' && req.method === 'GET') {
        const query = (urlObj.searchParams.get('q') || '').trim();
        const section = (urlObj.searchParams.get('section') || 'all').trim().toLowerCase();
        const roleCategory = (urlObj.searchParams.get('category') || '').trim();
        const level = (urlObj.searchParams.get('level') || '').trim();
        const visaType = (urlObj.searchParams.get('visaType') || '').trim();
        const location = (urlObj.searchParams.get('location') || '').trim();
        const workMode = (urlObj.searchParams.get('workMode') || '').trim();
        const exclude = (urlObj.searchParams.get('exclude') || '').trim();
        const minScore = Number(urlObj.searchParams.get('minScore') || 0);
        const guestMode = urlObj.searchParams.get('guest') === '1' || urlObj.searchParams.get('guest') === 'true';
        const profileSkillsRaw = (urlObj.searchParams.get('profileSkills') || '').trim();
        const profileVisaRaw = (urlObj.searchParams.get('profileVisa') || '').trim();

        const useStatelessProfile = guestMode || Boolean(profileSkillsRaw) || Boolean(profileVisaRaw);
        const profile = useStatelessProfile
          ? {
              skills: profileSkillsRaw
                ? profileSkillsRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 60)
                : [],
              visa_status: profileVisaRaw || 'Need Skilled Worker Visa Sponsorship',
              preferences: {
                preferred_locations: ['London', 'UK', 'Remote'],
                excluded_keywords: []
              }
            }
          : getProfile(db);

        const rows = db.prepare('SELECT * FROM jobs ORDER BY fetched_at DESC').all().map(hydrateJobRow);
        const appRows = useStatelessProfile
          ? []
          : db.prepare('SELECT job_id, status FROM applications').all();
        const appStatusMap = new Map(appRows.map((a) => [a.job_id, a.status]));
        const markExpiredStmt = db.prepare('UPDATE jobs SET is_expired = 1, expiration_reason = ? WHERE id = ?');

        const activeRows = [];
        for (const job of rows) {
          const effectivePostedAt = job.posted_at || String(job.fetched_at || '').slice(0, 10);
          const exp = evaluateJobExpiration({
            title: job.title,
            description: job.description,
            closingDate: job.closing_date,
            postedAt: effectivePostedAt,
            isExpired: Boolean(job.is_expired),
            expirationReason: job.expiration_reason
          });
          if (exp.is_expired) {
            if (!job.is_expired) markExpiredStmt.run(exp.reason || 'Expired', job.id);
            continue;
          }
          activeRows.push({
            ...job,
            posted_at: effectivePostedAt,
            closing_date: exp.closing_date || job.closing_date,
            closing_soon: exp.closing_soon,
            days_until_closing: exp.days_until_closing,
            age_days: getJobAgeDays(effectivePostedAt),
            is_expired: 0
          });
        }

        const scoredAllActive = dedupeJobList(
          activeRows
            .map((job) => ({
              ...job,
              match: scoreJob(job, profile),
              application_status: appStatusMap.get(job.id) || null
            }))
            .sort((a, b) => {
              const scoreDiff = b.match.score - a.match.score;
              if (scoreDiff !== 0) return scoreDiff;
              const ukDiff = Number(isUkHeroLocation(b.location)) - Number(isUkHeroLocation(a.location));
              if (ukDiff !== 0) return ukDiff;
              return String(b.posted_at || '').localeCompare(String(a.posted_at || ''));
            }),
          { mode: 'company_title' }
        );

        const heroJobs = buildHeroJobs(scoredAllActive, 3);

        const baseFiltered = dedupeJobList(
          activeRows
            .filter((job) => {
              if (query) {
                const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
                const hay = `${job.title} ${job.company} ${job.description} ${job.tags.join(' ')} ${job.role_category}`.toLowerCase();
                if (!terms.every((t) => hay.includes(t))) return false;
              }
              if (roleCategory && roleCategory !== 'All' && job.role_category !== roleCategory) {
                return false;
              }
              if (level && level !== 'All' && job.level !== level) {
                return false;
              }
              if (workMode && workMode !== 'All' && job.work_mode !== workMode) {
                return false;
              }
              if (location) {
                const locTerms = location.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
                const hay = `${job.location} ${job.country} ${job.work_mode}`.toLowerCase();
                if (!locTerms.some((t) => hay.includes(t))) return false;
              }
              if (visaType && visaType !== 'Any') {
                if (visaType === 'Likely Sponsors' && job.visa_signal !== 'Likely Sponsors' && job.visa_signal !== 'Visa Friendly / Student OK') {
                  return false;
                }
                if (visaType === 'Skilled Worker / Work Visa' && job.visa_signal !== 'Likely Sponsors') {
                  return false;
                }
                if (visaType === 'Student / Intern Friendly' && job.visa_signal !== 'Visa Friendly / Student OK' && job.visa_signal !== 'Likely Sponsors') {
                  return false;
                }
                if (visaType === 'Exclude No Sponsorship' && job.visa_signal === 'No Sponsorship') {
                  return false;
                }
              }
              if (exclude) {
                const exList = exclude.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
                const titleLower = job.title.toLowerCase();
                if (exList.some((ex) => titleLower.includes(ex))) return false;
              }
              return true;
            })
            .map((job) => {
              const match = scoreJob(job, profile, { query, location, visaType, exclude });
              return {
                ...job,
                match,
                application_status: appStatusMap.get(job.id) || null
              };
            })
            .filter((job) => job.match.score >= minScore)
            .sort((a, b) => {
              const scoreDiff = b.match.score - a.match.score;
              if (scoreDiff !== 0) return scoreDiff;
              const ukDiff = Number(isUkHeroLocation(b.location)) - Number(isUkHeroLocation(a.location));
              if (ukDiff !== 0) return ukDiff;
              return String(b.posted_at || '').localeCompare(String(a.posted_at || ''));
            }),
          { mode: 'company_title' }
        );

        const isGraduate = (j) => j.level === 'Graduate' || j.level === 'Junior / Entry';
        const isSponsored = (j) => j.visa_signal === 'Likely Sponsors' || j.visa_signal === 'Visa Friendly / Student OK';
        const isInternship = (j) => j.level === 'Internship' || j.level === 'Industrial Placement';

        const categoryCounts = {
          all: baseFiltered.length,
          graduate: baseFiltered.filter(isGraduate).length,
          sponsored: baseFiltered.filter(isSponsored).length,
          internships: baseFiltered.filter(isInternship).length,
          summerInternships: baseFiltered.filter((j) => j.internship_type === 'Summer Internship').length,
          otherInternships: baseFiltered.filter((j) => j.internship_type === 'Internship').length
        };

        const ukCities = ['London', 'Manchester', 'Birmingham', 'Edinburgh', 'Leeds', 'Bristol', 'Cambridge', 'Glasgow'];
        const cityCounts = {};
        for (const city of ukCities) {
          const lc = city.toLowerCase();
          cityCounts[city] = baseFiltered.filter((j) => `${j.location} ${j.country}`.toLowerCase().includes(lc)).length;
        }
        const stats = {
          totalRoles: baseFiltered.length,
          sponsoredRoles: categoryCounts.sponsored,
          companies: new Set(baseFiltered.map((j) => j.company.trim().toLowerCase()).filter(Boolean)).size
        };

        const filtered = baseFiltered.filter((job) => {
          if (section === 'graduate') return isGraduate(job);
          if (section === 'sponsored') return isSponsored(job);
          if (section === 'internships') return isInternship(job);
          return true;
        });

        return sendJson(res, 200, { total: filtered.length, categoryCounts, stats, cityCounts, heroJobs, jobs: filtered });
      }

      if (pathname === '/api/applications/prepare' && req.method === 'POST') {
        const body = await readBody(req);
        const jobRow = body.job_id ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(body.job_id) : null;
        const job = jobRow
          ? hydrateJobRow(jobRow)
          : (body.job && typeof body.job === 'object' ? hydrateStatelessJob(body.job) : null);
        if (!job) return sendJson(res, 404, { error: 'Job not found' });

        const profile = body.profile && typeof body.profile === 'object'
          ? normalizeStatelessProfile(body.profile)
          : getProfile(db);
        const settings = getSettings(db);
        const pkg = await buildApplicationPackage(profile, job, settings, body.use_ai !== false);

        if (body.stateless === true) {
          return sendJson(res, 200, {
            application: {
              job_id: job.id,
              status: body.status || 'Ready to Apply',
              tailored_cv_html: pkg.cvHtml,
              cover_letter: pkg.coverLetter,
              screening_answers: pkg.screeningAnswers,
              notes: body.notes || '',
              deadline: body.deadline || '',
              applied_at: body.applied_at || ''
            },
            job,
            match: pkg.match,
            interviewPrep: pkg.interviewPrep,
            aiStatus: pkg.aiStatus
          });
        }

        db.prepare(`
          INSERT INTO applications (job_id, status, tailored_cv_html, cover_letter, screening_answers_json, updated_at)
          VALUES (?, 'Ready to Apply', ?, ?, ?, datetime('now'))
          ON CONFLICT(job_id) DO UPDATE SET
            tailored_cv_html = excluded.tailored_cv_html,
            cover_letter = excluded.cover_letter,
            screening_answers_json = excluded.screening_answers_json,
            status = CASE WHEN applications.status = 'Saved' THEN 'Ready to Apply' ELSE applications.status END,
            updated_at = datetime('now')
        `).run(job.id, pkg.cvHtml, pkg.coverLetter, JSON.stringify(pkg.screeningAnswers));

        const appRow = db.prepare('SELECT * FROM applications WHERE job_id = ?').get(job.id);
        return sendJson(res, 200, {
          application: {
            ...appRow,
            screening_answers: safeParse(appRow.screening_answers_json, [])
          },
          job,
          match: pkg.match,
          interviewPrep: pkg.interviewPrep,
          aiStatus: pkg.aiStatus
        });
      }

      if (pathname === '/api/applications' && req.method === 'GET') {
        const rows = db.prepare(`
          SELECT a.*, j.title, j.company, j.location, j.level, j.role_category,
                 j.visa_signal, j.apply_url, j.source, j.closing_date, j.posted_at,
                 j.fetched_at, j.description, j.is_expired, j.expiration_reason
          FROM applications a
          JOIN jobs j ON j.id = a.job_id
          ORDER BY a.updated_at DESC
        `).all();
        return sendJson(
          res,
          200,
          rows.map((r) => {
            const exp = evaluateJobExpiration({
              title: r.title,
              description: r.description,
              closingDate: r.closing_date,
              postedAt: r.posted_at || String(r.fetched_at || '').slice(0, 10),
              isExpired: Boolean(r.is_expired),
              expirationReason: r.expiration_reason
            });
            const { description, ...rest } = r;
            return {
              ...rest,
              closing_date: exp.closing_date || r.closing_date,
              job_is_expired: exp.is_expired,
              job_expiration_reason: exp.reason,
              screening_answers: safeParse(r.screening_answers_json, [])
            };
          })
        );
      }

      if (pathname === '/api/applications' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body.job_id) return sendJson(res, 400, { error: 'job_id is required' });
        const existingApp = db.prepare('SELECT * FROM applications WHERE job_id = ?').get(body.job_id);
        const status = body.status || existingApp?.status || 'Saved';
        const appliedAt = status === 'Applied'
          ? (body.applied_at || existingApp?.applied_at || new Date().toISOString().slice(0, 10))
          : (body.applied_at ?? existingApp?.applied_at ?? '');
        const notes = body.notes !== undefined ? body.notes : (existingApp?.notes || '');
        const deadline = body.deadline !== undefined ? body.deadline : (existingApp?.deadline || '');

        db.prepare(`
          INSERT INTO applications (
            job_id, status, tailored_cv_html, cover_letter, screening_answers_json,
            notes, deadline, applied_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(job_id) DO UPDATE SET
            status = excluded.status,
            tailored_cv_html = COALESCE(NULLIF(excluded.tailored_cv_html, ''), applications.tailored_cv_html),
            cover_letter = COALESCE(NULLIF(excluded.cover_letter, ''), applications.cover_letter),
            screening_answers_json = COALESCE(NULLIF(excluded.screening_answers_json, '[]'), applications.screening_answers_json),
            notes = excluded.notes,
            deadline = excluded.deadline,
            applied_at = CASE WHEN excluded.applied_at != '' THEN excluded.applied_at ELSE applications.applied_at END,
            updated_at = datetime('now')
        `).run(
          body.job_id,
          status,
          body.tailored_cv_html || '',
          body.cover_letter || '',
          JSON.stringify(body.screening_answers || []),
          notes,
          deadline,
          appliedAt
        );
        const saved = db.prepare('SELECT * FROM applications WHERE job_id = ?').get(body.job_id);
        return sendJson(res, 200, {
          ...saved,
          screening_answers: safeParse(saved.screening_answers_json, [])
        });
      }

      if (pathname === '/api/applications/export.csv' && req.method === 'GET') {
        const rows = db.prepare(`
          SELECT a.status, j.company, j.title, j.location, j.level, j.role_category,
                 j.visa_signal, a.deadline, a.applied_at, j.apply_url, a.notes
          FROM applications a
          JOIN jobs j ON j.id = a.job_id
          ORDER BY a.updated_at DESC
        `).all();
        const headers = ['Status', 'Company', 'Title', 'Location', 'Level', 'Category', 'Visa Signal', 'Deadline', 'Applied At', 'Apply URL', 'Notes'];
        const csvLines = [
          headers.join(','),
          ...rows.map((r) =>
            [r.status, r.company, r.title, r.location, r.level, r.role_category, r.visa_signal, r.deadline, r.applied_at, r.apply_url, r.notes]
              .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
              .join(',')
          )
        ];
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="dreamjob-applications.csv"'
        });
        return res.end(csvLines.join('\n'));
      }

      if (pathname.startsWith('/api/applications/') && req.method === 'DELETE') {
        const jobId = pathname.split('/').pop();
        db.prepare('DELETE FROM applications WHERE job_id = ?').run(jobId);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: `API route not found: ${pathname}` });
      }

      // --- Static Frontend ---
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const fullPath = path.resolve(PUBLIC_DIR, `.${safePath}`);
      const withinPublic = fullPath === PUBLIC_DIR || fullPath.startsWith(PUBLIC_DIR + path.sep);
      if (!withinPublic || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  };

  const runMaintenanceCycle = async (withSync = false) => {
    try {
      await revalidateJobLinks(db, { limit: 40, fetchImpl: linkFetcher });
      if (withSync) {
        const settings = getSettings(db);
        await syncLiveSources(db, settings, {
          sources: ['boards', 'arbeitnow', 'remotive', 'github_uk'],
          location: 'London'
        });
      }
    } catch (err) {
      console.error('Scheduled job validation error:', err.message);
    }
  };

  handleRequest.db = db;
  handleRequest.runMaintenanceCycle = runMaintenanceCycle;
  return handleRequest;
}

export function createAppServer({ dbPath, port = Number(process.env.PORT) || 3000, host = process.env.HOST || '0.0.0.0', linkFetcher = fetch, contactFetcher = fetch, contactEnv = process.env, verifyAdminToken = null } = {}) {
  const handleRequest = createRequestHandler({ dbPath, linkFetcher, contactFetcher, contactEnv, verifyAdminToken });
  const server = http.createServer(handleRequest);
  let maintenanceTimer = null;

  server.db = handleRequest.db;
  server.runMaintenanceCycle = handleRequest.runMaintenanceCycle;
  server.start = () =>
    new Promise((resolve) => {
      server.listen(port, host, () => {
        const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
        maintenanceTimer = setInterval(() => {
          handleRequest.runMaintenanceCycle(true);
        }, SIX_HOURS_MS);
        maintenanceTimer.unref();

        // Populate live UK job boards immediately on boot in production/dev (skip in ephemeral port:0 unit tests)
        if (port !== 0 && process.env.NODE_ENV !== 'test') {
          const activeCount = handleRequest.db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE is_expired = 0').get().c;
          if (activeCount <= 12) {
            const settings = getSettings(handleRequest.db);
            syncLiveSources(handleRequest.db, settings, {
              sources: ['boards', 'arbeitnow', 'remotive', 'github_uk'],
              location: 'London'
            })
              .then((res) => {
                console.log(`DreamJob startup sync loaded ${res.totalUpserted} live roles`);
              })
              .catch((err) => {
                console.error('DreamJob startup sync failed:', err.message);
              });
          }
        }
        resolve(server);
      });
    });

  server.on('close', () => {
    if (maintenanceTimer) {
      clearInterval(maintenanceTimer);
      maintenanceTimer = null;
    }
  });

  return server;
}

let cachedServerlessHandler = null;
export default async function handler(req, res) {
  if (!cachedServerlessHandler) {
    cachedServerlessHandler = createRequestHandler();
  }
  return cachedServerlessHandler(req, res);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const app = createAppServer({ port, host });
  app.start().then(() => {
    console.log(`DreamJob running at http://${host}:${port}`);
  });
}
