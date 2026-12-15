// Server-side B2B contact enrichment module for verified HR & Hiring Manager lookups.
// Supports Hunter.io (HUNTER_API_KEY) and Apollo.io (APOLLO_API_KEY) via server-side env vars only.

const LOOKUP_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_ENTRIES = 500;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_CALLS = 15;

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const HR_TITLE_RE = /\b(recruit|talent|early careers|campus|university|graduate|hiring|hr\b|human resources|people partner|people ops|sourcer)\b/i;
const MANAGER_TITLE_RE = /\b(engineering manager|head of|vp of|director of|lead|principal|hiring manager|data science manager|product manager)\b/i;

const KNOWN_DOMAINS = {
  monzo: 'monzo.com',
  revolut: 'revolut.com',
  wise: 'wise.com',
  deliveroo: 'deliveroo.co.uk',
  deepmind: 'deepmind.com',
  'google deepmind': 'deepmind.com',
  stripe: 'stripe.com',
  palantir: 'palantir.com',
  cloudflare: 'cloudflare.com',
  citadel: 'citadel.com',
  'jane street': 'janestreet.com',
  'goldman sachs': 'gs.com',
  jpmorgan: 'jpmorgan.com',
  barclays: 'barclays.co.uk',
  hsbc: 'hsbc.com',
  lloyds: 'lloydsbanking.com',
  natwest: 'natwestgroup.com',
  arm: 'arm.com',
  darktrace: 'darktrace.com',
  ocado: 'ocadogroup.com',
  skyscanner: 'skyscanner.net',
  starling: 'starlingbank.com',
  'starling bank': 'starlingbank.com',
  checkout: 'checkout.com',
  gocardless: 'gocardless.com',
  cleo: 'meetcleo.com',
  wayve: 'wayve.ai',
  synthesia: 'synthesia.io',
  improbable: 'improbable.io',
  graphcore: 'graphcore.ai',
  oaknorth: 'oaknorth.co.uk',
  marshmallow: 'marshmallow.com',
  snyk: 'snyk.io',
  figma: 'figma.com',
  datadog: 'datadoghq.com',
  anthropic: 'anthropic.com',
  openai: 'openai.com',
  spotify: 'spotify.com',
  meta: 'meta.com',
  google: 'google.com',
  amazon: 'amazon.co.uk',
  microsoft: 'microsoft.com',
  bloomberg: 'bloomberg.net',
  bbc: 'bbc.co.uk',
  pwc: 'pwc.com',
  deloitte: 'deloitte.co.uk',
  ey: 'uk.ey.com',
  kpmg: 'kpmg.co.uk',
  unilever: 'unilever.com',
  astrazeneca: 'astrazeneca.com',
  gsk: 'gsk.com',
  'rolls-royce': 'rolls-royce.com',
  'bae systems': 'baesystems.com',
  tesco: 'tesco.com',
  bt: 'bt.com',
  vodafone: 'vodafone.com',
  trainline: 'thetrainline.com',
  canva: 'canva.com',
  notion: 'makenotion.com',
  intercom: 'intercom.com',
  paddle: 'paddle.com',
  multiverse: 'multiverse.io',
  'g-research': 'gresearch.com',
  'man group': 'man.com',
  optiver: 'optiver.com',
  blackrock: 'blackrock.com',
  accenture: 'accenture.com',
  nvidia: 'nvidia.com',
  apple: 'apple.com',
  netflix: 'netflix.com',
  uber: 'uber.com',
  atlassian: 'atlassian.com',
  shopify: 'shopify.com',
  databricks: 'databricks.com'
};

const lookupCache = new Map();
const rateLimitMap = new Map();

export function clearContactLookupCache() {
  lookupCache.clear();
  rateLimitMap.clear();
}

export function getContactProviderStatus(env = process.env) {
  const hunter = Boolean(String(env.HUNTER_API_KEY || '').trim());
  const apollo = Boolean(String(env.APOLLO_API_KEY || '').trim());
  return {
    configured: hunter || apollo,
    providers: { hunter, apollo }
  };
}

export function sanitizeDomain(raw = '') {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
  if (!cleaned || cleaned.length > 120) return '';
  if (!DOMAIN_RE.test(cleaned)) return '';
  return cleaned;
}

function sanitizeSafeHttpUrl(raw = '') {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URLs
  }
  return '';
}

