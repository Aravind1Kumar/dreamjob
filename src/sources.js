import crypto from 'node:crypto';
import {
  stripHtml,
  inferLevel,
  inferRoleCategory,
  inferWorkMode,
  inferCountry,
  detectVisaSignal,
  evaluateJobExpiration,
  parseDateToIso
} from './matcher.js';

const FETCH_TIMEOUT_MS = 10000;

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'DreamJob/1.0',
      Accept: 'application/json',
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'User-Agent': 'DreamJob/1.0' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

const TRACKING_PARAM_RE = /^(?:utm_.*|ref|referrer|source|src|fbclid|gclid|mc_cid|mc_eid|trk|gh_src)$/i;

export function normalizeDedupText(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeApplyUrl(rawUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed === '#') return '';
  try {
    const u = new URL(trimmed);
    const keptParams = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (!TRACKING_PARAM_RE.test(k)) keptParams.push([k.toLowerCase(), v]);
    }
    keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const qs = keptParams.length ? `?${new URLSearchParams(keptParams).toString()}` : '';
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.protocol.toLowerCase()}//${u.hostname.toLowerCase()}${cleanPath}${qs}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

function rankJobForDedup(job, trackedIds = new Set()) {
  let score = 0;
  if (trackedIds.has(job.id) || job.application_status) score += 10000;
  if (job.is_custom) score += 2000;
  if (job.source && job.source !== 'Starter Feed') score += 500;
  if (job.match?.score) score += Number(job.match.score) * 10;
  if (/\b(united kingdom|uk|london|manchester|birmingham|edinburgh|glasgow|bristol|cambridge|oxford|leeds)\b/i.test(job.location || '')) {
    score += 120;
  }
  if (job.posted_at) score += 40;
  score += Math.min(200, Math.floor(String(job.description || '').length / 25));
  return score;
}

/**
 * Deduplicate an array of jobs either strictly (apply_url OR company+title+location)
 * or by role identity (apply_url OR company+title) while preserving the highest-ranked posting.
 */
export function dedupeJobList(jobs = [], { mode = 'strict', trackedIds = new Set() } = {}) {
  const seenUrls = new Set();
  const seenKeys = new Set();
  const result = [];

  for (const job of jobs) {
    const urlKey = normalizeApplyUrl(job.apply_url);
    const companyKey = normalizeDedupText(job.company);
    const titleKey = normalizeDedupText(job.title);
    const locKey = normalizeDedupText(job.location);
    const roleKey =
      mode === 'company_title'
        ? `${companyKey}|${titleKey}`
        : `${companyKey}|${titleKey}|${locKey}`;

    const isTracked = trackedIds.has(job.id) || Boolean(job.application_status);
    if (!isTracked) {
      if (urlKey && seenUrls.has(urlKey)) continue;
      if (companyKey && titleKey && seenKeys.has(roleKey)) continue;
    }

    if (urlKey) seenUrls.add(urlKey);
    if (companyKey && titleKey) seenKeys.add(roleKey);
    result.push(job);
  }
  return result;
}

/**
 * Remove duplicate untracked job rows from SQLite (matching normalized apply_url or company+title+location).
 * Never deletes jobs referenced by user applications.
 */
export function deduplicateJobsInDb(db) {
  const rows = db.prepare('SELECT * FROM jobs WHERE is_expired = 0').all();
  const trackedIds = new Set(db.prepare('SELECT job_id FROM applications').all().map((a) => a.job_id));

  // Sort highest-quality rows first so we always retain the best copy
  const ranked = [...rows].sort((a, b) => {
    const diff = rankJobForDedup(b, trackedIds) - rankJobForDedup(a, trackedIds);
    if (diff !== 0) return diff;
    return String(b.posted_at || b.fetched_at || '').localeCompare(String(a.posted_at || a.fetched_at || ''));
  });

  const kept = dedupeJobList(ranked, { mode: 'strict', trackedIds });
  const keptIds = new Set(kept.map((j) => j.id));
  const deleteStmt = db.prepare(`
    DELETE FROM jobs
    WHERE id = ?
      AND id NOT IN (SELECT job_id FROM applications)
  `);

  let removed = 0;
  for (const row of rows) {
    if (!keptIds.has(row.id) && !trackedIds.has(row.id)) {
      const info = deleteStmt.run(row.id);
      removed += Number(info.changes || 0);
    }
  }
  return { removed };
}

