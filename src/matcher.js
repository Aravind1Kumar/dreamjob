/**
 * Classification, visa signal detection, and transparent candidate-job matching.
 */

const KNOWN_SPONSORS = new Set([
  'jane street', 'g-research', 'monzo', 'revolut', 'deliveroo', 'databricks',
  'cloudflare', 'stripe', 'palantir', 'wise', 'starling bank', 'canonical',
  'amazon', 'google', 'meta', 'microsoft', 'apple', 'bloomberg', 'goldman sachs',
  'barclays', 'citi', 'jpmorgan', 'morgan stanley', 'bank of america',
  'fidelity international', 'citadel', 'citadel securities', 'jump trading',
  'susquehanna', 'millennium', 'qube rt', 'american express', 'bny mellon',
  'fti consulting', 'accenture', 'deloitte', 'pwc', 'ey', 'kpmg', 'arm', 'bae systems'
]);

const NEGATIVE_VISA_PATTERNS = [
  /no\s+(visa\s+)?sponsorship/i,
  /cannot\s+sponsor/i,
  /unable\s+to\s+sponsor/i,
  /does\s+not\s+offer\s+(visa\s+)?sponsorship/i,
  /must\s+(already\s+)?have\s+(the\s+)?(unrestricted\s+)?right\s+to\s+work/i,
  /without\s+(the\s+need\s+for\s+)?(visa\s+)?sponsorship/i,
  /us\s+citizens?\s+only/i,
  /security\s+clearance\s+required/i,
  /uk\s+nationals?\s+only/i
];

const POSITIVE_VISA_PATTERNS = [
  /visa\s+sponsorship\s+(is\s+)?(available|provided|offered|supported)/i,
  /will\s+sponsor\s+(a\s+)?(skilled\s+worker|work\s+)?visa/i,
  /sponsorship\s+available/i,
  /skilled\s+worker\s+sponsor/i,
  /relocation\s+(&|and)\s+visa/i,
  /h-?1b\s+sponsor/i
];