function resolveDomainHint(company = '', rawDomain = '') {
  const valid = sanitizeDomain(rawDomain);
  if (valid) return valid;
  const norm = String(company || '')
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|inc|llc|llp|uk|group|technologies|technology|corp|corporation)\b/g, '')
    .replace(/[^a-z0-9.&'\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (norm && KNOWN_DOMAINS[norm]) return KNOWN_DOMAINS[norm];
  const full = String(company || '').toLowerCase().trim();
  if (full && KNOWN_DOMAINS[full]) return KNOWN_DOMAINS[full];
  return '';
}

function checkRateLimit(clientKey = 'global') {
  const now = Date.now();
  const prev = (rateLimitMap.get(clientKey) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX_CALLS) {
    rateLimitMap.set(clientKey, prev);
    return false;
  }
  prev.push(now);
  rateLimitMap.set(clientKey, prev);
  return true;
}

function scoreContactRelevance(contact) {
  const title = String(contact.title || '');
  let score = Number(contact.confidence || 70);
  if (HR_TITLE_RE.test(title)) score += 60;
  else if (MANAGER_TITLE_RE.test(title)) score += 35;
  if (contact.verified) score += 25;
  if (contact.email) score += 20;
  return score;
}

function inferDepartmentHint(roleCategory = '', roleTitle = '') {
  const hay = `${roleCategory} ${roleTitle}`.toLowerCase();
  if (/data|ml|ai|analytics|scientist/.test(hay)) return ['Head of Data', 'Data Science Manager'];
  if (/quant|trading/.test(hay)) return ['Head of Quantitative Research', 'Quant Manager'];
  if (/product|pm\b/.test(hay)) return ['Head of Product', 'VP of Product'];
  if (/design|ux|ui/.test(hay)) return ['Head of Design', 'Design Manager'];
  if (/finance|bank|consult|audit/.test(hay)) return ['Finance Manager', 'Talent Acquisition'];
  return ['Engineering Manager', 'Head of Engineering'];
}

async function queryHunter({ domain, company, apiKey, fetchImpl }) {
  const runSearch = async (department) => {
    const params = new URLSearchParams({
      api_key: apiKey,
      limit: '10'
    });
    if (domain) params.set('domain', domain);
    else if (company) params.set('company', company);
    if (department) params.set('department', department);

    const url = `https://api.hunter.io/v2/domain-search?${params.toString()}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { Accept: 'application/json', 'User-Agent': 'DreamJob/1.0' }
    });
    if (!res.ok) {
      throw new Error(`Hunter lookup returned HTTP ${res.status}`);
    }
    return res.json();
  };

  // Query HR department first; if too few results, broaden to general domain search
  let payload = await runSearch('hr');
  let emails = Array.isArray(payload?.data?.emails) ? payload.data.emails : [];
  if (emails.length < 2) {
    const broad = await runSearch('');
    const broadEmails = Array.isArray(broad?.data?.emails) ? broad.data.emails : [];
    const seen = new Set(emails.map((e) => String(e.value || '').toLowerCase()));
    for (const item of broadEmails) {
      const val = String(item.value || '').toLowerCase();
      if (val && !seen.has(val)) {
        seen.add(val);
        emails.push(item);
      }
    }
    if (!payload?.data?.pattern && broad?.data?.pattern) {
      payload = broad;
    }
  }

  const contacts = emails
    .map((e) => {
      const email = String(e.value || '').trim();
      if (!EMAIL_RE.test(email)) return null;
      const first = String(e.first_name || '').trim();
      const last = String(e.last_name || '').trim();
      const name = `${first} ${last}`.trim();
      const confidence = Math.max(0, Math.min(100, Number(e.confidence || 0)));
      const verificationStatus = String(e.verification?.status || '').toLowerCase();
      const verified = verificationStatus === 'valid' || confidence >= 85;
      return {
        name: name || 'Recruiting Contact',
        title: String(e.position || e.department || 'Recruiting / HR').trim().slice(0, 100),
        email,
        confidence,
        verified,
        linkedin: sanitizeSafeHttpUrl(e.linkedin),
        provider: 'Hunter.io'
      };
    })
    .filter(Boolean);

  return {
    domain: sanitizeDomain(payload?.data?.domain) || domain,
    pattern: String(payload?.data?.pattern || '').trim().slice(0, 80),
    contacts
  };
}

async function queryApollo({ domain, company, roleCategory, roleTitle, apiKey, fetchImpl }) {
  const deptManagers = inferDepartmentHint(roleCategory, roleTitle);
  const body = {
    page: 1,
    per_page: 8,
    person_titles: [
      'Early Careers Recruiter',
      'University Recruiter',
      'Campus Recruiter',
      'Technical Recruiter',
      'Talent Acquisition',
      'Recruiter',
      'HR Manager',
      'People Partner',
      ...deptManagers
    ],
    person_locations: ['United Kingdom']
  };
  if (domain) body.q_organization_domains = domain;
  else if (company) body.q_organization_name = company;

  const res = await fetchImpl('https://api.apollo.io/api/v1/mixed_people/search', {
    method: 'POST',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      'X-Api-Key': apiKey,
      'User-Agent': 'DreamJob/1.0'
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error(`Apollo lookup returned HTTP ${res.status}`);
  }
  const payload = await res.json();
  const people = Array.isArray(payload?.people) ? payload.people : [];

  const contacts = people
    .map((p) => {
      const emailRaw = String(p.email || '').trim();
      const validEmail = EMAIL_RE.test(emailRaw) && !/email_not_unlocked/i.test(emailRaw) ? emailRaw : '';
      const name = String(p.name || `${p.first_name || ''} ${p.last_name || ''}`).trim();
      const title = String(p.title || 'Recruiting / HR').trim().slice(0, 100);
      const linkedin = sanitizeSafeHttpUrl(p.linkedin_url);
      if (!validEmail && !linkedin) return null;
      const verified = String(p.email_status || '').toLowerCase() === 'verified';
      return {
        name: name || 'Recruiting Contact',
        title,
        email: validEmail,
        confidence: verified ? 95 : validEmail ? 80 : 0,
        verified,
        linkedin,
        provider: 'Apollo.io'
      };
    })
    .filter(Boolean);

  return {
    domain,
    pattern: '',
    contacts
  };
}

export async function lookupCompanyContacts(
  rawInput = {},
  { env = process.env, fetchImpl = fetch, clientKey = 'global' } = {}
) {
  const company = String(rawInput.company || '').trim().slice(0, 120);
  const rawDomain = String(rawInput.domain || '').trim();
  if (rawDomain && !sanitizeDomain(rawDomain)) {
    const err = new Error('Invalid company domain format');
    err.statusCode = 400;
    throw err;
  }
  const domain = resolveDomainHint(company, rawDomain);
  const roleCategory = String(rawInput.role_category || '').trim().slice(0, 80);
  const roleTitle = String(rawInput.role_title || '').trim().slice(0, 120);

  if (!company && !domain) {
    const err = new Error('Please provide a company name or domain to look up contacts');
    err.statusCode = 400;
    throw err;
  }

  const status = getContactProviderStatus(env);
  if (!status.configured) {
    return {
      configured: false,
      providers: status.providers,
      domain,
      pattern: '',
      contacts: [],
      cached: false,
      message: 'Live HR contact lookup is ready to activate — add HUNTER_API_KEY or APOLLO_API_KEY in server environment secrets.'
    };
  }

  const cacheKey = `${domain || company.toLowerCase()}|${roleCategory.toLowerCase()}`;
  const cachedEntry = lookupCache.get(cacheKey);
  if (cachedEntry && Date.now() - cachedEntry.ts < CACHE_TTL_MS) {
    return { ...cachedEntry.data, cached: true };
  }

  if (!checkRateLimit(clientKey)) {
    const err = new Error('Too many live contact lookups right now. Please wait a few minutes before trying again.');
    err.statusCode = 429;
    throw err;
  }

  const hunterKey = String(env.HUNTER_API_KEY || '').trim();
  const apolloKey = String(env.APOLLO_API_KEY || '').trim();

  const merged = [];
  let resolvedDomain = domain;
  let pattern = '';
  const usedProviders = [];
  const warnings = [];

  if (hunterKey) {
    try {
      const h = await queryHunter({ domain: resolvedDomain, company, apiKey: hunterKey, fetchImpl });
      if (h.domain) resolvedDomain = h.domain;
      if (h.pattern) pattern = h.pattern;
      merged.push(...h.contacts);
      usedProviders.push('Hunter.io');
    } catch (err) {
      warnings.push(err.message);
    }
  }

  if (apolloKey && merged.filter((c) => c.email).length < 3) {
    try {
      const a = await queryApollo({
        domain: resolvedDomain,
        company,
        roleCategory,
        roleTitle,
        apiKey: apolloKey,
        fetchImpl
      });
      merged.push(...a.contacts);
      usedProviders.push('Apollo.io');
    } catch (err) {
      warnings.push(err.message);
    }
  }

  // Deduplicate by email (or linkedin) and sort best HR / verified contacts first
  const deduped = [];
  const seenKeys = new Set();
  for (const item of merged.sort((a, b) => scoreContactRelevance(b) - scoreContactRelevance(a))) {
    const key = (item.email || item.linkedin || `${item.name}|${item.title}`).toLowerCase();
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(item);
    if (deduped.length >= 6) break;
  }

  const result = {
    configured: true,
    providers: status.providers,
    usedProviders,
    domain: resolvedDomain,
    pattern,
    contacts: deduped,
    cached: false,
    message: deduped.length
      ? `Found ${deduped.length} recruiting/team contact${deduped.length > 1 ? 's' : ''} via ${usedProviders.join(' & ')}.`
      : warnings.length
        ? 'Live provider could not complete this lookup right now. Try the LinkedIn people lookup below.'
        : 'No public recruiting contacts were returned for this company domain yet.'
  };

  if (lookupCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lookupCache.keys().next().value;
    if (oldestKey) lookupCache.delete(oldestKey);
  }
  lookupCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}