function makeJobId(source, externalId, title, company) {
  const raw = `${source}:${externalId || `${company}-${title}`}`;
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

function buildNormalizedJob({
  externalId,
  source,
  title,
  company,
  location,
  description = '',
  applyUrl,
  tags = [],
  postedAt = '',
  salary = '',
  boardSponsorsUk = 'unknown',
  apiVisaFlag = null,
  explicitLevel = '',
  explicitCategory = '',
  explicitClosingDate = ''
}) {
  const cleanDesc = stripHtml(description);
  const level = explicitLevel || inferLevel(title, cleanDesc);
  const role_category = explicitCategory || inferRoleCategory(title, tags, cleanDesc);
  const work_mode = inferWorkMode(location, title, cleanDesc);
  const country = inferCountry(location);
  const { visa_signal, visa_notes } = detectVisaSignal({
    company,
    description: cleanDesc,
    boardSponsorsUk,
    apiVisaFlag,
    level
  });
  const expiration = evaluateJobExpiration({
    title,
    description: cleanDesc,
    closingDate: explicitClosingDate,
    postedAt
  });

  return {
    id: makeJobId(source, externalId, title, company),
    external_id: String(externalId || ''),
    source,
    title: title.trim(),
    company: company.trim(),
    location: (location || 'Remote / Unspecified').trim(),
    country,
    work_mode,
    role_category,
    level,
    visa_signal,
    visa_notes,
    salary: salary || '',
    apply_url: applyUrl,
    description: cleanDesc.slice(0, 5000),
    tags,
    posted_at: postedAt || '',
    closing_date: expiration.closing_date,
    is_expired: expiration.is_expired,
    expiration_reason: expiration.reason
  };
}

/**
 * Fetch open jobs from a Greenhouse public board.
 */
async function fetchGreenhouseBoard(board) {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs?content=true`;
  const data = await fetchJson(url);
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  return jobs.map((j) =>
    buildNormalizedJob({
      externalId: j.id,
      source: `Greenhouse (${board.company_name})`,
      title: j.title || 'Untitled Role',
      company: board.company_name,
      location: j.location?.name || 'Multiple Locations',
      description: j.content || '',
      applyUrl: j.absolute_url,
      tags: (j.departments || []).map((d) => d.name).filter(Boolean),
      postedAt: j.updated_at ? j.updated_at.slice(0, 10) : '',
      boardSponsorsUk: board.sponsors_uk
    })
  );
}

/**
 * Fetch open jobs from a Lever public postings endpoint.
 */
async function fetchLeverBoard(board) {
  const url = `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
  const jobs = await fetchJson(url);
  if (!Array.isArray(jobs)) return [];
  return jobs.map((j) =>
    buildNormalizedJob({
      externalId: j.id,
      source: `Lever (${board.company_name})`,
      title: j.text || 'Untitled Role',
      company: board.company_name,
      location: j.categories?.location || 'Multiple Locations',
      description: `${j.descriptionPlain || j.description || ''} ${(j.lists || []).map((l) => `${l.text}: ${l.content}`).join(' ')}`,
      applyUrl: j.hostedUrl || j.applyUrl,
      tags: [j.categories?.team, j.categories?.department, j.categories?.commitment].filter(Boolean),
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString().slice(0, 10) : '',
      boardSponsorsUk: board.sponsors_uk
    })
  );
}

/**
 * Fetch live jobs from Arbeitnow (no API key required; includes visa_sponsorship flag).
 */
async function fetchArbeitnow() {
  const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api');
  const jobs = Array.isArray(data.data) ? data.data : [];
  return jobs.slice(0, 80).map((j) =>
    buildNormalizedJob({
      externalId: j.slug,
      source: 'Arbeitnow',
      title: j.title || 'Untitled Role',
      company: j.company_name || 'Company',
      location: j.remote ? `${j.location || 'Europe / UK'} (Remote)` : (j.location || 'Europe / UK'),
      description: j.description || '',
      applyUrl: j.url,
      tags: Array.isArray(j.tags) ? j.tags : [],
      postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString().slice(0, 10) : '',
      apiVisaFlag: Boolean(j.visa_sponsorship),
      explicitClosingDate: j.expiration ? String(j.expiration) : ''
    })
  );
}

/**
 * Fetch live remote jobs from Remotive across all disciplines (no API key required).
 */
async function fetchRemotive(query = '') {
  const qs = query ? `?search=${encodeURIComponent(query)}&limit=60` : '?limit=60';
  const data = await fetchJson(`https://remotive.com/api/remote-jobs${qs}`);
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  return jobs.map((j) =>
    buildNormalizedJob({
      externalId: j.id,
      source: 'Remotive',
      title: j.title || 'Untitled Role',
      company: j.company_name || 'Company',
      location: j.candidate_required_location || 'Remote / Worldwide',
      description: j.description || '',
      applyUrl: j.url,
      tags: [j.category, ...(Array.isArray(j.tags) ? j.tags : [])].filter(Boolean),
      postedAt: j.publication_date ? j.publication_date.slice(0, 10) : '',
      salary: j.salary || ''
    })
  );
}

const UK_TRACKER_LOC_RE = /\b(united kingdom|uk|england|scotland|wales|northern ireland|london|manchester|birmingham|edinburgh|glasgow|bristol|cambridge|oxford|leeds|brighton|belfast|sheffield|nottingham|newcastle|liverpool|cardiff|southampton|reading|guildford|bath|york|coventry|leicester|exeter|warwick|aberdeen|dundee|swansea|milton keynes|leatherhead|horsham|ely|slough|maidenhead|staines|woking|croydon)\b/i;
const NON_UK_TRACKER_LOC_RE = /(?:,\s*(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc|on|qc|bc|ab|ns|mb)\b)|\b(usa|united states|canada|australia|ontario|alabama|massachusetts|ohio|connecticut|new hampshire|pennsylvania)\b/i;

function parseRelativeAgeToIso(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  const dayMatch = s.match(/^(\d+)\s*d$/);
  if (dayMatch) return daysAgoIso(Number(dayMatch[1]));
  const hrMatch = s.match(/^(\d+)\s*h$/);
  if (hrMatch) return daysAgoIso(0);
  const moMatch = s.match(/^(\d+)\s*mo$/);
  if (moMatch) return daysAgoIso(Number(moMatch[1]) * 30);
  return parseDateToIso(s) || '';
}

function parseSimplifyHtmlTable(html, { sourceLabel, defaultLevel, tagLabel }) {
  const results = [];
  let lastCompany = '';
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    const cells = [];
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      cells.push(cellMatch[1]);
    }
    if (cells.length < 4) continue;

    let company = stripHtml(cells[0]).replace(/[↳↪🔥🛂🇺🇸🔒]/g, '').trim();
    if (!company && lastCompany) company = lastCompany;
    if (!company) continue;
    lastCompany = company;

    const rawTitle = stripHtml(cells[1]).replace(/[🔥🛂🇺🇸]/g, '').trim();
    const location = stripHtml(cells[2].replace(/<br\s*\/?>/gi, ', ')).replace(/\s*,\s*/g, ', ').trim();
    const linkCell = cells[3] || '';
    const ageCell = stripHtml(cells[4] || '');

    if (!rawTitle || !location || !UK_TRACKER_LOC_RE.test(location) || NON_UK_TRACKER_LOC_RE.test(location)) continue;
    if (/🔒|\bclosed\b/i.test(`${rawTitle} ${linkCell}`)) continue;

    const hrefs = [...linkCell.matchAll(/href="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
    // Prefer direct employer ATS link over wrapper link when both are present
    const directUrl = hrefs.find((u) => !/simplify\.jobs\/p\//i.test(u)) || hrefs[0] || '';
    if (!directUrl) continue;

    const postedAt = parseRelativeAgeToIso(ageCell);
    const level =
      defaultLevel === 'Internship'
        ? (/placement|year in industry/i.test(rawTitle) ? 'Industrial Placement' : 'Internship')
        : (/intern/i.test(rawTitle) ? 'Internship' : 'Graduate');

    results.push(
      buildNormalizedJob({
        externalId: `${tagLabel}-${company}-${rawTitle}-${location}`,
        source: sourceLabel,
        title: rawTitle,
        company,
        location,
        description: `Live UK ${defaultLevel.toLowerCase()} role sourced from ${sourceLabel}. Location: ${location}.${ageCell ? ` Listed ${ageCell} ago.` : ''} Apply directly on the employer portal and confirm visa sponsorship eligibility.`,
        applyUrl: directUrl,
        tags: ['UK Early Careers', tagLabel],
        postedAt,
        explicitLevel: level
      })
    );
  }
  return results;
}

/**
 * Fetch live UK Graduate & Internship roles from active GitHub early-career trackers.
 */
async function fetchGithubUkTracker() {
  const feeds = [
    {
      url: 'https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/README.md',
      sourceLabel: 'GitHub UK New Grad Tracker',
      defaultLevel: 'Graduate',
      tagLabel: 'New Grad'
    },
    {
      url: 'https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/README.md',
      sourceLabel: 'GitHub UK Internships Tracker',
      defaultLevel: 'Internship',
      tagLabel: 'Summer Internship'
    }
  ];

  const settled = await Promise.allSettled(
    feeds.map(async (feed) => {
      const content = await fetchText(feed.url);
      return parseSimplifyHtmlTable(content, feed);
    })
  );

  const combined = [];
  let succeeded = 0;
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      succeeded++;
      combined.push(...res.value);
    }
  }
  if (succeeded === 0) {
    throw new Error('Could not reach GitHub UK early-career trackers');
  }
  return combined.slice(0, 220);
}