export function stripHtml(input = '') {
  return String(input)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferLevel(title = '', description = '') {
  const t = `${title} ${description.slice(0, 600)}`.toLowerCase();
  if (/\b(industrial\s+placement|year\s+in\s+industry|sandwich\s+placement)\b/.test(t)) return 'Industrial Placement';
  if (/\b(intern|internship|summer\s+analyst|summer\s+associate|off-cycle|spring\s+week)\b/.test(t)) return 'Internship';
  if (/\b(graduate|grad\s+scheme|new\s+grad|campus\s+hire|early\s+careers?|202[678]\s+cohort)\b/.test(t)) return 'Graduate';
  if (/\b(junior|entry[\s-]level|associate)\b/.test(t)) return 'Junior / Entry';
  if (/\b(staff|principal|director|vp|head\s+of|lead|senior|sr\.?)\b/.test(title.toLowerCase())) return 'Senior / Lead';
  return 'Mid / General';
}

export function inferInternshipType(title = '', description = '', level = '') {
  const effectiveLevel = level || inferLevel(title, description);
  if (effectiveLevel !== 'Internship' && effectiveLevel !== 'Industrial Placement') {
    return null;
  }
  const text = `${title} ${description.slice(0, 400)}`.toLowerCase();
  if (/\bsummer\b/.test(text) && !/\b(year\s+in\s+industry|industrial\s+placement|12[- ]month)\b/.test(text)) {
    return 'Summer Internship';
  }
  return 'Internship';
}

export function inferRoleCategory(title = '', tags = [], description = '') {
  const text = `${title} ${tags.join(' ')} ${description.slice(0, 500)}`.toLowerCase();
  if (/\b(quant|quantitative|trading|strats?|algorithmic|systematic|fintech|pricing\s+model)\b/.test(text)) {
    return 'Quant / FinTech';
  }
  if (/\b(data\s+scien|machine\s+learning|deep\s+learning|\bai\b|\bml\b|\bnlp\b|\bllm\b|analytics\s+engineer|data\s+analyst|research\s+scientist)\b/.test(text)) {
    return 'Data / AI / ML';
  }
  if (/\b(product\s+manager|product\s+management|associate\s+product|\bapm\b|product\s+owner|product\s+analyst)\b/.test(text)) {
    return 'Product Management';
  }
  if (/\b(consult|advisory|transformation|strategy\s+analyst|solutions\s+architect|forward\s+deployed)\b/.test(text)) {
    return 'Tech Consulting';
  }
  if (/\b(cyber|security|infosec|soc\s+analyst|penetration|cloud|devops|sre|infrastructure|platform\s+engineer)\b/.test(text)) {
    return 'Cloud / Security';
  }
  if (/\b(software|developer|engineer|backend|frontend|full[\s-]stack|ios|android|mobile|embedded|systems|compiler)\b/.test(text)) {
    return 'Software Engineering';
  }
  if (/\b(design|ux|ui|researcher|graphic)\b/.test(text)) {
    return 'Design / UX';
  }
  if (/\b(finance|accounting|audit|investment|banking|risk|actuary)\b/.test(text)) {
    return 'Finance / Business';
  }
  if (/\b(marketing|growth|sales|business\s+development|operations|people|hr|recruit)\b/.test(text)) {
    return 'Operations / Growth';
  }
  return 'General';
}

export function inferWorkMode(location = '', title = '', description = '') {
  const text = `${location} ${title} ${description.slice(0, 500)}`.toLowerCase();
  if (/\b(remote|work\s+from\s+home|anywhere|distributed)\b/.test(text)) return 'Remote';
  if (/\b(hybrid)\b/.test(text)) return 'Hybrid';
  return 'On-site';
}

export function inferCountry(location = '') {
  const l = location.toLowerCase();
  if (/\b(uk|united kingdom|london|manchester|edinburgh|bristol|birmingham|cambridge|oxford|glasgow|belfast|leeds)\b/.test(l)) return 'UK';
  if (/\b(usa|united states|new york|san francisco|seattle|austin|chicago|boston|california|remote - us)\b/.test(l)) return 'US';
  if (/\b(germany|berlin|munich|frankfurt|hamburg)\b/.test(l)) return 'Germany';
  if (/\b(netherlands|amsterdam|france|paris|ireland|dublin|switzerland|zurich|europe|eu|emea)\b/.test(l)) return 'Europe';
  if (/\b(canada|toronto|vancouver|montreal)\b/.test(l)) return 'Canada';
  if (/\b(singapore|australia|sydney|melbourne|india|bangalore|bengaluru|tokyo|apac)\b/.test(l)) return 'APAC';
  if (/\b(remote|anywhere|global|worldwide)\b/.test(l)) return 'Global / Remote';
  return 'Other';
}

export function detectVisaSignal({ company = '', description = '', boardSponsorsUk = 'unknown', apiVisaFlag = null, level = '' }) {
  const text = `${description}`;
  for (const pat of NEGATIVE_VISA_PATTERNS) {
    if (pat.test(text)) {
      return {
        visa_signal: 'No Sponsorship',
        visa_notes: 'Posting explicitly states no sponsorship or unrestricted right-to-work required.'
      };
    }
  }
  for (const pat of POSITIVE_VISA_PATTERNS) {
    if (pat.test(text)) {
      return {
        visa_signal: 'Likely Sponsors',
        visa_notes: 'Posting explicitly mentions visa sponsorship availability.'
      };
    }
  }
  if (apiVisaFlag === true) {
    return {
      visa_signal: 'Likely Sponsors',
      visa_notes: 'Flagged as visa-sponsored by source job board.'
    };
  }
  const normalizedCompany = company.toLowerCase().trim();
  const isKnownSponsor =
    boardSponsorsUk === 'yes' ||
    [...KNOWN_SPONSORS].some((s) => normalizedCompany.includes(s));

  if (isKnownSponsor) {
    if (level === 'Internship' || level === 'Industrial Placement') {
      return {
        visa_signal: 'Visa Friendly / Student OK',
        visa_notes: 'Known sponsor for full-time grads; summer internships typically accept Student Visa holders.'
      };
    }
    return {
      visa_signal: 'Likely Sponsors',
      visa_notes: 'Employer holds a known sponsor track record; confirm cohort eligibility on portal.'
    };
  }
  return {
    visa_signal: 'Check Policy',
    visa_notes: 'No explicit visa statement detected—verify on application portal.'
  };
}

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function toIsoDate(year, month, day) {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return '';
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parse ISO, UK DD/MM/YYYY, or natural-language dates into YYYY-MM-DD.
 */
export function parseDateToIso(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';

  const iso = s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dmy = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (dmy) return toIsoDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));

  const dMonY = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+(20\d{2})\b/i);
  if (dMonY) {
    const m = MONTHS[dMonY[2].toLowerCase()];
    if (m) return toIsoDate(Number(dMonY[3]), m, Number(dMonY[1]));
  }

  const monDY = s.match(/\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
  if (monDY) {
    const m = MONTHS[monDY[1].toLowerCase()];
    if (m) return toIsoDate(Number(monDY[3]), m, Number(monDY[2]));
  }

  // Month + Day without year (e.g. "Dec 01" or "01 Dec") -> infer closest recent year
  const now = new Date();
  const curYear = now.getUTCFullYear();
  const monD = s.match(/^\s*([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*$/i);
  if (monD) {
    const m = MONTHS[monD[1].toLowerCase()];
    if (m) {
      const candidate = toIsoDate(curYear, m, Number(monD[2]));
      if (candidate && candidate > now.toISOString().slice(0, 10)) {
        return toIsoDate(curYear - 1, m, Number(monD[2]));
      }
      return candidate;
    }
  }
  const dMon = s.match(/^\s*(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s*$/i);
  if (dMon) {
    const m = MONTHS[dMon[2].toLowerCase()];
    if (m) {
      const candidate = toIsoDate(curYear, m, Number(dMon[1]));
      if (candidate && candidate > now.toISOString().slice(0, 10)) {
        return toIsoDate(curYear - 1, m, Number(dMon[1]));
      }
      return candidate;
    }
  }

  return '';
}

/**
 * Extract an explicit application closing date from metadata or description text.
 */
export function extractClosingDate(text = '', explicitDate = '') {
  const fromExplicit = parseDateToIso(explicitDate);
  if (fromExplicit) return fromExplicit;

  const snippet = String(text || '').slice(0, 4000);
  const triggerRegex = /(?:application\s+deadline|closing\s+date|applications?\s+close|closes?\s+on|closes?|apply\s+by|deadline|valid\s+until|expires?\s+on|expires?)[:\s-]*(?:on\s+)?([^\n.;|]{4,40})/gi;
  let match;
  while ((match = triggerRegex.exec(snippet)) !== null) {
    const parsed = parseDateToIso(match[1]);
    if (parsed) return parsed;
  }
  return '';
}

const CLOSED_TEXT_PATTERN = /\b(applications?\s+(are\s+)?(now\s+)?closed|no\s+longer\s+accepting\s+applications|position\s+(has\s+been\s+)?filled|role\s+is\s+closed|this\s+job\s+has\s+expired|vacancy\s+closed)\b|🔒/i;

/**
 * Compute job age in days from postedAt, returning null if unparseable.
 */
export function getJobAgeDays(postedAt = '', referenceDate = new Date()) {
  const s = String(postedAt || '').trim();
  if (!s) return null;
  const iso = parseDateToIso(s);
  const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  const refUtc = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const postUtc = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  return Math.max(0, Math.floor((refUtc - postUtc) / 86400000));
}

/**
 * Compute days until a closing_date (YYYY-MM-DD), or null if not set/unparseable.
 */
export function getDaysUntilClosing(closingDate = '', referenceDate = new Date()) {
  const iso = parseDateToIso(closingDate);
  if (!iso) return null;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  const refUtc = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const closeUtc = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  return Math.floor((closeUtc - refUtc) / 86400000);
}

/**
 * Determine whether a job's application date has expired, been marked closed,
 * returned 404/410, or has no deadline and was posted more than 60 days ago.
 */
export function evaluateJobExpiration(
  { title = '', description = '', closingDate = '', postedAt = '', isExpired = false, expirationReason = '' },
  referenceDate = new Date()
) {
  const todayIso = referenceDate.toISOString().slice(0, 10);
  const resolvedClosingDate = extractClosingDate(`${title}\n${description}`, closingDate);
  const daysUntilClosing = getDaysUntilClosing(resolvedClosingDate, referenceDate);
  const closingSoon = daysUntilClosing !== null && daysUntilClosing >= 0 && daysUntilClosing <= 7;

  if (isExpired) {
    return {
      closing_date: resolvedClosingDate,
      closing_soon: false,
      days_until_closing: daysUntilClosing,
      is_expired: true,
      reason: expirationReason || 'Listing expired or application link returned 404/410.'
    };
  }

  if (CLOSED_TEXT_PATTERN.test(`${title} ${description.slice(0, 1200)}`)) {
    return {
      closing_date: resolvedClosingDate,
      closing_soon: false,
      days_until_closing: daysUntilClosing,
      is_expired: true,
      reason: 'Posting indicates applications are closed or filled.'
    };
  }

  if (resolvedClosingDate && resolvedClosingDate < todayIso) {
    return {
      closing_date: resolvedClosingDate,
      closing_soon: false,
      days_until_closing: daysUntilClosing,
      is_expired: true,
      reason: `Application deadline (${resolvedClosingDate}) has passed.`
    };
  }

  const ageDays = getJobAgeDays(postedAt, referenceDate);
  if (!resolvedClosingDate && ageDays !== null && ageDays > 60) {
    return {
      closing_date: resolvedClosingDate,
      closing_soon: false,
      days_until_closing: daysUntilClosing,
      is_expired: true,
      reason: `Posting has no deadline and is ${ageDays} days old (older than 60 days).`
    };
  }

  return {
    closing_date: resolvedClosingDate,
    closing_soon: closingSoon,
    days_until_closing: daysUntilClosing,
    is_expired: false,
    reason: ''
  };
}

const COMMON_JOB_SKILLS = [
  'Python', 'TypeScript', 'JavaScript', 'Java', 'C++', 'Go', 'OCaml', 'Rust', 'SQL',
  'React', 'Node.js', 'PyTorch', 'TensorFlow', 'scikit-learn', 'Kubernetes', 'Docker',
  'AWS', 'Cloud', 'Machine Learning', 'Data Science', 'Embedded', 'Microservices',
  'Analytics', 'Product Management', 'FinTech', 'REST APIs', 'Git'
];

/**
 * Compute transparent 0-100 match score between a job and candidate profile + query filters.
 */
export function scoreJob(job, profile, filters = {}) {
  let score = 45;
  const reasons = [];
  const warnings = [];
  const matchedSkills = [];
  const missingSkills = [];

  const title = (job.title || '').toLowerCase();
  const desc = (job.description || '').toLowerCase();
  const fullText = `${title} ${(job.company || '').toLowerCase()} ${(job.tags || []).join(' ').toLowerCase()} ${desc}`;

  // 1. Skill overlap (up to +25)
  const skills = Array.isArray(profile.skills) ? profile.skills : [];
  const ownedLower = new Set(skills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const skill of skills) {
    const s = skill.trim().toLowerCase();
    if (!s) continue;
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (regex.test(fullText)) {
      matchedSkills.push(skill);
    }
  }

  for (const candidateSkill of COMMON_JOB_SKILLS) {
    const lower = candidateSkill.toLowerCase();
    if (ownedLower.has(lower)) continue;
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (regex.test(fullText) && missingSkills.length < 6) {
      missingSkills.push(candidateSkill);
    }
  }

  if (matchedSkills.length > 0) {
    const skillPts = Math.min(25, matchedSkills.length * 5);
    score += skillPts;
    reasons.push(`Matches ${matchedSkills.length} skill(s): ${matchedSkills.slice(0, 5).join(', ')}`);
  }

  // 2. Role / keyword match (up to +15)
  const targetRoles = filters.query
    ? filters.query.split(',').map((s) => s.trim()).filter(Boolean)
    : (profile.preferences?.target_roles || []);
  const roleHits = targetRoles.filter((r) => fullText.includes(r.toLowerCase()));
  if (roleHits.length > 0) {
    score += 15;
    reasons.push(`Role alignment: ${roleHits.slice(0, 3).join(', ')}`);
  }

  // 3. Location / Remote fit (up to +10)
  const preferredLocs = filters.location
    ? [filters.location]
    : (profile.preferences?.preferred_locations || []);
  const locText = `${job.location || ''} ${job.country || ''} ${job.work_mode || ''}`.toLowerCase();
  if (preferredLocs.some((loc) => loc && locText.includes(loc.toLowerCase()))) {
    score += 10;
    reasons.push(`Location match (${job.location})`);
  }

  // 4. Visa fit (+10 / -30)
  const needsSponsor = (filters.visaType || profile.visa_status || '').toLowerCase();
  const wantsSponsorship = /sponsor|skilled worker|h-?1b|blue card|student/i.test(needsSponsor);
  if (wantsSponsorship) {
    if (job.visa_signal === 'Likely Sponsors' || job.visa_signal === 'Visa Friendly / Student OK') {
      score += 10;
      reasons.push(`Visa signal: ${job.visa_signal}`);
    } else if (job.visa_signal === 'No Sponsorship') {
      score -= 35;
      warnings.push('No visa sponsorship indicated');
    } else {
      warnings.push('Visa policy unconfirmed');
    }
  }

  // 5. Excluded keywords (-25 each)
  const excluded = filters.exclude
    ? filters.exclude.split(',').map((s) => s.trim()).filter(Boolean)
    : (profile.preferences?.excluded_keywords || []);
  for (const ex of excluded) {
    if (ex && title.includes(ex.toLowerCase())) {
      score -= 25;
      warnings.push(`Excluded term in title: "${ex}"`);
    }
  }

  score = Math.max(5, Math.min(99, score));
  return { score, reasons, warnings, matchedSkills, missingSkills };
}