/**
 * Optional Adzuna search (supports any role, location, and industry if user provides free API keys).
 */
async function fetchAdzuna(settings, { query = '', location = 'London', countryCode = 'gb' }) {
  if (!settings.adzuna_app_id || !settings.adzuna_app_key) return [];
  const params = new URLSearchParams({
    app_id: settings.adzuna_app_id,
    app_key: settings.adzuna_app_key,
    results_per_page: '30',
    what: query || 'graduate OR internship OR software OR analyst',
    where: location || 'UK'
  });
  const url = `https://api.adzuna.com/v1/api/jobs/${countryCode}/search/1?${params.toString()}`;
  const data = await fetchJson(url);
  const results = Array.isArray(data.results) ? data.results : [];
  return results.map((j) =>
    buildNormalizedJob({
      externalId: j.id,
      source: 'Adzuna',
      title: j.title || 'Untitled Role',
      company: j.company?.display_name || 'Employer',
      location: j.location?.display_name || location || 'UK',
      description: j.description || '',
      applyUrl: j.redirect_url,
      tags: j.category?.label ? [j.category.label] : [],
      postedAt: j.created ? j.created.slice(0, 10) : '',
      salary: j.salary_min ? `£${Math.round(j.salary_min).toLocaleString()} - £${Math.round(j.salary_max || j.salary_min).toLocaleString()}` : ''
    })
  );
}

/**
 * Optional Reed.co.uk search (broad UK market coverage across all industries).
 */
async function fetchReed(settings, { query = '', location = 'London' }) {
  if (!settings.reed_api_key) return [];
  const params = new URLSearchParams({
    keywords: query || 'graduate internship',
    locationName: location || 'London',
    resultsToTake: '30'
  });
  const token = Buffer.from(`${settings.reed_api_key}:`).toString('base64');
  const data = await fetchJson(`https://www.reed.co.uk/api/1.0/search?${params.toString()}`, {
    headers: { Authorization: `Basic ${token}` }
  });
  const results = Array.isArray(data.results) ? data.results : [];
  return results.map((j) =>
    buildNormalizedJob({
      externalId: j.jobId,
      source: 'Reed.co.uk',
      title: j.jobTitle || 'Untitled Role',
      company: j.employerName || 'Employer',
      location: j.locationName || 'UK',
      description: j.jobDescription || '',
      applyUrl: j.jobUrl,
      tags: [],
      postedAt: j.date || '',
      salary: j.minimumSalary ? `£${j.minimumSalary} - £${j.maximumSalary || j.minimumSalary}` : '',
      explicitClosingDate: j.expirationDate || ''
    })
  );
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

/**
 * Curated offline/fallback sample roles spanning multiple tracks & visa types so the UI is immediately testable
 * even without network connectivity.
 */
export function getSeedFallbackJobs() {
  const samples = [
    {
      externalId: 'seed-1',
      source: 'Starter Feed',
      title: 'Software Engineer Intern (Summer 2027)',
      company: 'Monzo',
      location: 'London, UK (Hybrid)',
      description: 'Join Monzo core platform engineering teams for a 12-week paid summer internship in London using Go, Microservices, Kubernetes, Docker, and REST APIs. Student Visa holders welcome during university summer vacation; high performers considered for Skilled Worker sponsored graduate return offers.',
      applyUrl: 'https://monzo.com/careers',
      tags: ['Go', 'Microservices', 'Kubernetes', 'Internship'],
      postedAt: daysAgoIso(1),
      salary: '',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-2',
      source: 'Starter Feed',
      title: 'Quantitative Research & ML Graduate Programme 2027',
      company: 'G-Research',
      location: 'London, UK',
      description: 'Build large-scale machine learning models and quantitative strategies on petabyte datasets with Python, C++, PyTorch, and Rust. Skilled Worker visa sponsorship is provided for eligible international graduates alongside relocation support.',
      applyUrl: 'https://www.gresearch.com/careers/',
      tags: ['Python', 'C++', 'PyTorch', 'Machine Learning', 'Quant'],
      postedAt: daysAgoIso(2),
      salary: '£90,000+ Base + Bonus',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-3',
      source: 'Starter Feed',
      title: 'Associate Product Manager / Digital Product Intern (2027)',
      company: 'American Express',
      location: 'London / Brighton, UK (Hybrid)',
      description: 'Shape digital payment experiences across web and mobile products using Analytics, SQL, and React. Visa sponsorship considerations depend on cohort eligibility.',
      applyUrl: 'https://aexp.eightfold.ai/careers',
      tags: ['Product Management', 'FinTech', 'Analytics'],
      postedAt: daysAgoIso(5),
      salary: '',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-4',
      source: 'Starter Feed',
      title: 'Data, Technology & Transformation Graduate Consultant',
      company: 'FTI Consulting',
      location: 'London / Birmingham, UK',
      description: 'Advise global clients on AWS cloud architecture, data analytics, AI governance, and technology transformation. Skilled Worker visa sponsorship available for strong STEM and business graduates.',
      applyUrl: 'https://www.fticonsulting.com/careers',
      tags: ['Tech Consulting', 'AWS', 'SQL', 'Python', 'Cloud'],
      postedAt: daysAgoIso(6),
      salary: '£42,000+',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-5',
      source: 'Starter Feed',
      title: '2027 Graduate Software Developer (Python / Java / Frontend)',
      company: 'Revolut',
      location: 'London / Leeds, UK (Remote-Flexible)',
      description: 'Work on high-throughput global financial infrastructure with Python, Java, TypeScript, and Kubernetes. Visa sponsorship available for exceptional graduate engineers.',
      applyUrl: 'https://www.revolut.com/careers/',
      tags: ['Python', 'Java', 'TypeScript', 'FinTech'],
      postedAt: daysAgoIso(2),
      salary: '£55,000+',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-6',
      source: 'Starter Feed',
      title: 'Data Science & Technology Summer Intern',
      company: 'Financial Conduct Authority (FCA)',
      location: 'Edinburgh / Glasgow, UK',
      description: 'Apply data science and Python/SQL analytics to supervise UK financial markets. Candidates must check cohort right-to-work requirements prior to applying.',
      applyUrl: 'https://www.fca.org.uk/careers',
      tags: ['Data Science', 'Python', 'SQL', 'Regulatory Tech'],
      postedAt: daysAgoIso(7),
      salary: '£26,000 pro-rata',
      boardSponsorsUk: 'unknown'
    },
    {
      externalId: 'seed-7',
      source: 'Starter Feed',
      title: 'Software Engineering Industrial Placement (12-Month Internship)',
      company: 'Arm',
      location: 'Cambridge / Manchester, UK',
      description: 'Join Arm engineering teams for a 12-month Year in Industry internship working on compilers, Embedded systems, C++, Python, and Rust tooling. Open to students on UK degree programmes with placement year eligibility.',
      applyUrl: 'https://careers.arm.com/',
      tags: ['C++', 'Python', 'Embedded', 'Year in Industry'],
      postedAt: daysAgoIso(3),
      salary: '£28,000+',
      boardSponsorsUk: 'yes'
    },
    {
      externalId: 'seed-8',
      source: 'Starter Feed',
      title: 'Off-Cycle Quantitative Developer Internship (6 Months)',
      company: 'Jane Street',
      location: 'London / Bristol, UK',
      description: 'Work alongside traders and engineers on OCaml functional programming, low-latency systems, C++, and quantitative infrastructure. Full visa sponsorship and relocation support provided for international interns.',
      applyUrl: 'https://www.janestreet.com/join-jane-street/',
      tags: ['OCaml', 'Python', 'C++', 'Quant', 'Off-Cycle'],
      postedAt: daysAgoIso(1),
      salary: 'Competitive',
      boardSponsorsUk: 'yes'
    }
  ];
  return samples.map(buildNormalizedJob);
}

/**
 * Sync jobs from selected providers into SQLite, returning per-source diagnostics.
 */
export async function syncLiveSources(db, settings, options = {}) {
  const {
    sources = ['boards', 'arbeitnow', 'remotive', 'github_uk'],
    query = '',
    location = 'London',
    countryCode = 'gb'
  } = options;

  const boards = db.prepare('SELECT * FROM ats_boards WHERE enabled = 1').all();
  const tasks = [];
  const report = [];

  if (sources.includes('boards')) {
    for (const board of boards) {
      const fn = board.provider === 'lever' ? fetchLeverBoard(board) : fetchGreenhouseBoard(board);
      tasks.push(
        fn
          .then((jobs) => ({ name: `${board.company_name} (${board.provider})`, jobs }))
          .catch((err) => ({ name: `${board.company_name} (${board.provider})`, jobs: [], error: err.message }))
      );
    }
  }
  if (sources.includes('arbeitnow')) {
    tasks.push(
      fetchArbeitnow()
        .then((jobs) => ({ name: 'Arbeitnow', jobs }))
        .catch((err) => ({ name: 'Arbeitnow', jobs: [], error: err.message }))
    );
  }
  if (sources.includes('remotive')) {
    tasks.push(
      fetchRemotive(query)
        .then((jobs) => ({ name: 'Remotive', jobs }))
        .catch((err) => ({ name: 'Remotive', jobs: [], error: err.message }))
    );
  }
  if (sources.includes('github_uk')) {
    tasks.push(
      fetchGithubUkTracker()
        .then((jobs) => ({ name: 'GitHub UK 2027 Tracker', jobs }))
        .catch((err) => ({ name: 'GitHub UK 2027 Tracker', jobs: [], error: err.message }))
    );
  }
  if (sources.includes('adzuna') && settings.adzuna_app_id && settings.adzuna_app_key) {
    tasks.push(
      fetchAdzuna(settings, { query, location, countryCode })
        .then((jobs) => ({ name: 'Adzuna', jobs }))
        .catch((err) => ({ name: 'Adzuna', jobs: [], error: err.message }))
    );
  }
  if (sources.includes('reed') && settings.reed_api_key) {
    tasks.push(
      fetchReed(settings, { query, location })
        .then((jobs) => ({ name: 'Reed.co.uk', jobs }))
        .catch((err) => ({ name: 'Reed.co.uk', jobs: [], error: err.message }))
    );
  }

  const settled = await Promise.all(tasks);
  const upsert = db.prepare(`
    INSERT INTO jobs (
      id, external_id, source, title, company, location, country, work_mode,
      role_category, level, visa_signal, visa_notes, salary, apply_url,
      description, tags_json, posted_at, closing_date, fetched_at, is_custom
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 0)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      location = excluded.location,
      country = excluded.country,
      work_mode = excluded.work_mode,
      role_category = excluded.role_category,
      level = excluded.level,
      visa_signal = excluded.visa_signal,
      visa_notes = excluded.visa_notes,
      salary = excluded.salary,
      apply_url = excluded.apply_url,
      description = excluded.description,
      tags_json = excluded.tags_json,
      posted_at = excluded.posted_at,
      closing_date = excluded.closing_date,
      fetched_at = datetime('now'),
      is_expired = 0,
      expiration_reason = ''
  `);
  const deleteUntrackedExpired = db.prepare(`
    DELETE FROM jobs
    WHERE id = ?
      AND id NOT IN (SELECT job_id FROM applications)
  `);

  let totalUpserted = 0;
  let skippedExpired = 0;
  let skippedDuplicates = 0;
  const seenBatchUrls = new Set();
  const seenBatchKeys = new Set();

  for (const res of settled) {
    let addedForSource = 0;
    let expiredForSource = 0;
    for (const j of res.jobs) {
      if (j.is_expired) {
        skippedExpired++;
        expiredForSource++;
        deleteUntrackedExpired.run(j.id);
        continue;
      }
      const urlKey = normalizeApplyUrl(j.apply_url);
      const strictKey = `${normalizeDedupText(j.company)}|${normalizeDedupText(j.title)}|${normalizeDedupText(j.location)}`;
      if ((urlKey && seenBatchUrls.has(urlKey)) || seenBatchKeys.has(strictKey)) {
        skippedDuplicates++;
        continue;
      }
      if (urlKey) seenBatchUrls.add(urlKey);
      seenBatchKeys.add(strictKey);

      upsert.run(
        j.id, j.external_id, j.source, j.title, j.company, j.location, j.country,
        j.work_mode, j.role_category, j.level, j.visa_signal, j.visa_notes,
        j.salary, j.apply_url, j.description, JSON.stringify(j.tags), j.posted_at,
        j.closing_date || ''
      );
      totalUpserted++;
      addedForSource++;
    }
    report.push({
      source: res.name,
      count: addedForSource,
      skippedExpired: expiredForSource,
      error: res.error || null
    });
  }

  const { removed: dbDuplicatesRemoved } = deduplicateJobsInDb(db);
  return { totalUpserted, skippedExpired, skippedDuplicates: skippedDuplicates + dbDuplicatesRemoved, report };
}

export function insertCustomJob(db, input) {
  const job = buildNormalizedJob({
    externalId: input.apply_url || `${input.company}-${input.title}-${Date.now()}`,
    source: 'Manual Import',
    title: input.title || 'Untitled Role',
    company: input.company || 'Employer',
    location: input.location || 'London, UK',
    description: input.description || '',
    applyUrl: input.apply_url || '#',
    tags: Array.isArray(input.tags) ? input.tags : (input.tags ? String(input.tags).split(',').map((s) => s.trim()).filter(Boolean) : []),
    postedAt: new Date().toISOString().slice(0, 10),
    salary: input.salary || '',
    explicitLevel: input.level || '',
    explicitCategory: input.role_category || '',
    explicitClosingDate: input.closing_date || input.deadline || ''
  });

  if (job.is_expired) {
    const err = new Error(job.expiration_reason || 'Application date has already expired — job was not added.');
    err.statusCode = 400;
    throw err;
  }

  const newUrlKey = normalizeApplyUrl(job.apply_url);
  const newStrictKey = `${normalizeDedupText(job.company)}|${normalizeDedupText(job.title)}|${normalizeDedupText(job.location)}`;
  const existingMatch = db
    .prepare('SELECT id, apply_url, company, title, location FROM jobs WHERE is_expired = 0')
    .all()
    .find((r) => {
      if (newUrlKey && normalizeApplyUrl(r.apply_url) === newUrlKey) return true;
      return `${normalizeDedupText(r.company)}|${normalizeDedupText(r.title)}|${normalizeDedupText(r.location)}` === newStrictKey;
    });
  if (existingMatch) {
    job.id = existingMatch.id;
  }

  db.prepare(`
    INSERT INTO jobs (
      id, external_id, source, title, company, location, country, work_mode,
      role_category, level, visa_signal, visa_notes, salary, apply_url,
      description, tags_json, posted_at, closing_date, fetched_at, is_custom
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 1)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      company = excluded.company,
      location = excluded.location,
      country = excluded.country,
      work_mode = excluded.work_mode,
      role_category = excluded.role_category,
      level = excluded.level,
      visa_signal = excluded.visa_signal,
      visa_notes = excluded.visa_notes,
      salary = excluded.salary,
      apply_url = excluded.apply_url,
      description = excluded.description,
      tags_json = excluded.tags_json,
      posted_at = excluded.posted_at,
      closing_date = excluded.closing_date,
      fetched_at = datetime('now'),
      is_custom = 1,
      is_expired = 0,
      expiration_reason = ''
  `).run(
    job.id, job.external_id, job.source, job.title, job.company, job.location, job.country,
    job.work_mode, job.role_category, job.level, job.visa_signal, job.visa_notes,
    job.salary, job.apply_url, job.description, JSON.stringify(job.tags), job.posted_at,
    job.closing_date || ''
  );

  return job;
}

function isBlockedInternalHost(hostname = '') {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^(fc|fd|fe80):/i.test(h)) return true;
  return false;
}

/**
 * Validate whether an employer apply_url looks well-formed HTTP(S) and check for 404/410 responses.
 */
export async function validateApplyUrl(rawUrl, fetchImpl = fetch) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, expired: false, status: 0, reason: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, expired: false, status: 0, reason: 'URL must use http or https.' };
  }
  if (isBlockedInternalHost(parsed.hostname)) {
    return { ok: false, expired: false, status: 0, reason: 'Private or local addresses are not allowed.' };
  }

  const probe = async (method) => {
    const res = await fetchImpl(parsed.href, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(5500),
      headers: { 'User-Agent': 'DreamJob/1.0 (+https://github.com/Aravind1Kumar/dreamjob)' }
    });
    if (res.body?.cancel) res.body.cancel().catch(() => {});
    return res;
  };

  try {
    let res = await probe('HEAD');
    if (res.status === 405 || res.status === 501) {
      res = await probe('GET');
    }
    if (res.status === 404 || res.status === 410) {
      return {
        ok: false,
        expired: true,
        status: res.status,
        reason: `Apply URL returned HTTP ${res.status}.`
      };
    }
    return { ok: true, expired: false, status: res.status };
  } catch (err) {
    return { ok: true, expired: false, transient: true, status: 0, reason: err.message };
  }
}

/**
 * Sweep active jobs for expiration rules (closing date, 60-day age limit, closed text)
 * and re-validate live HTTP apply URLs, marking dead 404/410 links as expired without removing user history.
 */
export async function revalidateJobLinks(db, { limit = 30, fetchImpl = fetch } = {}) {
  const rows = db.prepare('SELECT * FROM jobs WHERE is_expired = 0').all();
  const markExpiredStmt = db.prepare(`
    UPDATE jobs
    SET is_expired = 1,
        expiration_reason = ?,
        url_checked_at = datetime('now')
    WHERE id = ?
  `);
  const markCheckedStmt = db.prepare(`UPDATE jobs SET url_checked_at = datetime('now') WHERE id = ?`);

  let expiredByRules = 0;
  let expiredByUrl = 0;
  const activeWithHttp = [];

  for (const row of rows) {
    const exp = evaluateJobExpiration({
      title: row.title,
      description: row.description,
      closingDate: row.closing_date,
      postedAt: row.posted_at || String(row.fetched_at || '').slice(0, 10),
      isExpired: Boolean(row.is_expired),
      expirationReason: row.expiration_reason
    });
    if (exp.is_expired) {
      markExpiredStmt.run(exp.reason || 'Expired', row.id);
      expiredByRules++;
    } else if (/^https?:\/\//i.test(row.apply_url || '')) {
      activeWithHttp.push(row);
    }
  }

  activeWithHttp.sort((a, b) => String(a.url_checked_at || '').localeCompare(String(b.url_checked_at || '')));
  const batch = activeWithHttp.slice(0, limit);

  const concurrency = 5;
  for (let i = 0; i < batch.length; i += concurrency) {
    const slice = batch.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (row) => {
        const result = await validateApplyUrl(row.apply_url, fetchImpl);
        if (result.expired) {
          markExpiredStmt.run(result.reason, row.id);
          expiredByUrl++;
        } else {
          markCheckedStmt.run(row.id);
        }
      })
    );
  }

  return { checked: batch.length, expiredByRules, expiredByUrl };
}
