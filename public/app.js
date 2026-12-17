const state = {
  section: 'graduate',
  viewMode: 'list',
  trackerView: 'table',
  trackerFilter: 'All',
  mapCity: '',
  visaStage: 'student',
  jobs: [],
  customJobs: [],
  applications: [],
  profile: null,
  skillsList: [],
  activeStudioJobId: null,
  activeCvHtml: '',
  cvPreviewMode: 'highlight',
  activeDrawerJobId: null,
  contactLookupCache: new Map(),
  selectedIds: new Set(),
  batchQueue: [],
  batchIndex: 0,
  qaJob: null,
  qaCvHtml: '',
  firstStatsLoaded: false,
  loadSeq: 0,
  pageLimit: 60,
  autosaveTimer: null,
  dragJobId: null,
  heroJobs: [],
  displayedHeroIds: [],
  lastExpiryCheckAt: Date.now(),
  heroSwapTimer: null,
  inFlightIds: new Set(),
  pendingHeroApply: null,
  pendingCoffeeJob: null,
  coffeeFallbackTimer: null,
  coffeeUrl: '',
  gaMeasurementId: '',
  gaInitializedId: '',
  sortBy: 'match',
  quickFilters: new Set(),
  rawCv: '',
  lastJobsData: null,
  user: null,
  isAdmin: false,
  authReady: false
};

function getFb() {
  return window.DreamJobFirebase || null;
}

function isSignedIn() {
  return Boolean(state.user);
}

function buildEmptyGuestProfile(user = null) {
  return {
    full_name: user?.displayName || '',
    email: user?.email || '',
    phone: '',
    location: 'London, UK',
    linkedin: '',
    github: '',
    portfolio: '',
    headline: '',
    summary: '',
    visa_status: 'Need Skilled Worker Visa Sponsorship',
    expected_graduation: '',
    work_auth: {
      require_sponsorship_uk: '',
      right_to_work_uk: '',
      expected_graduation: ''
    },
    skills: [],
    education: [],
    experience: [],
    projects: [],
    preferences: {
      preferred_locations: ['London', 'UK', 'Remote'],
      excluded_keywords: []
    },
    raw_cv: ''
  };
}

function findJobById(jobId) {
  return (
    state.jobs.find((j) => j.id === jobId) ||
    state.heroJobs.find((j) => j.id === jobId) ||
    state.customJobs.find((j) => j.id === jobId) ||
    state.applications.find((a) => a.job_id === jobId) ||
    null
  );
}

function handleCloudError(err, fallbackMsg = 'Could not save changes to cloud') {
  console.error(err);
  if (err?.firestoreCode === 'permission-denied') {
    showToast('Finalized Offer/Rejected roles are locked. Delete and re-add if you need to change it.');
    return;
  }
  showToast(err?.originalMessage || fallbackMsg);
}

function renderAuthUi() {
  const user = state.user;
  const signInBtn = $('btnGoogleSignIn');
  const userBox = $('authUserBox');
  const avatar = $('authUserAvatar');
  const nameEl = $('authUserName');

  if (signInBtn && userBox) {
    signInBtn.classList.toggle('hidden', Boolean(user));
    userBox.classList.toggle('hidden', !user);
  }
  if (user) {
    const firstName = String(user.displayName || user.email || 'Account').split(/[\s@]/)[0];
    if (nameEl) nameEl.textContent = firstName;
    if (avatar) {
      if (user.photoURL) {
        avatar.src = user.photoURL;
        avatar.classList.remove('hidden');
      } else {
        avatar.src = '/assets/logo-mark.svg';
        avatar.classList.remove('hidden');
      }
      avatar.alt = firstName;
    }
  }

  $('trackerAuthBanner')?.classList.toggle('hidden', Boolean(user));
  $('profileAuthBanner')?.classList.toggle('hidden', Boolean(user));
  $('adminAdvancedBox')?.classList.toggle('hidden', !state.isAdmin);
  $('pnavAdminLink')?.classList.toggle('hidden', !state.isAdmin);
  document.querySelectorAll('.admin-only-src').forEach((el) => {
    el.classList.toggle('hidden', !state.isAdmin);
  });

  const autosave = $('autosaveStatus');
  if (autosave && !user) {
    autosave.textContent = 'Sign in to save to cloud';
  }
  updateCvNudgeBanner();
}

function updateCvNudgeBanner() {
  const banner = $('cvNudgeBanner');
  if (!banner) return;
  const dismissed = sessionStorage.getItem('dreamjob_cv_nudge_dismissed') === '1';
  const hasSkills = Array.isArray(state.profile?.skills) && state.profile.skills.length > 0;
  banner.classList.toggle('hidden', dismissed || hasSkills);
}

const VISA_PORTAL_DEFAULTS = {
  'Need Skilled Worker Visa Sponsorship': {
    sponsor: 'Yes — require Skilled Worker visa sponsorship for full-time roles.',
    right: 'Eligible to work with employer Skilled Worker sponsorship.'
  },
  'Student Visa (Summer Intern Eligible, Need Grad Sponsorship)': {
    sponsor: 'No for summer internships (Student Visa covers vacation work); Yes for full-time graduate roles.',
    right: 'UK Student Visa — eligible for full-time summer internships and assessed placements.'
  },
  'UK Graduate Route Visa': {
    sponsor: 'No for initial 2-year Graduate Route period; will require Skilled Worker sponsorship long-term.',
    right: 'UK Graduate Route Visa — unrestricted right to work for 2 years.'
  },
  'Have UK Right to Work (No Sponsorship Needed)': {
    sponsor: 'No — I have unrestricted right to work in the UK.',
    right: 'Unrestricted UK Right to Work.'
  }
};

async function triggerGoogleSignIn() {
  const fb = getFb();
  if (!fb) {
    showToast('Cloud sign-in is still loading — please try again in a second.');
    return false;
  }
  try {
    const user = await fb.signInWithGoogle();
    if (!user) return false;
    state.user = user;
    state.isAdmin = fb.isAdmin;
    renderAuthUi();
    showToast(`Signed in as ${user.displayName || user.email}`, 'success');
    return true;
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return false;
    }
    showToast(err?.message || 'Google Sign-In could not complete');
    return false;
  }
}

async function requireSignIn(actionLabel = 'save your progress') {
  if (isSignedIn()) return true;
  showToast(`Sign in with Google to ${actionLabel}`);
  return triggerGoogleSignIn();
}

function exportApplicationsCsv() {
  if (!state.applications.length) {
    showToast('No tracked applications to export yet');
    return;
  }
  const headers = ['Status', 'Company', 'Title', 'Location', 'Category', 'Visa Signal', 'Deadline', 'Applied At', 'Apply URL', 'Notes'];
  const rows = state.applications.map((r) =>
    [r.status, r.company, r.title, r.location, r.role_category, r.visa_signal, r.deadline, r.applied_at, r.apply_url, r.notes]
      .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
      .join(',')
  );
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dreamjob-applications.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const VISA_STAGE_INFO = {
  student: {
    badge: 'Stage 1 · Current Study',
    title: 'UK Student Visa',
    visaStatusValue: 'Student Visa (Summer Intern Eligible, Need Grad Sponsorship)',
    desc: 'Permits full-time summer internships during university holidays and assessed industrial placements without separate sponsorship.',
    cta: 'Show Internships',
    action: () => {
      setVisaValue('Student / Intern Friendly', 'Student / Intern Friendly');
      setActiveSection('internships');
    }
  },
  graduate: {
    badge: 'Stage 2 · Post-Study Bridge',
    title: 'Graduate Route Visa',
    visaStatusValue: 'UK Graduate Route Visa',
    desc: 'Gives eligible UK graduates 2 years (3 for PhD) of unrestricted work authorization while transitioning into a sponsored role.',
    cta: 'Show Graduate Roles',
    action: () => {
      setVisaValue('Any', 'Any visa');
      setActiveSection('graduate');
    }
  },
  skilled: {
    badge: 'Stage 3 · Long-Term Sponsorship',
    title: 'Skilled Worker Visa',
    visaStatusValue: 'Need Skilled Worker Visa Sponsorship',
    desc: 'Long-term employer sponsorship. Recent graduates under 26 or switching from Student/Graduate visas qualify for the UK new-entrant floor.',
    cta: 'Show Sponsored Jobs',
    action: () => {
      setVisaValue('Skilled Worker / Work Visa', 'Skilled Worker / Work Visa');
      setActiveSection('sponsored');
    }
  }
};

const VISA_EXPLAINERS = {
  'Need Skilled Worker Visa Sponsorship':
    'Prioritises employers on the UK Home Office Sponsor Register offering Skilled Worker sponsorship from Day 1, and tailors portal screening answers cleanly.',
  'Student Visa (Summer Intern Eligible, Need Grad Sponsorship)':
    'Highlights Summer Internships and Industrial Placements you can start immediately on a Student Visa, plus 2027 Graduate schemes open to future sponsorship.',
  'UK Graduate Route Visa':
    'Shows you have 2 years of unrestricted right to work after graduation—ideal for Graduate schemes and employers willing to sponsor before expiry.',
  'Have UK Right to Work (No Sponsorship Needed)':
    'Sets screening answers to no visa sponsorship required and removes sponsorship-only caution warnings.',
  'US OPT / Require H-1B Sponsorship':
    'Tailors work-authorization screening answers for US F-1 OPT / STEM OPT graduates seeking H-1B sponsorship.',
  'EU / Global Relocation + Visa Needed':
    'Flags roles offering relocation packages and work-permit sponsorship across the UK and Europe.'
};

const UK_MAP_PINS = [
  { city: 'Edinburgh', x: 52, y: 31, zx: -5, zy: 24 },
  { city: 'Glasgow', x: 42, y: 33, zx: 12, zy: 22 },
  { city: 'Leeds', x: 58, y: 54, zx: -10, zy: -4 },
  { city: 'Manchester', x: 50, y: 58, zx: 0, zy: -8 },
  { city: 'Birmingham', x: 54, y: 69, zx: -5, zy: -22 },
  { city: 'Cambridge', x: 74, y: 72, zx: -26, zy: -25 },
  { city: 'Bristol', x: 46, y: 80, zx: 8, zy: -34 },
  { city: 'London', x: 71, y: 80, zx: -24, zy: -34 }
];

const UK_CITY_PROFILES = {
  London: {
    gradSalary: '£38k – £65k',
    salaryNote: 'Quant & Big Tech often £70k+',
    avgRent: '£950 – £1,450/mo',
    rentNote: 'Zone 2–3 flatshare typical',
    sponsorDensity: 'Very High',
    vibe: 'Europe’s largest FinTech, AI, quant & global graduate-scheme hub with the highest concentration of Skilled Worker sponsors.'
  },
  Manchester: {
    gradSalary: '£30k – £45k',
    salaryNote: 'Strong value vs living costs',
    avgRent: '£650 – £950/mo',
    rentNote: 'City centre / Salford flatshare',
    sponsorDensity: 'High',
    vibe: 'Fast-growing UK tech, media & e-commerce hub with major engineering offices, lively student scene and walkable districts.'
  },
  Edinburgh: {
    gradSalary: '£32k – £48k',
    salaryNote: 'Strong FinTech & AI salaries',
    avgRent: '£700 – £1,050/mo',
    rentNote: 'Central / Leith flatshare',
    sponsorDensity: 'High',
    vibe: 'Leading UK hub for AI research, financial services & scale-ups with historic charm and high quality of life.'
  },
  Cambridge: {
    gradSalary: '£36k – £55k',
    salaryNote: 'DeepTech & AI research premium',
    avgRent: '£750 – £1,100/mo',
    rentNote: 'Cycle-friendly city',
    sponsorDensity: 'High',
    vibe: 'Silicon Fen — world-class AI labs, semiconductors, biotech and R&D engineering 50 mins from London King’s Cross.'
  },
  Bristol: {
    gradSalary: '£31k – £46k',
    salaryNote: 'Aerospace, robotics & FinTech',
    avgRent: '£700 – £1,000/mo',
    rentNote: 'Clifton / Harbourside flatshare',
    sponsorDensity: 'Moderate–High',
    vibe: 'Creative, sunny Southwest tech & engineering city famous for robotics, clean energy, aerospace and independent culture.'
  },
  Birmingham: {
    gradSalary: '£29k – £42k',
    salaryNote: 'Consulting, banking & rail tech',
    avgRent: '£600 – £880/mo',
    rentNote: 'Jewellery Quarter / city centre',
    sponsorDensity: 'Moderate–High',
    vibe: 'Central UK hub for Big 4 consulting, retail banking tech hubs (HSBC, Goldman) and strong nationwide rail links.'
  },
  Leeds: {
    gradSalary: '£29k – £42k',
    salaryNote: 'HealthTech, digital & banking',
    avgRent: '£580 – £850/mo',
    rentNote: 'Very graduate-budget friendly',
    sponsorDensity: 'Moderate',
    vibe: 'Vibrant Northern hub for digital consultancies, FinTech and NHS/HealthTech engineering with affordable living.'
  },
  Glasgow: {
    gradSalary: '£30k – £44k',
    salaryNote: 'Banking tech & software hubs',
    avgRent: '£600 – £880/mo',
    rentNote: 'West End / Finnieston flatshare',
    sponsorDensity: 'Moderate–High',
    vibe: 'Major engineering centres for global banks (JPMorgan, Morgan Stanley, Barclays) plus a friendly music & arts culture.'
  }
};

const PIPELINE_STEPS = ['Saved', 'Applied', 'Interview', 'Offer'];
const KANBAN_STAGES = ['Saved', 'Ready to Apply', 'Applied', 'Assessment / OA', 'Interview', 'Offer'];

const STAGE_META = {
  Saved: { icon: '★', cls: 'st-saved', tint: '#EEF2FF', fg: '#4338CA' },
  'Ready to Apply': { icon: '✦', cls: 'st-ready', tint: '#FEF3C7', fg: '#92400E' },
  Applied: { icon: '✈', cls: 'st-applied', tint: '#DBEAFE', fg: '#1D4ED8' },
  'Assessment / OA': { icon: '⌘', cls: 'st-oa', tint: '#F3E8FF', fg: '#6D28D9' },
  Interview: { icon: '◎', cls: 'st-interview', tint: '#FCE7F3', fg: '#BE185D' },
  Offer: { icon: '✓', cls: 'st-offer', tint: '#D1FAE5', fg: '#065F46' },
  Rejected: { icon: '✕', cls: 'st-rejected', tint: '#FEE2E2', fg: '#B91C1C' }
};

const SUGGESTION_POOL = [
  { label: 'Software Engineering', type: 'Role', target: 'query' },
  { label: 'Quant Developer', type: 'Role', target: 'query' },
  { label: 'Data Science', type: 'Role', target: 'query' },
  { label: 'Product Management', type: 'Role', target: 'query' },
  { label: 'Python', type: 'Skill', target: 'query' },
  { label: 'C++', type: 'Skill', target: 'query' },
  { label: 'TypeScript', type: 'Skill', target: 'query' },
  { label: 'PyTorch', type: 'Skill', target: 'query' },
  { label: 'London', type: 'City', target: 'location' },
  { label: 'Manchester', type: 'City', target: 'location' },
  { label: 'Edinburgh', type: 'City', target: 'location' },
  { label: 'Cambridge', type: 'City', target: 'location' },
  { label: 'Bristol', type: 'City', target: 'location' },
  { label: 'Remote', type: 'Mode', target: 'location' }
];

const SKILL_BANK = [
  'Python', 'JavaScript', 'TypeScript', 'React', 'Node.js', 'SQL', 'PostgreSQL',
  'Java', 'C++', 'C#', 'Go', 'Rust', 'PyTorch', 'TensorFlow', 'Scikit-Learn',
  'Machine Learning', 'LLM / AI', 'Data Analysis', 'Pandas', 'FastAPI', 'Django',
  'AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'Git',
  'Distributed Systems', 'REST APIs', 'GraphQL', 'Quant Research', 'Financial Modeling',
  'Excel / VBA', 'Figma', 'Product Analytics'
];

const $ = (id) => document.getElementById(id);

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function debounce(fn, ms = 180) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function showToast(msg, variant = 'default', { withLogo = false } = {}) {
  const box = $('toastContainer');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  if (withLogo) {
    el.innerHTML = `<img src="/assets/logo-mark.svg" alt="" width="22" height="22" class="toast-logo-mark" /><span>${escapeHtml(msg)}</span>`;
  } else {
    el.textContent = msg;
  }
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translate3d(0, 6px, 0)';
    setTimeout(() => el.remove(), 220);
  }, 2600);
}

// ==========================================
// CUSTOM SELECT UPGRADER (NO NATIVE CONTROLS)
// ==========================================

function closeAllCustomSelects(except = null) {
  document.querySelectorAll('.custom-select').forEach((wrap) => {
    if (wrap === except) return;
    const menu = wrap.querySelector('.cs-menu');
    const trig = wrap.querySelector('.cs-trigger');
    if (menu) menu.classList.add('hidden');
    if (trig) trig.setAttribute('aria-expanded', 'false');
  });
}

function syncCustomSelect(selectEl) {
  if (!selectEl) return;
  const wrap = selectEl._customWrap;
  if (!wrap) return;
  const label = wrap.querySelector('.cs-label');
  const opts = wrap.querySelectorAll('.cs-option');
  const activeOpt = Array.from(selectEl.options).find((o) => o.value === selectEl.value) || selectEl.options[0];
  if (label && activeOpt) label.textContent = activeOpt.textContent;
  opts.forEach((li) => {
    const isSel = li.dataset.value === selectEl.value;
    li.classList.toggle('selected', isSel);
    li.setAttribute('aria-selected', isSel ? 'true' : 'false');
  });
}

function upgradeSelect(selectEl, compact = false) {
  if (!selectEl || selectEl.dataset.upgraded === '1') return;
  selectEl.dataset.upgraded = '1';
  selectEl.classList.add('hidden');

  const wrap = document.createElement('div');
  wrap.className = 'custom-select';
  if (selectEl.style.width) wrap.style.width = selectEl.style.width;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = `cs-trigger${compact ? ' compact' : ''}`;
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const label = document.createElement('span');
  label.className = 'cs-label';
  const curOpt = Array.from(selectEl.options).find((o) => o.value === selectEl.value) || selectEl.options[0];
  label.textContent = curOpt ? curOpt.textContent : '';

  trigger.appendChild(label);
  trigger.insertAdjacentHTML(
    'beforeend',
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>'
  );

  const menu = document.createElement('ul');
  menu.className = 'cs-menu hidden';
  menu.setAttribute('role', 'listbox');

  Array.from(selectEl.options).forEach((opt) => {
    const li = document.createElement('li');
    li.className = `cs-option${opt.value === selectEl.value ? ' selected' : ''}`;
    li.setAttribute('role', 'option');
    li.dataset.value = opt.value;
    li.textContent = opt.textContent;
    li.setAttribute('aria-selected', opt.value === selectEl.value ? 'true' : 'false');
    li.addEventListener('click', (e) => {
      e.stopPropagation();
      selectEl.value = opt.value;
      syncCustomSelect(selectEl);
      menu.classList.add('hidden');
      trigger.setAttribute('aria-expanded', 'false');
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    menu.appendChild(li);
  });

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !menu.classList.contains('hidden');
    closeAllCustomSelects(wrap);
    menu.classList.toggle('hidden', isOpen);
    trigger.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
  });

  wrap.appendChild(trigger);
  wrap.appendChild(menu);
  selectEl.parentNode.insertBefore(wrap, selectEl.nextSibling);
  selectEl._customWrap = wrap;
}

function upgradeAllSelects() {
  document.querySelectorAll('select.upgrade-select').forEach((el) => {
    upgradeSelect(el, el.classList.contains('compact-select'));
  });
}

// ==========================================
// THEME, CURSOR GLOW, CONFETTI & SPARKLES
// ==========================================

function applyTheme(theme) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', mode);
  localStorage.setItem('dreamjob_theme', mode);
  $('themeIconSun')?.classList.toggle('hidden', mode !== 'dark');
  $('themeIconMoon')?.classList.toggle('hidden', mode === 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', mode === 'dark' ? '#0D1226' : '#FAF8F2');
}

function initTheme() {
  const saved = localStorage.getItem('dreamjob_theme') || 'light';
  applyTheme(saved);
  $('themeToggle')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });
}

function initCursorEffects() {
  if (prefersReducedMotion()) return;
  const glow = $('cursorGlow');
  const isFinePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

  let trailLayer = null;
  if (isFinePointer) {
    trailLayer = document.createElement('div');
    trailLayer.className = 'cursor-trail-layer';
    trailLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(trailLayer);
  }

  let lastX = -999;
  let lastY = -999;
  let lastSpawnAt = 0;
  let symbolStep = 0;

  window.addEventListener('pointermove', (e) => {
    if (glow) {
      glow.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
    }
    if (!trailLayer || e.pointerType === 'touch') return;

    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const now = performance.now();
    const dxMove = e.clientX - lastX;
    const dyMove = e.clientY - lastY;
    const dist = Math.hypot(dxMove, dyMove);
    if (dist < 44 || now - lastSpawnAt < 65) return;

    lastX = e.clientX;
    lastY = e.clientY;
    lastSpawnAt = now;

    if (trailLayer.childElementCount >= 22) {
      trailLayer.firstElementChild?.remove();
    }

    const el = document.createElement('span');
    symbolStep += 1;
    const mintAccent = symbolStep % 4 === 0;
    el.className = `cursor-symbol is-pound${mintAccent ? ' is-pound-mint' : ''}`;
    el.textContent = '£';
    const r0 = (Math.random() * 18 - 9).toFixed(1);
    const r1 = (Number(r0) + (Math.random() * 20 - 10)).toFixed(1);
    el.style.setProperty('--r0', `${r0}deg`);
    el.style.setProperty('--r1', `${r1}deg`);

    const scatterX = (Math.random() * 18 - 9).toFixed(1);
    const scatterY = (Math.random() * 14 - 7).toFixed(1);
    const driftX = (Math.random() * 26 - 13).toFixed(1);
    const driftY = (-24 - Math.random() * 18).toFixed(1);

    el.style.setProperty('--sx', `${(e.clientX + Number(scatterX)).toFixed(1)}px`);
    el.style.setProperty('--sy', `${(e.clientY + Number(scatterY)).toFixed(1)}px`);
    el.style.setProperty('--dx', `${driftX}px`);
    el.style.setProperty('--dy', `${driftY}px`);

    trailLayer.appendChild(el);
    setTimeout(() => el.remove(), 800);
  }, { passive: true });

  const stage = $('heroParallaxStage');
  const hero = $('heroSection');
  if (stage && hero) {
    hero.addEventListener('pointermove', (e) => {
      const rect = hero.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      stage.querySelectorAll('.parallax-layer').forEach((layer) => {
        const d = Number(layer.dataset.depth || 0.04);
        layer.style.transform = `translate3d(${(nx * d * 240).toFixed(1)}px, ${(ny * d * 180).toFixed(1)}px, 0)`;
      });
    }, { passive: true });
    hero.addEventListener('pointerleave', () => {
      stage.querySelectorAll('.parallax-layer').forEach((l) => {
        l.style.transform = '';
      });
    });
  }

  initMagneticAndRipple();
}

function initMagneticAndRipple() {
  if (!prefersReducedMotion()) {
    document.addEventListener('pointermove', (e) => {
      const btn = e.target?.closest?.('.magnetic');
      document.querySelectorAll('.magnetic.is-magnetized').forEach((other) => {
        if (other !== btn) {
          other.classList.remove('is-magnetized');
          other.style.transform = '';
        }
      });
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      const dx = ((e.clientX - rect.left) / rect.width - 0.5) * 8;
      const dy = ((e.clientY - rect.top) / rect.height - 0.5) * 6;
      btn.classList.add('is-magnetized');
      btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    }, { passive: true });

    document.addEventListener('pointerdown', (e) => {
      const btn = e.target?.closest?.('.btn');
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const ripple = document.createElement('span');
      ripple.className = 'btn-ripple';
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      btn.appendChild(ripple);
      setTimeout(() => ripple.remove(), 550);
    }, { passive: true });
  }
}

function animateHeroHeadline() {
  const el = $('heroHeadline');
  if (!el || el.dataset.split === '1') return;
  el.dataset.split = '1';
  const words = el.textContent.trim().split(/\s+/);
  el.innerHTML = words
    .map((w, idx) => `<span class="hero-word" style="animation-delay:${idx * 55}ms">${escapeHtml(w)}</span>`)
    .join(' ');
}

function initScrollReveals() {
  const sections = document.querySelectorAll('.reveal-section');
  const revealAllVisible = () => {
    sections.forEach((s) => {
      const r = s.getBoundingClientRect();
      if (r.top < window.innerHeight + 120) s.classList.add('in-view');
    });
  };
  revealAllVisible();

  if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
    sections.forEach((s) => s.classList.add('in-view'));
    return;
  }

  const obs = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0 }
  );
  sections.forEach((s) => obs.observe(s));
  window.addEventListener('scroll', revealAllVisible, { passive: true });
}

function spawnSparkleBurst(anchorEl) {
  if (!anchorEl || prefersReducedMotion()) return;
  const r = anchorEl.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let i = 0; i < 8; i++) {
    const s = document.createElement('span');
    s.className = 'sparkle-burst';
    s.textContent = i % 2 === 0 ? '★' : '✦';
    const angle = (Math.PI * 2 * i) / 8;
    const dist = 20 + Math.random() * 18;
    s.style.left = `${cx}px`;
    s.style.top = `${cy}px`;
    s.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
    s.style.setProperty('--ty', `${Math.sin(angle) * dist}px`);
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 560);
  }
}

function launchConfetti() {
  if (prefersReducedMotion()) return;
  const canvas = $('confettiCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.classList.remove('hidden');

  const colors = ['#6C73E0', '#E9B85A', '#A8D8C4', '#DDE0FA', '#8B92EE'];
  const pieces = Array.from({ length: 48 }, () => ({
    x: window.innerWidth * (0.25 + Math.random() * 0.5),
    y: window.innerHeight * 0.42,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 10 - 3,
    size: 5 + Math.random() * 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.25,
    alpha: 1
  }));

  let frame = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    pieces.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.34;
      p.rot += p.vr;
      if (frame > 35) p.alpha = Math.max(0, p.alpha - 0.03);
      if (p.alpha > 0.02 && p.y < canvas.height + 20) alive = true;
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      ctx.restore();
    });
    frame++;
    if (alive && frame < 90) {
      requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.add('hidden');
    }
  }
  requestAnimationFrame(tick);
}

function spawnTrailSparkle(x, y) {
  const s = document.createElement('span');
  s.className = 'plane-sparkle-trail';
  s.textContent = Math.random() > 0.35 ? '✦' : '•';
  s.style.left = `${x - 6}px`;
  s.style.top = `${y - 8}px`;
  s.style.setProperty('--tx', `${(Math.random() - 0.8) * 20}px`);
  s.style.setProperty('--ty', `${6 + Math.random() * 14}px`);
  document.body.appendChild(s);
  setTimeout(() => s.remove(), 550);
}

function cubicBezierEase(p1x, p1y, p2x, p2y, t) {
  // Fast accurate approximation for cubic-bezier(0.4, 0, 0.2, 1)
  const u = 1 - t;
  const approxX = 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t;
  const s = Math.min(1, Math.max(0, t + (t - approxX) * 0.45));
  const su = 1 - s;
  return 3 * su * su * s * p1y + 3 * su * s * s * p2y + s * s * s;
}

function flyPaperPlaneAlongArc({ sx, sy, cx, cy, dx, dy, duration = 900 }) {
  return new Promise((resolve) => {
    const plane = document.createElement('div');
    plane.className = 'flying-paper-plane';
    plane.innerHTML = '<img src="/assets/paper-plane.svg" alt="" />';
    document.body.appendChild(plane);

    const trailTimer = setInterval(() => {}, 1000);
    clearInterval(trailTimer);

    let lastSparkleAt = 0;
    const supportsOffsetPath =
      typeof CSS !== 'undefined' &&
      CSS.supports('offset-path', 'path("M 0 0 Q 10 10 20 20")') &&
      typeof plane.animate === 'function';

    const quadPt = (p) => {
      const u = 1 - p;
      const x = u * u * sx + 2 * u * p * cx + p * p * dx;
      const y = u * u * sy + 2 * u * p * cy + p * p * dy;
      const tx = 2 * u * (cx - sx) + 2 * p * (dx - cx);
      const ty = 2 * u * (cy - sy) + 2 * p * (dy - cy);
      return { x, y, angleDeg: (Math.atan2(ty, tx) * 180) / Math.PI };
    };

    const startTime = performance.now();
    let sparkleStop = false;

    function tickSparkles(now) {
      if (sparkleStop) return;
      const raw = Math.min(1, (now - startTime) / duration);
      const eased = cubicBezierEase(0.4, 0, 0.2, 1, raw);
      if (now - lastSparkleAt >= 58 && raw < 0.92) {
        lastSparkleAt = now;
        const pt = quadPt(eased);
        spawnTrailSparkle(pt.x, pt.y);
      }
      if (raw < 1) requestAnimationFrame(tickSparkles);
    }

    if (supportsOffsetPath) {
      plane.style.offsetPath = `path("M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${dx.toFixed(1)} ${dy.toFixed(1)}")`;
      plane.style.offsetRotate = 'auto 34deg';
      const anim = plane.animate(
        [
          { offsetDistance: '0%', transform: 'scale(1.05)', opacity: 1 },
          { offsetDistance: '72%', transform: 'scale(0.8)', opacity: 0.95 },
          { offsetDistance: '100%', transform: 'scale(0.32)', opacity: 0 }
        ],
        { duration, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
      );
      requestAnimationFrame(tickSparkles);
      anim.finished
        .catch(() => {})
        .finally(() => {
          sparkleStop = true;
          plane.remove();
          resolve();
        });
      return;
    }

    // Smooth rAF bezier transform fallback (60fps)
    function frame(now) {
      const raw = Math.min(1, (now - startTime) / duration);
      const p = cubicBezierEase(0.4, 0, 0.2, 1, raw);
      const pt = quadPt(p);
      const scale = 1.05 - 0.72 * p;
      const opacity = raw < 0.72 ? 1 : Math.max(0, 1 - (raw - 0.72) / 0.28);
      plane.style.transform = `translate3d(${(pt.x - 19).toFixed(1)}px, ${(pt.y - 19).toFixed(1)}px, 0) rotate(${(pt.angleDeg + 34).toFixed(1)}deg) scale(${scale.toFixed(2)})`;
      plane.style.opacity = String(opacity);
      if (now - lastSparkleAt >= 58 && raw < 0.92) {
        lastSparkleAt = now;
        spawnTrailSparkle(pt.x, pt.y);
      }
      if (raw < 1) {
        requestAnimationFrame(frame);
      } else {
        plane.remove();
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });
}

function launchOfferCelebration() {
  if (prefersReducedMotion()) return;
  const plane = document.createElement('div');
  plane.className = 'flying-paper-plane';
  plane.innerHTML = '<img src="/assets/paper-plane.svg" alt="" />';
  document.body.appendChild(plane);

  const cx = window.innerWidth * 0.5;
  const cy = window.innerHeight * 0.44;
  const radius = Math.min(95, window.innerWidth * 0.16);
  const duration = 950;
  const start = performance.now();
  let lastSparkle = 0;

  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const theta = -Math.PI / 2 + t * Math.PI * 2.25;
    const x = cx + (t - 0.5) * 160 + Math.cos(theta) * radius;
    const y = cy + Math.sin(theta) * radius - t * 40;
    const rot = (theta * 180) / Math.PI + 115;
    const opacity = t < 0.8 ? 1 : Math.max(0, 1 - (t - 0.8) / 0.2);
    plane.style.transform = `translate3d(${(x - 19).toFixed(1)}px, ${(y - 19).toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${(1.15 - t * 0.3).toFixed(2)})`;
    plane.style.opacity = String(opacity);
    if (now - lastSparkle >= 60 && t < 0.85) {
      lastSparkle = now;
      spawnTrailSparkle(x, y);
    }
    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      plane.remove();
      launchConfetti();
    }
  }
  requestAnimationFrame(step);
}

async function triggerPaperPlaneApply({ job, sourceEl = null, cardEl = null, buttonEl = null, fromHero = false, deferCoffeePrompt = false, onApplied = null }) {
  if (!job || state.inFlightIds.has(job.id)) return;

  if (!isValidHttpUrl(job.apply_url)) {
    openDrawer(job.id);
    showToast('This link looks broken. View details.');
    return;
  }

  state.inFlightIds.add(job.id);

  // Open the real application URL synchronously inside the click gesture
  // so popup blockers allow it and background-tab rAF throttling never leaves an about:blank screen.
  const openedTab = window.open(job.apply_url, '_blank', 'noopener,noreferrer');
  if (!openedTab) {
    const a = document.createElement('a');
    a.href = job.apply_url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  if (cardEl) {
    cardEl.classList.add('card-sent-glow');
    setTimeout(() => cardEl.classList.remove('card-sent-glow'), 1800);
  }
  if (buttonEl) {
    buttonEl.classList.remove('primary');
    buttonEl.classList.add('is-sent');
    buttonEl.textContent = 'Sent ✓';
  }

  if (!prefersReducedMotion()) {
    let sx = window.innerWidth * 0.5;
    let sy = window.innerHeight * 0.5;
    if (fromHero) {
      const iso = document.querySelector('.hero-iso-img');
      const r = iso && iso.offsetParent !== null ? iso.getBoundingClientRect() : sourceEl?.getBoundingClientRect();
      if (r && r.width > 0) {
        sx = iso && iso.offsetParent !== null ? r.left + r.width * 0.68 : r.left + r.width * 0.5;
        sy = iso && iso.offsetParent !== null ? r.top + r.height * 0.22 : r.top + r.height * 0.5;
      }
    } else if (sourceEl) {
      const r = sourceEl.getBoundingClientRect();
      sx = r.left + r.width / 2;
      sy = r.top + r.height / 2;
    }
    const dx = Math.max(window.innerWidth - 34, 48);
    const dy = 24;
    const cx = (sx + dx) * 0.5 - 35;
    const cy = Math.min(sy, dy) - 105;

    // Fire-and-forget so tab switching never freezes navigation or locks the button
    flyPaperPlaneAlongArc({ sx, sy, cx, cy, dx, dy, duration: 750 }).catch(() => {});
  }

  setTimeout(() => state.inFlightIds.delete(job.id), 900);

  try {
    const existingApp = getAppForJob(job.id);
    if (fromHero) {
      const keepExisting = existingApp && ['Applied', 'Assessment / OA', 'Interview', 'Offer'].includes(existingApp.status);
      const nextStatus = keepExisting ? existingApp.status : 'Ready to Apply';
      await setJobStatus(job.id, nextStatus, { toast: 'Application on its way', withLogo: true, skipCoffee: true });
      if (!keepExisting) state.pendingHeroApply = job;
    } else if (onApplied) {
      await onApplied();
    } else {
      const nextStatus = existingApp && ['Assessment / OA', 'Interview', 'Offer'].includes(existingApp.status)
        ? existingApp.status
        : 'Applied';
      await setJobStatus(job.id, nextStatus, { toast: 'Application on its way', withLogo: true, skipCoffee: true });
    }
  } catch (_) {}

  trackSiteEvent('apply_click');

  if (!fromHero && !deferCoffeePrompt) {
    schedulePostApplyCoffee(job);
  }

  try {
    const check = await api('/api/jobs/check-url', {
      method: 'POST',
      body: JSON.stringify({ job_id: job.id, url: job.apply_url })
    });
    if (check.expired) {
      showToast(`${job.company} role closed — swapping in next live match.`);
      await Promise.all([loadJobs(false), loadApplications()]);
    }
  } catch (_) {}
}

// ==========================================
// VISA STEPPER, CUSTOM VISA DROPDOWN & COUNT-UP
// ==========================================

function setVisaStage(stageKey) {
  state.visaStage = stageKey;
  localStorage.setItem('dreamjob_visa_stage', stageKey);
  const order = ['student', 'graduate', 'skilled'];
  const targetIdx = order.indexOf(stageKey);
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => {
    const idx = order.indexOf(btn.dataset.stage);
    btn.classList.toggle('completed', idx < targetIdx);
    btn.classList.toggle('active', idx === targetIdx);
  });
}

function openVisaPopover(stageKey) {
  const info = VISA_STAGE_INFO[stageKey];
  if (!info) return;
  setVisaStage(stageKey);
  $('vpBadge').textContent = info.badge;
  $('vpTitle').textContent = info.title;
  $('vpDesc').textContent = info.desc;
  $('vpFilterBtn').textContent = info.cta;
  $('vpFilterBtn').onclick = () => {
    closeVisaPopover();
    info.action();
  };
  $('visaPopover').classList.remove('hidden');
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => {
    btn.setAttribute('aria-expanded', btn.dataset.stage === stageKey ? 'true' : 'false');
  });
}

function closeVisaPopover() {
  $('visaPopover')?.classList.add('hidden');
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
}

function syncVisaStageFromProfile(profile) {
  const savedStage = localStorage.getItem('dreamjob_visa_stage');
  if (savedStage && VISA_STAGE_INFO[savedStage]) {
    setVisaStage(savedStage);
    return;
  }
  const vs = (profile?.visa_status || '').toLowerCase();
  if (vs.includes('student')) setVisaStage('student');
  else if (vs.includes('graduate route')) setVisaStage('graduate');
  else setVisaStage('skilled');
}

function setVisaValue(value, labelText) {
  $('fVisa').value = value;
  $('visaTriggerText').textContent = labelText || value;
  document.querySelectorAll('#visaMenu .cs-option').forEach((opt) => {
    const sel = opt.dataset.value === value;
    opt.classList.toggle('selected', sel);
    opt.setAttribute('aria-selected', sel ? 'true' : 'false');
  });
  $('visaMenu').classList.add('hidden');
  $('visaTrigger').setAttribute('aria-expanded', 'false');
  state.pageLimit = 60;
  loadJobs();
}

function animateCountUp(el, target, immediate = false) {
  if (!el) return;
  const finalVal = Number(target) || 0;
  if (immediate || prefersReducedMotion()) {
    el.textContent = finalVal.toLocaleString();
    return;
  }
  const startVal = Number(el.textContent.replace(/,/g, '')) || 0;
  if (startVal === finalVal) {
    el.textContent = finalVal.toLocaleString();
    return;
  }
  const duration = 600;
  const startTime = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(startVal + (finalVal - startVal) * eased).toLocaleString();
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// ==========================================
// HELPERS: AVATARS, DATES, EXPIRY, RINGS
// ==========================================

function isValidHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function getJobAgeDaysClient(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  const nowUtc = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const postUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.max(0, Math.floor((nowUtc - postUtc) / 86400000));
}

function getDaysUntilClosingClient(closingDate) {
  if (!closingDate) return null;
  const d = new Date(`${String(closingDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((d.getTime() - todayUtc) / 86400000);
}

function isClosingSoon(job) {
  if (job?.closing_soon) return true;
  const days = getDaysUntilClosingClient(job?.closing_date);
  return days !== null && days >= 0 && days <= 7;
}

function isClientJobExpired(job) {
  if (!job || job.is_expired) return true;
  const daysLeft = getDaysUntilClosingClient(job.closing_date);
  if (daysLeft !== null && daysLeft < 0) return true;
  const closedText = /\b(applications?\s+(are\s+)?(now\s+)?closed|no\s+longer\s+accepting\s+applications|position\s+(has\s+been\s+)?filled|role\s+is\s+closed|this\s+job\s+has\s+expired|vacancy\s+closed)\b|🔒/i;
  if (closedText.test(`${job.title || ''} ${(job.description || '').slice(0, 800)}`)) return true;
  if (!job.closing_date) {
    const age = getJobAgeDaysClient(job.posted_at || job.fetched_at);
    if (age !== null && age > 60) return true;
  }
  return false;
}

function formatRelativeDate(dateStr) {
  if (!dateStr) return 'Recently';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Recently';
  const diffDays = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 14) return `${diffDays} days ago`;
  if (diffDays <= 60) {
    const weeks = Math.round(diffDays / 7);
    return weeks <= 1 ? '1 week ago' : `${weeks} weeks ago`;
  }
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function extractCityLabel(location) {
  const raw = String(location || 'UK').trim();
  const firstPart = raw.split(/[/,(;]/)[0].trim();
  return firstPart || raw;
}

function cleanPlainText(raw) {
  return String(raw || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isNewJob(dateStr) {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return false;
  const diffDays = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays >= -1 && diffDays < 4;
}

function getSalaryLabel(salary) {
  const s = String(salary || '').trim();
  if (!s || /^competitive$/i.test(s) || /^unlisted$/i.test(s) || /^n\/a$/i.test(s)) return '';
  return s;
}

function companyInitials(company) {
  const words = String(company || 'DJ').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(company || 'DJ').slice(0, 2).toUpperCase();
}

function companyAvatarBg(company) {
  const palettes = [
    'linear-gradient(135deg, #5B5BF0, #818CF8)',
    'linear-gradient(135deg, #0D9488, #34D399)',
    'linear-gradient(135deg, #D97706, #F5B84B)',
    'linear-gradient(135deg, #7C3AED, #C084FC)',
    'linear-gradient(135deg, #2563EB, #60A5FA)'
  ];
  let hash = 0;
  const str = String(company || '');
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  return palettes[hash % palettes.length];
}

function sponsorBadgeHtml(visa) {
  if (visa === 'Likely Sponsors') {
    return '<span class="badge visa-ok has-tooltip" tabindex="0" data-tooltip="UK Home Office Skilled Worker Sponsor or explicit visa sponsorship.">Likely sponsors</span>';
  }
  if (visa === 'Visa Friendly / Student OK' || visa === 'Student / Intern Friendly') {
    return '<span class="badge visa-ok has-tooltip" tabindex="0" data-tooltip="Summer internship or placement open to UK Student Visa holders.">Student / Intern OK</span>';
  }
  if (visa === 'No Sponsorship' || visa === 'Unlikely / No Sponsorship') {
    return '<span class="badge visa-no has-tooltip" tabindex="0" data-tooltip="Listing indicates permanent UK right-to-work or no sponsorship.">No sponsorship</span>';
  }
  return '<span class="badge visa-check has-tooltip" tabindex="0" data-tooltip="Visa policy not stated in listing—verify on employer careers page.">Check visa</span>';
}

function scoreRingHtml(score, size = 48) {
  const pct = Math.max(0, Math.min(100, Number(score) || 0));
  const r = size === 56 ? 23 : 19;
  const c = +(2 * Math.PI * r).toFixed(2);
  const target = +(c * (1 - pct / 100)).toFixed(2);
  return `
    <div class="score-ring" style="--ring-c:${c}; --ring-target:${target}; width:${size}px; height:${size}px;">
      <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
        <circle class="ring-bg" cx="${size / 2}" cy="${size / 2}" r="${r}"></circle>
        <circle class="ring-fg" cx="${size / 2}" cy="${size / 2}" r="${r}"></circle>
      </svg>
      <div class="ring-val">${pct}%</div>
    </div>
  `;
}

// ==========================================
// TAB NAVIGATION
// ==========================================

function updateTabIndicator() {
  const nav = $('mainTabs');
  const ind = $('tabIndicator');
  const active = nav?.querySelector('.tab.active');
  if (!nav || !ind || !active) return;
  if (active.offsetWidth === 0) return;
  nav.classList.add('has-indicator');
  ind.style.opacity = '1';
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.height = `${active.offsetHeight}px`;
  ind.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
}

function updateNavAppCount(bump = false) {
  const badge = $('navAppCount');
  if (!badge) return;
  const n = state.applications.length;
  badge.textContent = String(n);
  badge.classList.toggle('hidden', n === 0);
  if (bump && n > 0) {
    badge.classList.remove('bump');
    void badge.offsetWidth;
    badge.classList.add('bump');
  }
  requestAnimationFrame(updateTabIndicator);
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  requestAnimationFrame(updateTabIndicator);
  if (tabName === 'tracker') loadApplications();
  if (tabName === 'profile') loadProfile();
  if (tabName === 'studio' && !state.activeStudioJobId) renderStudioEmptyRecent();
}

function setActiveSection(section) {
  state.section = section;
  state.pageLimit = 60;
  document.querySelectorAll('.cat-card').forEach((c) => c.classList.toggle('active', c.dataset.section === section));
  $('btnShowAllSections')?.classList.toggle('active', section === 'all');
  loadJobs();
}

const COFFEE_OPT_OUT_KEY = 'dreamjob_coffee_opt_out';
const COFFEE_APPLY_COUNT_KEY = 'dreamjob_coffee_apply_count';
const COFFEE_DISMISSED_AT_COUNT_KEY = 'dreamjob_coffee_dismissed_at_count';
const COFFEE_DEFAULT_URL = 'https://monzo.me/aravindarigela?h=7LFI3_&account_type=personal';

function isValidGaId(raw = '') {
  return /^G-[A-Z0-9]{4,20}$/.test(String(raw || '').trim().toUpperCase());
}

function initGoogleAnalytics(rawGaId) {
  const gaId = String(rawGaId || '').trim().toUpperCase();
  if (!isValidGaId(gaId) || state.gaInitializedId === gaId) return;
  state.gaInitializedId = gaId;
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }
  if (!document.querySelector(`script[data-dreamjob-ga="${gaId}"]`)) {
    const s = document.createElement('script');
    s.async = true;
    s.dataset.dreamjobGa = gaId;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
    document.head.appendChild(s);
  }
  window.gtag('js', new Date());
  window.gtag('config', gaId);
}

function inferTrafficSource() {
  try {
    const params = new URLSearchParams(window.location.search);
    const utm = params.get('utm_source') || params.get('ref') || '';
    if (utm) return utm.trim().toLowerCase();
  } catch (_) {}
  const ref = String(document.referrer || '').toLowerCase();
  if (!ref) return 'direct';
  if (ref.includes('whatsapp') || ref.includes('wa.me')) return 'whatsapp';
  if (ref.includes('linkedin') || ref.includes('lnkd.in')) return 'linkedin';
  if (ref.includes('instagram')) return 'instagram';
  if (ref.includes('t.me') || ref.includes('telegram')) return 'telegram';
  if (ref.includes('discord')) return 'discord';
  if (ref.includes('google.')) return 'google';
  if (ref.includes('t.co') || ref.includes('twitter') || ref.includes('x.com')) return 'twitter';
  try {
    const host = new URL(ref).hostname;
    if (host && host !== window.location.hostname) return 'other';
  } catch (_) {}
  return 'direct';
}

function trackSiteEvent(eventType, { isUnique = false, source = '' } = {}) {
  try {
    fetch('/api/analytics/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: eventType,
        is_unique: Boolean(isUnique),
        source: source || 'direct'
      }),
      keepalive: true
    }).catch(() => {});
    if (typeof window.gtag === 'function' && eventType !== 'visit') {
      window.gtag('event', eventType);
    }
  } catch (_) {}
}

function trackInitialPageVisit() {
  try {
    if (sessionStorage.getItem('dreamjob_visit_logged') === '1') return;
    sessionStorage.setItem('dreamjob_visit_logged', '1');
    const isUnique = localStorage.getItem('dreamjob_unique_visitor') !== '1';
    if (isUnique) localStorage.setItem('dreamjob_unique_visitor', '1');
    trackSiteEvent('visit', { isUnique, source: inferTrafficSource() });
  } catch (_) {}
}

function renderAdminAnalytics(summary) {
  if (!summary) return;
  const visits = Number(summary.totalVisits ?? summary.totals?.visits ?? 0);
  const unique = Number(summary.uniqueVisitors ?? summary.totals?.uniqueVisitors ?? 0);
  const applies = Number(summary.applyClicks ?? summary.totals?.applyClicks ?? 0);
  const coffees = Number(summary.coffeeClicks ?? summary.totals?.coffeeClicks ?? 0);

  if ($('anVisits')) $('anVisits').textContent = visits.toLocaleString();
  if ($('anUnique')) $('anUnique').textContent = unique.toLocaleString();
  if ($('anApplies')) {
    const conv = visits > 0 ? Math.round((applies / visits) * 100) : 0;
    $('anApplies').textContent = visits > 0 ? `${applies.toLocaleString()} (${conv}%)` : applies.toLocaleString();
  }
  if ($('anCoffees')) $('anCoffees').textContent = coffees.toLocaleString();

  const chartEl = $('adminAnalyticsChart');
  if (chartEl) {
    const daily = Array.isArray(summary.daily) ? summary.daily.slice(-14) : [];
    if (!daily.length) {
      chartEl.innerHTML = '<span class="muted small">Daily visit chart will appear as visitors open DreamJob.</span>';
    } else {
      const maxVal = Math.max(1, ...daily.map((d) => Number(d.visits || 0)));
      chartEl.innerHTML = daily
        .map((d) => {
          const v = Number(d.visits || 0);
          const pct = Math.max(8, Math.round((v / maxVal) * 100));
          const label = String(d.day || '').slice(5);
          return `
            <div class="an-bar-col" title="${escapeHtml(d.day)}: ${v} visits, ${Number(d.applyClicks || 0)} applies">
              <div class="an-bar-fill" style="height:${pct}%"></div>
              <span class="an-bar-lbl">${escapeHtml(label)}</span>
            </div>
          `;
        })
        .join('');
    }
  }

  const srcEl = $('adminAnalyticsSources');
  if (srcEl) {
    const entries = Object.entries(summary.sources || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
    if (!entries.length) {
      srcEl.innerHTML = '<span class="muted small">No visits recorded yet.</span>';
    } else {
      srcEl.innerHTML = entries
        .map(([name, count]) => `
          <span class="an-source-item">
            <strong>${escapeHtml(name)}</strong>
            <span class="muted">${Number(count || 0).toLocaleString()}</span>
          </span>
        `)
        .join('');
    }
  }
}

async function loadAndRenderAdminAnalytics({ showFeedback = false } = {}) {
  if (!state.isAdmin) return;
  const fb = getFb();
  try {
    const idToken = fb ? await fb.getIdToken() : '';
    const headers = idToken ? { Authorization: `Bearer ${idToken}` } : {};
    const res = await fetch('/api/analytics/summary', { headers });
    const serverSummary = res.ok ? await res.json() : null;
    let merged = null;
    if (fb?.syncAndGetAdminAnalytics) {
      try {
        merged = await fb.syncAndGetAdminAnalytics(serverSummary);
      } catch (_) {}
    }
    renderAdminAnalytics(merged || serverSummary);
    if (showFeedback) showToast('Analytics refreshed', 'success');
  } catch (err) {
    if (showFeedback) showToast(err.message || 'Could not load analytics');
  }
}

function getSafeCoffeeUrl() {
  return isValidHttpUrl(state.coffeeUrl) ? state.coffeeUrl : COFFEE_DEFAULT_URL;
}

function syncCoffeeCtaLinks() {
  const safeCoffeeUrl = getSafeCoffeeUrl();
  ['btnBuyCoffeeCta', 'homeBuyCoffeeCta', 'studioBuyCoffeeCta', 'midFeedBuyCoffeeCta'].forEach((id) => {
    const el = $(id);
    if (el) el.href = safeCoffeeUrl;
  });
  return safeCoffeeUrl;
}

function midFeedCoffeeCardHtml() {
  const safeUrl = escapeHtml(getSafeCoffeeUrl());
  return `
    <aside id="midFeedCoffeeCard" class="card home-coffee-card" aria-label="Support DreamJob">
      <div class="home-coffee-left">
        <div class="home-coffee-icon" aria-hidden="true">☕</div>
        <div class="home-coffee-copy">
          <span class="home-coffee-kicker">Built solo in the UK · 100% Free &amp; Ad-Free</span>
          <strong>Found a real sponsored role? Help keep DreamJob running</strong>
          <p class="muted small">Built by Arvind so UK students &amp; international grads don't waste hours on dead or non-sponsoring links. Give whatever you like in 10 seconds via Monzo, Apple Pay or card (no sign-up).</p>
        </div>
      </div>
      <div class="home-coffee-actions">
        <a id="midFeedBuyCoffeeCta" href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="btn coffee-cta magnetic">
          Buy Arvind a coffee ☕
        </a>
        <span class="coffee-pay-meta">Monzo · Apple Pay · Card</span>
      </div>
    </aside>
  `;
}

async function loadSupportConfig() {
  try {
    const cfg = await api('/api/support-config');
    state.coffeeUrl = isValidHttpUrl(cfg?.coffee_url) ? cfg.coffee_url : '';
    syncCoffeeCtaLinks();
    state.gaMeasurementId = isValidGaId(cfg?.ga_measurement_id) ? cfg.ga_measurement_id.toUpperCase() : '';
    if (state.gaMeasurementId) initGoogleAnalytics(state.gaMeasurementId);
  } catch (_) {}
}

function getCoffeeApplyCount() {
  return Number(localStorage.getItem(COFFEE_APPLY_COUNT_KEY) || 0) || 0;
}

function incrementCoffeeApplyCount() {
  const next = getCoffeeApplyCount() + 1;
  localStorage.setItem(COFFEE_APPLY_COUNT_KEY, String(next));
  return next;
}

function shouldAutoPromptCoffee() {
  if (localStorage.getItem(COFFEE_OPT_OUT_KEY) === '1') return false;
  const modal = $('coffeeModal');
  if (modal && !modal.classList.contains('hidden')) return false;
  const dismissedAt = Number(localStorage.getItem(COFFEE_DISMISSED_AT_COUNT_KEY) || 0) || 0;
  if (dismissedAt === 0) return true;
  return getCoffeeApplyCount() - dismissedAt >= 2;
}

function openCoffeeModal(job = null, { manual = false } = {}) {
  const modal = $('coffeeModal');
  if (!modal) return;
  syncCoffeeCtaLinks();

  const titleEl = $('coffeeModalTitle');
  const subEl = $('coffeeModalSub');
  if (titleEl) {
    if (job?.company) {
      titleEl.textContent = `Applied to ${job.company}! Best of luck 🎉`;
    } else if (manual) {
      titleEl.textContent = 'Keep DreamJob brewing ☕';
    } else {
      titleEl.textContent = 'Best of luck with your application!';
    }
  }
  if (subEl) {
    if (job?.title) {
      subEl.textContent = `Your application for ${job.title} is on its way. Built solo by Arvind in the UK so international students & grads never waste hours on dead or non-sponsoring links — give whatever you like in 10 seconds via Monzo, Apple Pay or card (no sign-up).`;
    } else {
      subEl.textContent = 'Built solo by Arvind in the UK to keep visa-sponsored roles, CV tailoring, and tracking 100% free for every student and grad. Give whatever you like in 10 seconds via Monzo, Apple Pay or card (no sign-up).';
    }
  }

  const count = getCoffeeApplyCount();
  const countEl = $('coffeeAppliedCountNote');
  if (countEl) {
    if (count >= 1) {
      countEl.textContent = `✈ ${count} application${count === 1 ? '' : 's'} launched via DreamJob`;
      countEl.classList.remove('hidden');
    } else {
      countEl.classList.add('hidden');
    }
  }

  const adminHint = $('coffeeAdminHint');
  if (adminHint) {
    adminHint.classList.toggle('hidden', !(state.isAdmin && !isValidHttpUrl(state.coffeeUrl)));
  }

  modal.classList.remove('hidden');
}

function closeCoffeeModal({ rememberLater = false, optOut = false } = {}) {
  $('coffeeModal')?.classList.add('hidden');
  if (optOut) {
    localStorage.setItem(COFFEE_OPT_OUT_KEY, '1');
    showToast('Got it — we will not ask again after applying.');
  } else if (rememberLater) {
    localStorage.setItem(COFFEE_DISMISSED_AT_COUNT_KEY, String(getCoffeeApplyCount()));
  }
}

function flushPendingCoffeePrompt() {
  if (!state.pendingCoffeeJob) return;
  if (state.coffeeFallbackTimer) {
    clearTimeout(state.coffeeFallbackTimer);
    state.coffeeFallbackTimer = null;
  }
  const job = state.pendingCoffeeJob;
  state.pendingCoffeeJob = null;
  if (shouldAutoPromptCoffee()) {
    openCoffeeModal(job);
  }
}

function schedulePostApplyCoffee(job, { immediate = false } = {}) {
  incrementCoffeeApplyCount();
  if (!shouldAutoPromptCoffee()) return;
  if (state.coffeeFallbackTimer) {
    clearTimeout(state.coffeeFallbackTimer);
    state.coffeeFallbackTimer = null;
  }
  if (immediate) {
    state.coffeeFallbackTimer = setTimeout(() => {
      state.coffeeFallbackTimer = null;
      if (shouldAutoPromptCoffee()) openCoffeeModal(job);
    }, 450);
    return;
  }
  state.pendingCoffeeJob = job;
  state.coffeeFallbackTimer = setTimeout(() => {
    state.coffeeFallbackTimer = null;
    if (!document.hidden && state.pendingCoffeeJob) {
      flushPendingCoffeePrompt();
    }
  }, 1500);
}

function showConfirmApplyToast(job) {
  const box = $('toastContainer');
  if (!box || !job) return;
  const el = document.createElement('div');
  el.className = 'toast interactive';
  el.innerHTML = `
    <span class="toast-dot"></span>
    <span>Did you apply? Mark as applied</span>
    <button type="button" class="toast-btn yes">Yes</button>
    <button type="button" class="toast-btn no">Not yet</button>
  `;
  const yesBtn = el.querySelector('.toast-btn.yes');
  const noBtn = el.querySelector('.toast-btn.no');
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 220);
  };
  yesBtn.addEventListener('click', async () => {
    dismiss();
    await setJobStatus(job.id, 'Applied', { toast: 'Marked as applied' });
  });
  noBtn.addEventListener('click', dismiss);
  box.appendChild(el);
  setTimeout(dismiss, 15000);
}

// ==========================================
// JOBS: SEARCH, FILTERS, SKELETONS, CARDS, MAP
// ==========================================

function buildJobFilterParams(sectionOverride = null) {
  const params = new URLSearchParams({
    section: sectionOverride || state.section,
    q: $('fQuery').value.trim(),
    category: $('fCategory').value,
    level: $('fLevel').value,
    visaType: $('fVisa').value || 'Any',
    location: $('fLocation').value.trim() || state.mapCity,
    workMode: $('fWorkMode').value,
    exclude: $('fExclude').value.trim(),
    guest: '1'
  });
  const skills = Array.isArray(state.profile?.skills) ? state.profile.skills.slice(0, 40) : [];
  if (skills.length) params.set('profileSkills', skills.join(','));
  if (state.profile?.visa_status) params.set('profileVisa', state.profile.visa_status);
  return params;
}

function updateSelectedCount() {
  const count = state.selectedIds.size;
  $('batchBar').classList.toggle('hidden', count === 0);
  $('batchCountLabel').textContent = `${count} selected`;
}

const LOADER_STATUS_MESSAGES = [
  'Scanning UK graduate & visa-sponsored boards...',
  'Checking UK sponsor signals & active openings...',
  'Filtering out expired deadlines...',
  'Ranking roles to match your skills & visa...'
];

let loaderMsgTimer = null;
let loaderMsgIndex = 0;

function stopLoaderMessageCycle() {
  if (loaderMsgTimer) {
    clearInterval(loaderMsgTimer);
    loaderMsgTimer = null;
  }
}

function startLoaderMessageCycle(initialMessage = null) {
  stopLoaderMessageCycle();
  loaderMsgIndex = 0;
  const el = $('jobsLoaderMsg');
  if (!el) return;
  if (initialMessage) el.textContent = initialMessage;
  if (prefersReducedMotion()) return;
  loaderMsgTimer = setInterval(() => {
    const target = $('jobsLoaderMsg');
    if (!target) {
      stopLoaderMessageCycle();
      return;
    }
    loaderMsgIndex = (loaderMsgIndex + 1) % LOADER_STATUS_MESSAGES.length;
    target.classList.add('is-swapping');
    setTimeout(() => {
      const current = $('jobsLoaderMsg');
      if (!current) return;
      current.textContent = LOADER_STATUS_MESSAGES[loaderMsgIndex];
      current.classList.remove('is-swapping');
    }, 180);
  }, 1750);
}

function setJobsLoadingBar(active) {
  const bar = $('jobsLoadingBar');
  if (!bar) return;
  bar.classList.toggle('is-active', Boolean(active));
  bar.setAttribute('aria-busy', active ? 'true' : 'false');
}

function showSyncingBanner(text = 'Fetching fresh UK roles from live company boards...') {
  const banner = $('syncStatusBanner');
  if (!banner) return;
  banner.className = 'banner banner-syncing';
  banner.innerHTML = `
    <div class="plane-dotted-track" aria-hidden="true">
      <div class="plane-dotted-line"></div>
      <img src="/assets/paper-plane.svg" alt="" class="plane-dotted-mover" />
    </div>
    <span>${escapeHtml(text)}</span>
  `;
}

function renderSkeletonCards(container, count = 6, heading = 'Finding your best UK roles') {
  if (!container) return;
  const loaderHtml = `
    <div class="jobs-loader-stage" role="status" aria-live="polite">
      <div class="jls-flight-scene" aria-hidden="true">
        <svg class="jls-route-svg" viewBox="0 0 360 68" fill="none">
          <path class="jls-arc-bg" d="M 24 50 Q 180 -6 336 44" stroke="currentColor" stroke-width="2" stroke-dasharray="5 6" stroke-linecap="round" />
          <path class="jls-arc-glow" d="M 24 50 Q 180 -6 336 44" stroke="url(#jlsGradDyn)" stroke-width="2.5" stroke-linecap="round" />
          <defs>
            <linearGradient id="jlsGradDyn" x1="24" y1="50" x2="336" y2="44" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#6C73E0" stop-opacity="0.15" />
              <stop offset="50%" stop-color="#6C73E0" stop-opacity="0.95" />
              <stop offset="100%" stop-color="#E9B85A" stop-opacity="0.95" />
            </linearGradient>
          </defs>
          <g class="jls-pin jls-pin-1">
            <circle cx="24" cy="50" r="9" class="jls-pin-ring" />
            <circle cx="24" cy="50" r="4" class="jls-pin-core" />
          </g>
          <g class="jls-pin jls-pin-2">
            <circle cx="180" cy="21" r="9" class="jls-pin-ring" />
            <circle cx="180" cy="21" r="4" class="jls-pin-core" />
          </g>
          <g class="jls-pin jls-pin-3">
            <circle cx="336" cy="44" r="9" class="jls-pin-ring" />
            <circle cx="336" cy="44" r="4" class="jls-pin-core" />
          </g>
        </svg>
        <div class="jls-plane-carrier">
          <img src="/assets/paper-plane.svg" alt="" width="28" height="28" />
          <span class="jls-sparkle s1">✦</span>
          <span class="jls-sparkle s2">✦</span>
        </div>
        <div class="jls-cities">
          <span>London</span>
          <span>Manchester</span>
          <span>Edinburgh</span>
        </div>
      </div>
      <div class="jls-copy">
        <div class="jls-title-row">
          <img src="/assets/logo-mark.svg" alt="" width="22" height="22" class="inline-logo-mark" />
          <strong class="jls-heading">${escapeHtml(heading)}</strong>
        </div>
        <p class="jls-subtitle" id="jobsLoaderMsg">${escapeHtml(LOADER_STATUS_MESSAGES[0])}</p>
        <div class="jls-progress-track" aria-hidden="true">
          <div class="jls-progress-sheen"></div>
        </div>
      </div>
    </div>
  `;
  container.innerHTML =
    loaderHtml +
    Array.from({ length: count })
      .map(
        (_, idx) => `
      <div class="skeleton-card" style="--skel-i:${idx}" aria-hidden="true">
        <div class="skel-head"><div class="skel-id"><div class="skel skel-avatar"></div><div class="skel-lines"><div class="skel skel-title"></div><div class="skel skel-sub"></div></div></div><div class="skel skel-ring"></div></div>
        <div class="skel-tags"><div class="skel skel-tag-lg"></div><div class="skel skel-tag-sm"></div></div>
        <div class="skel skel-foot"></div>
      </div>`
      )
      .join('');
  startLoaderMessageCycle();
}

function getAppForJob(jobId) {
  return state.applications.find((a) => a.job_id === jobId) || null;
}

function jobCardHtml(job, index = 0) {
  const app = getAppForJob(job.id);
  const stage = app?.status || null;
  const isSaved = Boolean(app);
  const isApplied = stage === 'Applied' || stage === 'Assessment / OA' || stage === 'Interview' || stage === 'Offer';
  const isSelected = state.selectedIds.has(job.id);
  const initials = companyInitials(job.company);
  const avatarBg = companyAvatarBg(job.company);
  const salaryLabel = getSalaryLabel(job.salary);
  const postedLabel = formatRelativeDate(job.posted_at || job.fetched_at);
  const delay = Math.min(index, 12) * 28;

  const matchedTags = (job.match?.matchedSkills || []).slice(0, 3);
  const extraMatched = matchedTags
    .map((s) => `<button type="button" class="badge badge-skill-filter" data-skill-filter="${escapeHtml(s)}" title="Filter jobs by ${escapeHtml(s)}">${escapeHtml(s)}</button>`)
    .join('');

  return `
    <article class="job-card" data-job-id="${escapeHtml(job.id)}" style="animation-delay:${delay}ms">
      <div class="job-top">
        <div class="job-identity">
          <button type="button" class="round-selector ${isSelected ? 'selected' : ''}" data-select-id="${escapeHtml(job.id)}" aria-label="Select ${escapeHtml(job.title)} for batch apply">${isSelected ? '✓' : ''}</button>
          <div class="company-avatar" style="background:${avatarBg};">${escapeHtml(initials)}</div>
          <div>
            <h3 class="job-title">${escapeHtml(job.title)}</h3>
            <div class="job-company">${escapeHtml(job.company)} · ${escapeHtml(job.location)}</div>
          </div>
        </div>
        ${scoreRingHtml(job.match?.score || 0)}
      </div>

      <div class="badges">
        ${sponsorBadgeHtml(job.visa_signal)}
        ${isNewJob(job.posted_at) ? '<span class="badge badge-new">New</span>' : ''}
        ${isClosingSoon(job) ? '<span class="badge badge-closing-soon">Closing soon</span>' : ''}
        ${job.closing_date ? `<span class="badge">Closes ${escapeHtml(job.closing_date)}</span>` : ''}
        ${extraMatched}
      </div>

      <div class="job-meta-row">
        ${salaryLabel ? `<span><strong>${escapeHtml(salaryLabel)}</strong></span><span>·</span>` : ''}
        <span>Posted ${escapeHtml(postedLabel)}</span>
        <span>·</span>
        <span>${escapeHtml(job.work_mode || 'Hybrid')}</span>
      </div>

      <div class="job-footer">
        <button class="btn ${isApplied ? 'success applied-state' : 'primary'} small btn-apply-now magnetic" data-job-id="${escapeHtml(job.id)}" type="button">
          ${isApplied ? `✓ ${escapeHtml(stage)}` : 'Apply'}
        </button>
        <div class="icon-actions-row">
          <button class="icon-btn ${isSaved ? 'saved' : ''} btn-save-star has-tooltip" data-job-id="${escapeHtml(job.id)}" data-tooltip="${isSaved ? 'Saved' : 'Save job'}" type="button" aria-label="Save job">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
            </svg>
          </button>
          <button class="icon-btn btn-tailor-cv has-tooltip" data-job-id="${escapeHtml(job.id)}" data-tooltip="Tailor CV" type="button" aria-label="Tailor CV">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </button>
        </div>
      </div>
    </article>
  `;
}

function emptyJobsHtml() {
  return `
    <div class="card empty-state">
      <img src="/assets/empty-isometric.jpg" alt="" class="empty-iso-thumb" />
      <div class="empty-mark-row">
        <img src="/assets/logo-mark.svg" alt="" class="inline-logo-mark" width="26" height="26" />
        <h3 style="margin:0;">No roles match yet</h3>
      </div>
      <p class="muted" style="margin:6px auto 14px;">Try clearing a filter, switching cities, or showing all categories.</p>
      <button class="btn secondary" type="button" onclick="resetAllFilters()">Reset filters</button>
    </div>
  `;
}

function attachCardTilt(el, maxDeg = 3.6) {
  if (!el || prefersReducedMotion()) return;
  const finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  if (!finePointer) return;

  el.addEventListener('pointermove', (e) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const px = x / rect.width - 0.5;
    const py = y / rect.height - 0.5;
    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);
    el.style.setProperty('--rx', `${(-py * maxDeg * 2).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${(px * maxDeg * 2).toFixed(2)}deg`);
    el.classList.add('is-tilting');
  }, { passive: true });

  const resetTilt = () => {
    el.classList.remove('is-tilting');
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };
  el.addEventListener('pointerleave', resetTilt, { passive: true });
  el.addEventListener('pointercancel', resetTilt, { passive: true });
}

function bindJobCardEvents(root) {
  if (!root) return;

  root.querySelectorAll('.job-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      openDrawer(card.dataset.jobId);
    });
    attachCardTilt(card, 3.6);
  });

  root.querySelectorAll('.badge-skill-filter').forEach((tag) => {
    tag.addEventListener('click', (e) => {
      e.stopPropagation();
      const skill = tag.dataset.skillFilter || '';
      if (!skill) return;
      $('fQuery').value = skill;
      state.pageLimit = 60;
      loadJobs(true);
      showToast(`Filtered by skill: ${skill}`, 'success');
    });
  });

  root.querySelectorAll('.round-selector').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.selectId;
      if (state.selectedIds.has(id)) {
        state.selectedIds.delete(id);
        btn.classList.remove('selected');
        btn.textContent = '';
      } else {
        state.selectedIds.add(id);
        btn.classList.add('selected');
        btn.textContent = '✓';
      }
      updateSelectedCount();
    });
  });

  root.querySelectorAll('.btn-save-star').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await requireSignIn('save roles to your private tracker'))) return;
      const jobId = btn.dataset.jobId;
      const existing = getAppForJob(jobId);
      btn.classList.remove('star-pop');
      void btn.offsetWidth;
      btn.classList.add('star-pop');
      try {
        if (existing && existing.status === 'Saved') {
          await getFb().deleteUserApplication(jobId);
          await loadApplications();
          await loadJobs(false);
          showToast('Removed from saved');
        } else {
          spawnSparkleBurst(btn);
          await setJobStatus(jobId, 'Saved', { toast: 'Saved to My Applications' });
        }
      } catch (err) {
        handleCloudError(err, 'Could not update saved role');
      }
    });
  });

  root.querySelectorAll('.btn-tailor-cv').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openStudio(btn.dataset.jobId);
    });
  });

  root.querySelectorAll('.btn-apply-now').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const job = state.jobs.find((j) => j.id === btn.dataset.jobId) || state.heroJobs.find((j) => j.id === btn.dataset.jobId);
      const cardEl = btn.closest('.job-card');
      triggerPaperPlaneApply({
        job,
        sourceEl: btn,
        cardEl,
        buttonEl: btn,
        fromHero: false
      });
    });
  });
}

// ==========================================
// LIVE AUTOMATED HERO FLOATING JOB CARDS
// ==========================================

const UK_HERO_LOC_RE = /\b(united kingdom|uk|england|scotland|wales|northern ireland|london|manchester|birmingham|edinburgh|glasgow|bristol|cambridge|oxford|leeds|brighton|belfast|sheffield|nottingham|newcastle|liverpool|cardiff|southampton|reading|guildford|bath|york|coventry|leicester|exeter|warwick|aberdeen|dundee|swansea|milton keynes)\b/i;
const NON_UK_HERO_REGION_RE = /\b(americas|emea|apac|latam|worldwide|global|usa|united states|u\.s\.|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|d\.c\.|west virginia|wisconsin|wyoming|canada|toronto|vancouver|montreal|ontario|germany|berlin|munich|france|paris|netherlands|amsterdam|ireland|dublin|switzerland|zurich|spain|madrid|italy|milan|india|bangalore|bengaluru|singapore|australia|sydney|melbourne|tokyo|japan|brazil|sao paulo)\b|(?:^|[\s,/(-])(?:us|eu|al|ca|tx|ny|dc|va|wa|ma|il|ga|fl)(?:$|[\s,/)-])/i;

function isUkHeroLocation(location = '') {
  const loc = String(location || '').trim();
  if (!loc) return false;
  if (NON_UK_HERO_REGION_RE.test(loc)) return false;
  return UK_HERO_LOC_RE.test(loc);
}

function selectHeroJobs(listJobs = [], serverHeroJobs = []) {
  const merged = new Map();
  [...serverHeroJobs, ...listJobs].forEach((j) => {
    if (j && !merged.has(j.id)) merged.set(j.id, j);
  });

  const eligible = Array.from(merged.values())
    .filter((j) => {
      if (isClientJobExpired(j)) return false;
      const age = getJobAgeDaysClient(j.posted_at || j.fetched_at);
      if (age !== null && age > 60) return false;
      if (!isUkHeroLocation(j.location)) return false;
      return isValidHttpUrl(j.apply_url);
    })
    .map((j) => {
      let rank = Number(j.match?.score || 0);
      if (j.visa_signal === 'Likely Sponsors') rank += 18;
      else if (j.visa_signal === 'Visa Friendly / Student OK') rank += 12;
      else if (j.visa_signal === 'No Sponsorship') rank -= 30;
      if (isClosingSoon(j)) rank += 20;
      const age = getJobAgeDaysClient(j.posted_at || j.fetched_at);
      if (age !== null && age < 4) rank += 14;
      else if (age !== null && age < 14) rank += 6;
      return { job: j, rank };
    })
    .sort((a, b) => b.rank - a.rank)
    .map((x) => x.job);

  const chosen = [];
  const companies = new Set();
  for (const job of eligible) {
    const key = String(job.company || '').trim().toLowerCase();
    if (!companies.has(key)) {
      companies.add(key);
      chosen.push(job);
      if (chosen.length >= 3) break;
    }
  }
  if (chosen.length < Math.min(3, eligible.length)) {
    const seenIds = new Set(chosen.map((c) => c.id));
    for (const job of eligible) {
      if (seenIds.has(job.id)) continue;
      chosen.push(job);
      seenIds.add(job.id);
      if (chosen.length >= Math.min(3, eligible.length)) break;
    }
  }
  return chosen;
}

function shortSponsorText(visa) {
  if (visa === 'Likely Sponsors') return 'Likely sponsors';
  if (visa === 'Visa Friendly / Student OK') return 'Student OK';
  if (visa === 'No Sponsorship') return 'No sponsor';
  return 'Check visa';
}

function dotClassForVisa(visa) {
  if (visa === 'Likely Sponsors') return 'mint';
  if (visa === 'Visa Friendly / Student OK') return 'gold';
  return 'indigo';
}

function renderHeroFloatingCards(heroJobs) {
  const root = $('heroFloatingCards');
  if (!root) return;
  clearTimeout(state.heroSwapTimer);

  const nextIds = heroJobs.map((j) => j.id);
  const prevIds = state.displayedHeroIds || [];
  const removedIds = prevIds.filter((id) => !nextIds.includes(id));

  const drawCards = (animateIncoming = false) => {
    const prevSet = new Set(prevIds);
    if (!heroJobs.length) {
      root.innerHTML = '';
      state.displayedHeroIds = [];
      return;
    }

    root.innerHTML = heroJobs
      .map((job, idx) => {
        const city = extractCityLabel(job.location);
        const closingSoon = isClosingSoon(job);
        const isSponsored = job.visa_signal === 'Likely Sponsors' || job.visa_signal === 'Visa Friendly / Student OK';
        const shieldTooltip = job.visa_signal === 'Visa Friendly / Student OK' ? 'Student / Intern OK' : 'Likely sponsors';
        const enterCls = animateIncoming && !prevSet.has(job.id) ? ' fc-entering' : '';
        const initials = companyInitials(job.company);
        const avatarBg = companyAvatarBg(job.company);

        return `
          <a class="floating-card hero-job-link fc-pos-${idx}${enterCls}"
             href="${escapeHtml(job.apply_url)}"
             target="_blank"
             rel="noopener noreferrer"
             data-job-id="${escapeHtml(job.id)}"
             data-hero-id="${escapeHtml(job.id)}"
             title="${escapeHtml(job.title)}"
             aria-label="${escapeHtml(job.title)} at ${escapeHtml(job.company)}, ${escapeHtml(city)} (${job.match?.score || 0}% match, opens application page)">
            <div class="fc-head">
              <div class="fc-avatar" style="background:${avatarBg};" aria-hidden="true">${escapeHtml(initials)}</div>
              <div class="fc-title">${escapeHtml(job.title)}</div>
              <span class="fc-ring">${job.match?.score || 0}%</span>
            </div>
            <div class="fc-loc-row">
              <span>${escapeHtml(city)}</span>
              ${
                isSponsored
                  ? `<span class="fc-shield has-tooltip" tabindex="0" data-tooltip="${shieldTooltip}" aria-label="${shieldTooltip}">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z"/></svg>
                    </span>`
                  : ''
              }
              ${closingSoon ? '<span class="fc-urgent">Closing soon</span>' : ''}
            </div>
            <div class="fc-footer-row">
              <span class="fc-apply-pill">Apply ↗</span>
              <span role="button" tabindex="0" class="fc-details-pill" data-hero-details="${escapeHtml(job.id)}" aria-label="View details for ${escapeHtml(job.title)}">Details</span>
            </div>
          </a>
        `;
      })
      .join('');

    state.displayedHeroIds = nextIds;

    root.querySelectorAll('.hero-job-link').forEach((link) => {
      attachCardTilt(link, 3.2);
      link.addEventListener('click', (e) => {
        if (e.target.closest('.fc-details-pill')) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const jobId = link.dataset.jobId;
        const job = heroJobs.find((j) => j.id === jobId);
        const pill = link.querySelector('.fc-apply-pill');
        triggerPaperPlaneApply({
          job,
          sourceEl: link,
          cardEl: link,
          buttonEl: pill,
          fromHero: true
        });
      });
      link.addEventListener('keydown', (e) => {
        if (e.key === ' ' && !e.target.closest('.fc-details-pill')) {
          e.preventDefault();
          link.click();
        }
      });
    });

    root.querySelectorAll('.fc-details-pill').forEach((el) => {
      const triggerDetails = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDrawer(el.dataset.heroDetails);
      };
      el.addEventListener('click', triggerDetails);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') triggerDetails(e);
      });
    });
  };

  if (removedIds.length > 0 && !prefersReducedMotion()) {
    removedIds.forEach((id) => {
      root.querySelector(`.floating-card[data-hero-id="${CSS.escape(id)}"]`)?.classList.add('fc-leaving');
    });
    state.heroSwapTimer = setTimeout(() => drawCards(true), 260);
  } else {
    drawCards(prevIds.length > 0);
  }
}

function renderMapView(cityCounts) {
  const pinsRoot = $('ukMapPins');
  if (pinsRoot) {
    pinsRoot.innerHTML = UK_MAP_PINS.map((pin, idx) => {
      const count = cityCounts?.[pin.city] || 0;
      const isActive = state.mapCity === pin.city;
      return `
        <button type="button" class="map-pin ${isActive ? 'active' : ''}" data-city="${pin.city}"
          style="left:${pin.x}%; top:${pin.y}%; animation-delay:${idx * 55}ms;">
          <span class="map-pin-dot"></span>
          <span>${pin.city}</span>
          <span class="pin-count">${Number(count).toLocaleString()}</span>
          <span class="map-pin-hovercard">${Number(count).toLocaleString()} live ${count === 1 ? 'role' : 'roles'}</span>
        </button>
      `;
    }).join('');

    pinsRoot.querySelectorAll('.map-pin').forEach((btn) => {
      btn.addEventListener('click', () => {
        const city = btn.dataset.city;
        state.mapCity = state.mapCity === city ? '' : city;
        state.pageLimit = 60;
        loadJobs();
      });
    });
  }

  const zoomLayer = $('ukMapZoomLayer');
  const activePin = UK_MAP_PINS.find((p) => p.city === state.mapCity);
  if (zoomLayer) {
    zoomLayer.style.transform = activePin
      ? `scale(1.55) translate(${activePin.zx}%, ${activePin.zy}%)`
      : 'scale(1) translate(0%, 0%)';
  }

  $('mapCityHeading').textContent = state.mapCity ? `${state.mapCity} Roles` : 'All UK & Remote Roles';
  const visibleJobs = state.jobs.slice(0, state.pageLimit);
  $('mapCityCount').textContent = `${state.jobs.length.toLocaleString()} ${state.jobs.length === 1 ? 'role' : 'roles'}`;
  renderCityInsightCard(state.mapCity, state.jobs, cityCounts);
  const mapList = $('mapJobsList');
  if (mapList) {
    mapList.innerHTML = visibleJobs.length ? visibleJobs.map((j, i) => jobCardHtml(j, i)).join('') : emptyJobsHtml();
    bindJobCardEvents(mapList);
  }
}

function renderCityInsightCard(city, jobs, cityCounts) {
  const card = $('mapCityInsightCard');
  if (!card) return;

  if (!city || !UK_CITY_PROFILES[city]) {
    const topCities = Object.keys(UK_CITY_PROFILES)
      .sort((a, b) => (cityCounts?.[b] || 0) - (cityCounts?.[a] || 0))
      .slice(0, 6);
    card.innerHTML = `
      <div class="ci-top">
        <div>
          <h4 class="ci-city-name">Compare UK Tech &amp; Graduate Hubs</h4>
          <p class="ci-vibe">Select a city on the map or pick a hub below to see typical graduate salary, monthly rent, and top live hiring companies.</p>
        </div>
      </div>
      <div class="ci-quick-cities">
        ${topCities
          .map(
            (c) => `<button type="button" class="ci-city-btn" data-jump-city="${escapeHtml(c)}">${escapeHtml(c)} · ${Number(cityCounts?.[c] || 0).toLocaleString()}</button>`
          )
          .join('')}
      </div>
    `;
    card.querySelectorAll('[data-jump-city]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mapCity = btn.dataset.jumpCity;
        state.pageLimit = 60;
        loadJobs();
      });
    });
    return;
  }

  const info = UK_CITY_PROFILES[city];
  const companyCounts = new Map();
  (jobs || []).forEach((j) => {
    const name = String(j.company || '').trim();
    if (!name) return;
    companyCounts.set(name, (companyCounts.get(name) || 0) + 1);
  });
  const topCompanies = Array.from(companyCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name);

  const sponsoredInCity = (jobs || []).filter(
    (j) => j.visa_signal === 'Likely Sponsors' || j.visa_signal === 'Visa Friendly / Student OK'
  ).length;

  card.innerHTML = `
    <div class="ci-top">
      <div>
        <h4 class="ci-city-name">${escapeHtml(city)} · Graduate &amp; Living Snapshot</h4>
        <p class="ci-vibe">${escapeHtml(info.vibe)}</p>
      </div>
      <span class="badge visa-ok">${sponsoredInCity.toLocaleString()} sponsored live</span>
    </div>
    <div class="ci-metrics">
      <div class="ci-metric">
        <span class="ci-metric-lbl">Typical Graduate Pay</span>
        <strong class="ci-metric-val">${escapeHtml(info.gradSalary)}</strong>
        <span class="ci-metric-sub">${escapeHtml(info.salaryNote)}</span>
      </div>
      <div class="ci-metric">
        <span class="ci-metric-lbl">Avg Monthly Rent</span>
        <strong class="ci-metric-val">${escapeHtml(info.avgRent)}</strong>
        <span class="ci-metric-sub">${escapeHtml(info.rentNote)}</span>
      </div>
      <div class="ci-metric">
        <span class="ci-metric-lbl">Visa Sponsor Density</span>
        <strong class="ci-metric-val">${escapeHtml(info.sponsorDensity)}</strong>
        <span class="ci-metric-sub">UK Home Office licensed hubs</span>
      </div>
    </div>
    <div class="ci-bottom">
      <span>Top hiring right now: <span class="ci-companies">${topCompanies.length ? escapeHtml(topCompanies.join(' · ')) : 'Explore live listings below'}</span></span>
      <button type="button" class="btn ghost small" id="btnCiClearCity">Compare all UK cities</button>
    </div>
  `;
  $('btnCiClearCity')?.addEventListener('click', () => {
    state.mapCity = '';
    loadJobs();
  });
}

function applyClientQuickFiltersAndSort(rawList) {
  let list = rawList.filter((j) => !isClientJobExpired(j));
  if (state.quickFilters.has('new')) {
    list = list.filter((j) => isNewJob(j.posted_at));
  }
  if (state.quickFilters.has('closing')) {
    list = list.filter((j) => isClosingSoon(j));
  }
  if (state.quickFilters.has('highmatch')) {
    list = list.filter((j) => Number(j.match?.score || 0) >= 80);
  }
  if (state.sortBy === 'newest') {
    list = [...list].sort((a, b) => String(b.posted_at || b.fetched_at || '').localeCompare(String(a.posted_at || a.fetched_at || '')));
  } else if (state.sortBy === 'closing') {
    list = [...list].sort((a, b) => {
      const da = a.closing_date ? getDaysUntilClosingClient(a.closing_date) : 9999;
      const db = b.closing_date ? getDaysUntilClosingClient(b.closing_date) : 9999;
      return (da ?? 9999) - (db ?? 9999);
    });
  }
  return list;
}

function renderActiveFilterChips() {
  const row = $('activeFiltersRow');
  if (!row) return;
  const chips = [];
  const q = $('fQuery')?.value.trim();
  const loc = $('fLocation')?.value.trim() || state.mapCity;
  const visa = $('fVisa')?.value;
  const cat = $('fCategory')?.value;
  const mode = $('fWorkMode')?.value;
  const exc = $('fExclude')?.value.trim();

  if (q) chips.push({ label: `Search: ${q}`, clear: () => { $('fQuery').value = ''; loadJobs(); } });
  if (loc) chips.push({ label: `Location: ${loc}`, clear: () => { $('fLocation').value = ''; state.mapCity = ''; syncQuickFilterUi(); loadJobs(); } });
  if (visa && visa !== 'Any') chips.push({ label: `Visa: ${visa}`, clear: () => { setVisaValue('Any', 'Any visa'); syncQuickFilterUi(); } });
  if (cat && cat !== 'All') chips.push({ label: `Discipline: ${cat}`, clear: () => { $('fCategory').value = 'All'; syncCustomSelect($('fCategory')); loadJobs(); } });
  if (mode && mode !== 'All') chips.push({ label: `Mode: ${mode}`, clear: () => { $('fWorkMode').value = 'All'; syncCustomSelect($('fWorkMode')); syncQuickFilterUi(); loadJobs(); } });
  if (exc) chips.push({ label: `Exclude: ${exc}`, clear: () => { $('fExclude').value = ''; loadJobs(); } });
  if (state.quickFilters.has('new')) chips.push({ label: 'New (7d)', clear: () => { state.quickFilters.delete('new'); syncQuickFilterUi(); if (state.lastJobsData) renderJobsList(state.lastJobsData); } });
  if (state.quickFilters.has('closing')) chips.push({ label: 'Closing Soon', clear: () => { state.quickFilters.delete('closing'); syncQuickFilterUi(); if (state.lastJobsData) renderJobsList(state.lastJobsData); } });
  if (state.quickFilters.has('highmatch')) chips.push({ label: '80%+ Match', clear: () => { state.quickFilters.delete('highmatch'); syncQuickFilterUi(); if (state.lastJobsData) renderJobsList(state.lastJobsData); } });

  row.classList.toggle('hidden', chips.length === 0);
  row.innerHTML = chips
    .map((c, i) => `<button type="button" class="active-filter-chip" data-af-idx="${i}">${escapeHtml(c.label)} <span aria-hidden="true">×</span></button>`)
    .join('');
  row.querySelectorAll('.active-filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => chips[Number(btn.dataset.afIdx)]?.clear());
  });
}

function syncQuickFilterUi() {
  const locVal = ($('fLocation')?.value || state.mapCity || '').trim().toLowerCase();
  const modeVal = $('fWorkMode')?.value || 'All';
  const visaVal = $('fVisa')?.value || 'Any';
  document.querySelectorAll('#quickFilterBar .qf-chip').forEach((chip) => {
    const key = chip.dataset.qf;
    let active = false;
    if (key === 'london') active = locVal === 'london';
    else if (key === 'remote') active = modeVal === 'Remote';
    else if (key === 'sponsored') active = visaVal === 'Likely Sponsors' || visaVal === 'Skilled Worker / Work Visa';
    else active = state.quickFilters.has(key);
    chip.classList.toggle('active', active);
  });
  renderActiveFilterChips();
}

function renderJobsList(data) {
  stopLoaderMessageCycle();
  state.lastJobsData = data;
  const rawJobs = Array.isArray(data.jobs) ? data.jobs : [];
  const jobs = applyClientQuickFiltersAndSort(rawJobs);
  const { categoryCounts, stats, cityCounts, heroJobs: serverHero } = data;
  state.jobs = jobs;
  state.totalDbRoles = stats?.totalRoles ?? jobs.length;
  state.heroJobs = selectHeroJobs(jobs, Array.isArray(serverHero) ? serverHero : []);
  renderHeroFloatingCards(state.heroJobs);
  syncQuickFilterUi();

  $('countGraduate').textContent = Number(categoryCounts?.graduate ?? 0).toLocaleString();
  $('countSponsored').textContent = Number(categoryCounts?.sponsored ?? 0).toLocaleString();
  $('countInternships').textContent = Number(categoryCounts?.internships ?? 0).toLocaleString();

  [$('statCountTotal'), $('statCountSponsored'), $('statCountCompanies')].forEach((el) => {
    el?.classList.remove('h-stat-loading');
  });
  const immediate = state.firstStatsLoaded;
  animateCountUp($('statCountTotal'), stats?.totalRoles ?? jobs.length, immediate);
  animateCountUp($('statCountSponsored'), stats?.sponsoredRoles ?? categoryCounts?.sponsored ?? 0, immediate);
  animateCountUp($('statCountCompanies'), stats?.companies ?? 0, immediate);
  state.firstStatsLoaded = true;

  const sectionTitle =
    state.section === 'graduate'
      ? 'graduate roles'
      : state.section === 'sponsored'
      ? 'sponsored jobs'
      : state.section === 'internships'
      ? 'internships'
      : 'live UK roles';

  const citySuffix = state.mapCity ? ` in ${state.mapCity}` : '';
  $('resultsCount').textContent = `${jobs.length.toLocaleString()} ${sectionTitle}${citySuffix}`;

  renderMapView(cityCounts);

  const listEl = $('jobsList');
  const internWrap = $('internshipsContainer');
  const bottomCoffeeCard = $('homeCoffeeCard');

  if (state.section === 'internships') {
    listEl.classList.add('hidden');
    internWrap.classList.remove('hidden');
    bottomCoffeeCard?.classList.remove('hidden');

    const summerJobs = jobs.filter((j) => (j.internship_type || 'Internship') === 'Summer Internship');
    const otherJobs = jobs.filter((j) => (j.internship_type || 'Internship') !== 'Summer Internship');

    $('countSummerInternships').textContent = `${summerJobs.length.toLocaleString()} ${summerJobs.length === 1 ? 'role' : 'roles'}`;
    $('countOtherInternships').textContent = `${otherJobs.length.toLocaleString()} ${otherJobs.length === 1 ? 'role' : 'roles'}`;

    const summerList = $('summerInternshipsList');
    const otherList = $('otherInternshipsList');
    summerList.innerHTML = summerJobs.length
      ? summerJobs.slice(0, state.pageLimit).map((j, i) => jobCardHtml(j, i)).join('')
      : emptyJobsHtml();
    otherList.innerHTML = otherJobs.length
      ? otherJobs.slice(0, state.pageLimit).map((j, i) => jobCardHtml(j, i)).join('')
      : emptyJobsHtml();

    bindJobCardEvents(summerList);
    bindJobCardEvents(otherList);
  } else {
    internWrap.classList.add('hidden');
    listEl.classList.remove('hidden');

    if (!jobs.length) {
      bottomCoffeeCard?.classList.remove('hidden');
      listEl.innerHTML = emptyJobsHtml();
    } else {
      bottomCoffeeCard?.classList.add('hidden');
      const slice = jobs.slice(0, state.pageLimit);
      const midSplit = Math.min(6, slice.length);
      const firstHalf = slice.slice(0, midSplit).map((j, i) => jobCardHtml(j, i)).join('');
      const secondHalf = slice.slice(midSplit).map((j, i) => jobCardHtml(j, i + midSplit)).join('');
      let html = `${firstHalf}${midFeedCoffeeCardHtml()}${secondHalf}`;
      if (jobs.length > state.pageLimit) {
        const remaining = jobs.length - state.pageLimit;
        html += `
          <div class="load-more-wrap">
            <button type="button" class="btn secondary magnetic" id="btnLoadMoreJobs">
              Show ${Math.min(60, remaining)} more roles (${remaining.toLocaleString()} remaining)
            </button>
          </div>
        `;
      }
      listEl.innerHTML = html;
      bindJobCardEvents(listEl);
      $('midFeedBuyCoffeeCta')?.addEventListener('click', () => {
        trackSiteEvent('coffee_click');
        setTimeout(() => showToast('Thank you so much for supporting DreamJob! 💛', 'success'), 150);
      });
      $('btnLoadMoreJobs')?.addEventListener('click', () => {
        state.pageLimit += 60;
        renderJobsList(data);
      });
    }
  }

  updateSelectedCount();
  if (state.activeDrawerJobId) refreshDrawerIfOpen();
}

function mergePrivateCustomJobs(data) {
  if (!state.customJobs.length) return data;
  const q = ($('fQuery')?.value || '').trim().toLowerCase();
  const loc = ($('fLocation')?.value || state.mapCity || '').trim().toLowerCase();
  const existingIds = new Set((data.jobs || []).map((j) => j.id));
  const extra = state.customJobs
    .filter((cj) => !existingIds.has(cj.id) && !isClientJobExpired(cj))
    .filter((cj) => {
      if (q) {
        const hay = `${cj.title} ${cj.company} ${cj.description} ${(cj.tags || []).join(' ')}`.toLowerCase();
        if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
      }
      if (loc && !`${cj.location} ${cj.work_mode}`.toLowerCase().includes(loc)) return false;
      return true;
    })
    .map((cj) => {
      const mySkills = Array.isArray(state.profile?.skills) ? state.profile.skills : [];
      const hay = `${cj.title} ${cj.description} ${(cj.tags || []).join(' ')}`.toLowerCase();
      const matchedSkills = mySkills.filter((s) => hay.includes(String(s).toLowerCase()));
      const score = Math.min(96, 58 + matchedSkills.length * 6);
      return {
        ...cj,
        match: {
          score,
          matchedSkills,
          missingSkills: [],
          reasons: ['Saved in your private custom jobs'],
          warnings: []
        }
      };
    });

  if (!extra.length) return data;
  return {
    ...data,
    jobs: [...extra, ...(data.jobs || [])],
    total: (data.total || 0) + extra.length
  };
}

async function loadJobs(withSkeleton = false) {
  const seq = ++state.loadSeq;
  const targetList = state.section === 'internships' ? $('summerInternshipsList') : $('jobsList');
  setJobsLoadingBar(true);
  if (withSkeleton) {
    if ($('resultsCount')) $('resultsCount').textContent = 'Finding matching roles...';
    renderSkeletonCards(targetList, 6);
  }
  try {
    const params = buildJobFilterParams();
    const data = await api(`/api/jobs?${params.toString()}`);
    if (seq !== state.loadSeq) return;
    renderJobsList(mergePrivateCustomJobs(data));
  } catch (err) {
    if (seq !== state.loadSeq) return;
    stopLoaderMessageCycle();
    console.error('Failed to load jobs:', err);
    if (targetList) {
      targetList.innerHTML = `<div class="empty-state"><p>Could not load jobs right now (${escapeHtml(err.message)}).</p><button type="button" class="btn primary small" id="btnRetryLoadJobs">Retry</button></div>`;
      $('btnRetryLoadJobs')?.addEventListener('click', () => loadJobs(true));
    }
  } finally {
    if (seq === state.loadSeq) {
      setJobsLoadingBar(false);
    }
  }
}

function resetAllFilters() {
  state.section = 'all';
  state.quickFilters.clear();
  state.sortBy = 'match';
  if ($('fSort')) {
    $('fSort').value = 'match';
    syncCustomSelect($('fSort'));
  }
  document.querySelectorAll('.cat-card').forEach((c) => c.classList.remove('active'));
  $('fQuery').value = '';
  $('fLocation').value = '';
  $('fCategory').value = 'All';
  syncCustomSelect($('fCategory'));
  $('fWorkMode').value = 'All';
  syncCustomSelect($('fWorkMode'));
  $('fExclude').value = '';
  state.mapCity = '';
  state.pageLimit = 60;
  setVisaValue('Any', 'Any visa');
  syncQuickFilterUi();
}

function initSearchSuggestions() {
  const qEl = $('fQuery');
  const locEl = $('fLocation');
  const menu = $('searchSuggestions');
  if (!qEl || !locEl || !menu) return;
  let activeIdx = -1;

  const applyItem = (item) => {
    if (!item) return;
    if (item.dataset.target === 'location') locEl.value = item.dataset.label;
    else qEl.value = item.dataset.label;
    menu.classList.add('hidden');
    activeIdx = -1;
    state.pageLimit = 60;
    loadJobs();
  };

  const showFor = (val, targetType) => {
    const q = val.trim().toLowerCase();
    const matches = SUGGESTION_POOL.filter(
      (s) => (targetType === 'location' ? s.target === 'location' : true) && (!q || s.label.toLowerCase().includes(q))
    ).slice(0, 6);

    activeIdx = -1;
    if (!matches.length || (!q && document.activeElement !== qEl && document.activeElement !== locEl)) {
      menu.classList.add('hidden');
      return;
    }
    menu.innerHTML = matches
      .map(
        (m, idx) =>
          `<div class="suggestion-item" role="option" data-idx="${idx}" data-label="${escapeHtml(m.label)}" data-target="${m.target}">
            <span>${escapeHtml(m.label)}</span><span class="badge">${m.type}</span>
          </div>`
      )
      .join('');
    menu.classList.remove('hidden');

    menu.querySelectorAll('.suggestion-item').forEach((item) => {
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applyItem(item);
      });
    });
  };

  const handleKeyNav = (e) => {
    const items = Array.from(menu.querySelectorAll('.suggestion-item'));
    if (e.key === 'ArrowDown' && !menu.classList.contains('hidden') && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % items.length;
      items.forEach((it, idx) => it.classList.toggle('kb-active', idx === activeIdx));
    } else if (e.key === 'ArrowUp' && !menu.classList.contains('hidden') && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + items.length) % items.length;
      items.forEach((it, idx) => it.classList.toggle('kb-active', idx === activeIdx));
    } else if (e.key === 'Enter') {
      if (!menu.classList.contains('hidden') && activeIdx >= 0 && items[activeIdx]) {
        e.preventDefault();
        applyItem(items[activeIdx]);
      } else {
        menu.classList.add('hidden');
        state.pageLimit = 60;
        loadJobs(true);
        $('categoryCards')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  qEl.addEventListener('focus', () => showFor(qEl.value, 'query'));
  locEl.addEventListener('focus', () => showFor(locEl.value, 'location'));
  qEl.addEventListener('keydown', handleKeyNav);
  locEl.addEventListener('keydown', handleKeyNav);
  qEl.addEventListener('input', debounce(() => {
    showFor(qEl.value, 'query');
    state.pageLimit = 60;
    loadJobs();
  }, 150));
  locEl.addEventListener('input', debounce(() => {
    state.mapCity = '';
    showFor(locEl.value, 'location');
    state.pageLimit = 60;
    loadJobs();
  }, 150));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.hero-search-wrap')) menu.classList.add('hidden');
  });
}

function initCategoryInteractions() {
  document.querySelectorAll('#categoryCards .cat-card').forEach((card) => {
    card.addEventListener('click', () => setActiveSection(card.dataset.section));

    const video = card.querySelector('.cat-hover-video');
    if (video) {
      video.addEventListener('loadeddata', () => video.classList.add('has-video'));
    }

    if (!prefersReducedMotion()) {
      card.addEventListener('pointermove', (e) => {
        const rect = card.getBoundingClientRect();
        const rx = ((e.clientY - rect.top) / rect.height - 0.5) * -7;
        const ry = ((e.clientX - rect.left) / rect.width - 0.5) * 7;
        card.style.transform = `perspective(700px) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg) translate3d(0, -3px, 0)`;
      });
      card.addEventListener('pointerenter', () => {
        if (video?.classList.contains('has-video')) video.play().catch(() => {});
      });
      card.addEventListener('pointerleave', () => {
        card.style.transform = '';
        if (video?.classList.contains('has-video')) video.pause();
      });
    }
  });
}

function setViewMode(mode) {
  state.viewMode = mode;
  const toggle = $('viewToggle');
  toggle?.classList.toggle('map-active', mode === 'map');
  toggle?.querySelectorAll('.vt-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === mode));
  $('listViewContainer').classList.toggle('hidden', mode !== 'list');
  $('mapViewContainer').classList.toggle('hidden', mode !== 'map');
}

// ==========================================
// SPRING DRAWER WITH MOVING PLANE & BARS
// ==========================================

function renderDrawerPipeline(jobId, activeStatus) {
  const idx = PIPELINE_STEPS.indexOf(activeStatus);
  const progressPct = idx < 0 ? 0 : (idx / (PIPELINE_STEPS.length - 1)) * 100;
  $('drawerPlaneFill').style.width = `${progressPct}%`;
  $('drawerTrackPlane').style.left = `${progressPct}%`;

  document.querySelectorAll('#drawerPipeline .pipe-step').forEach((btn, i) => {
    btn.classList.toggle('done', idx >= 0 && i < idx);
    btn.classList.toggle('current', i === idx);
    btn.onclick = async () => {
      await setJobStatus(jobId, btn.dataset.pipe, { toast: `Moved to ${btn.dataset.pipe}` });
      launchMilestoneCelebration(btn.dataset.pipe);
      renderDrawerPipeline(jobId, btn.dataset.pipe);
    };
  });
}

function openDrawer(jobId) {
  const job = state.jobs.find((j) => j.id === jobId) || state.heroJobs.find((j) => j.id === jobId);
  if (!job) return;
  state.activeDrawerJobId = jobId;

  const avatar = $('drawerAvatar');
  avatar.textContent = companyInitials(job.company);
  avatar.style.background = companyAvatarBg(job.company);
  $('drawerTitle').textContent = job.title;
  $('drawerMeta').textContent = `${job.company} · ${job.location} · ${job.work_mode || 'Hybrid'}`;

  const totalScore = job.match?.score || 0;
  $('drawerScoreRing').innerHTML = scoreRingHtml(totalScore, 56);

  const matched = job.match?.matchedSkills || [];
  const missing = job.match?.missingSkills || [];
  const skillPct = matched.length + missing.length > 0
    ? Math.round((matched.length / (matched.length + missing.length)) * 100)
    : Math.min(95, totalScore + 10);
  const visaPct = job.visa_signal === 'No Sponsorship' ? 20 : job.visa_signal === 'Check Job Page' ? 60 : 95;
  const stagePct = job.level === 'Graduate' || job.level === 'Internship' || job.level === 'Industrial Placement' ? 92 : 78;

  $('drawerBars').innerHTML = [
    { label: 'Skills', val: skillPct },
    { label: 'Visa fit', val: visaPct },
    { label: 'Stage', val: stagePct }
  ]
    .map(
      (b) => `
      <div class="mb-row">
        <span>${b.label}</span>
        <div class="mb-rail"><div class="mb-fill" style="width:${b.val}%"></div></div>
        <strong>${b.val}%</strong>
      </div>
    `
    )
    .join('');

  setTimeout(() => {
    document.querySelectorAll('#drawerBars .mb-fill').forEach((el) => el.classList.add('filled'));
  }, 40);

  const app = getAppForJob(jobId);
  renderDrawerPipeline(jobId, app?.status || '');

  const salary = getSalaryLabel(job.salary);
  $('drawerBadges').innerHTML = `
    ${sponsorBadgeHtml(job.visa_signal)}
    ${isClosingSoon(job) ? '<span class="badge badge-closing-soon">Closing soon</span>' : ''}
    <span class="badge">${escapeHtml(job.role_category || 'General')}</span>
    ${salary ? `<span class="badge">${escapeHtml(salary)}</span>` : ''}
    ${job.closing_date ? `<span class="badge">Closes ${escapeHtml(job.closing_date)}</span>` : ''}
  `;
  $('drawerVisaInfo').textContent = (job.match?.reasons || []).concat(job.match?.warnings || []).join(' · ') || 'Review employer visa details before applying.';
  renderDrawerVisaChecker(job);

  $('drawerMatchedSkills').innerHTML = matched.length
    ? matched.map((s) => `<span class="badge visa-ok">✓ ${escapeHtml(s)}</span>`).join('')
    : '<span class="muted small">No direct skill keyword overlaps found yet.</span>';

  $('drawerMissingSkills').innerHTML = missing.slice(0, 6).map((s) => `<span class="badge badge-missing">${escapeHtml(s)}</span>`).join('');
  if (missing.length) {
    $('drawerSkillTip').textContent = `Tip: If you have experience with ${missing.slice(0, 3).join(', ')}, add them in My CV & Profile to raise your match score.`;
    $('drawerSkillTip').classList.remove('hidden');
  } else {
    $('drawerSkillTip').classList.add('hidden');
  }

  renderJobContactCard($('drawerContactCard'), job);
  renderDescriptionWithContacts($('drawerDesc'), job);
  $('drawerTailorBtn').onclick = () => {
    closeDrawer();
    openStudio(job.id);
  };
  $('drawerApplyBtn').onclick = () => {
    const btn = $('drawerApplyBtn');
    triggerPaperPlaneApply({
      job,
      sourceEl: btn,
      buttonEl: btn,
      onApplied: async () => {
        await setJobStatus(job.id, 'Applied', { toast: 'Application on its way', withLogo: true, skipCoffee: true });
        renderDrawerPipeline(job.id, 'Applied');
      }
    });
  };

  $('drawerBackdrop').classList.remove('hidden');
  $('jobDrawer').classList.remove('hidden');
  requestAnimationFrame(() => $('jobDrawer').classList.add('open'));
}

function closeDrawer() {
  state.activeDrawerJobId = null;
  $('jobDrawer').classList.remove('open');
  $('drawerBackdrop').classList.add('hidden');
  setTimeout(() => {
    if (!state.activeDrawerJobId) $('jobDrawer').classList.add('hidden');
  }, 280);
}

function refreshDrawerIfOpen() {
  if (!state.activeDrawerJobId) return;
  const app = getAppForJob(state.activeDrawerJobId);
  renderDrawerPipeline(state.activeDrawerJobId, app?.status || '');
}

// ==========================================
// HR & HIRING MANAGER CONTACT EXTRACTOR
// ==========================================

const ATS_AND_BOARD_HOSTS = [
  'greenhouse.io', 'lever.co', 'ashbyhq.com', 'myworkdayjobs.com', 'workday.com',
  'smartrecruiters.com', 'icims.com', 'bamboohr.com', 'workable.com', 'reed.co.uk',
  'adzuna.co.uk', 'adzuna.com', 'linkedin.com', 'indeed.co.uk', 'indeed.com',
  'arbeitnow.com', 'remotive.com', 'github.com', 'recruitee.com', 'breezy.hr',
  'jobvite.com', 'taleo.net', 'successfactors.com', 'successfactors.eu', 'ultipro.com',
  'jazzhr.com', 'glassdoor.co.uk', 'glassdoor.com', 'totaljobs.com', 'cv-library.co.uk',
  'gradcracker.com', 'brightnetwork.co.uk', 'targetjobs.co.uk', 'otta.com', 'welcometothejungle.com',
  'pinpointhq.com', 'teamtailor.com', 'rippling.com', 'personio.de', 'personio.com', 'comeet.com'
];

const FREEMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'outlook.com',
  'hotmail.com', 'hotmail.co.uk', 'live.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com'
]);

const KNOWN_UK_COMPANY_DOMAINS = {
  monzo: 'monzo.com',
  revolut: 'revolut.com',
  wise: 'wise.com',
  transferwise: 'wise.com',
  deliveroo: 'deliveroo.co.uk',
  deepmind: 'deepmind.com',
  'google deepmind': 'deepmind.com',
  stripe: 'stripe.com',
  palantir: 'palantir.com',
  cloudflare: 'cloudflare.com',
  citadel: 'citadel.com',
  'citadel securities': 'citadelsecurities.com',
  'jane street': 'janestreet.com',
  'two sigma': 'twosigma.com',
  'goldman sachs': 'gs.com',
  jpmorgan: 'jpmorgan.com',
  'jp morgan': 'jpmorgan.com',
  'j.p. morgan': 'jpmorgan.com',
  barclays: 'barclays.co.uk',
  hsbc: 'hsbc.com',
  lloyds: 'lloydsbanking.com',
  'lloyds banking group': 'lloydsbanking.com',
  natwest: 'natwestgroup.com',
  arm: 'arm.com',
  darktrace: 'darktrace.com',
  ocado: 'ocadogroup.com',
  'ocado technology': 'ocadogroup.com',
  skyscanner: 'skyscanner.net',
  'starling bank': 'starlingbank.com',
  starling: 'starlingbank.com',
  'checkout.com': 'checkout.com',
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
  sainsburys: 'sainsburys.co.uk',
  "sainsbury's": 'sainsburys.co.uk',
  bt: 'bt.com',
  vodafone: 'vodafone.com',
  sky: 'sky.uk',
  expediagroup: 'expediagroup.com',
  expedia: 'expediagroup.com',
  trainline: 'thetrainline.com',
  'just eat': 'justeattakeaway.com',
  zoopla: 'zoopla.co.uk',
  rightmove: 'rightmove.co.uk',
  autotrader: 'autotrader.co.uk',
  'auto trader': 'autotrader.co.uk',
  canva: 'canva.com',
  notion: 'makenotion.com',
  linear: 'linear.app',
  vercel: 'vercel.com',
  supabase: 'supabase.io',
  intercom: 'intercom.com',
  paddle: 'paddle.com',
  multiverse: 'multiverse.io',
  tractable: 'tractable.ai',
  elevenlabs: 'elevenlabs.io',
  mistral: 'mistral.ai',
  isomorphic: 'isomorphiclabs.com',
  'isomorphic labs': 'isomorphiclabs.com',
  'g-research': 'gresearch.com',
  'man group': 'man.com',
  optiver: 'optiver.com',
  'jump trading': 'jumptrading.com',
  'hudson river trading': 'hudson-trading.com',
  'morgan stanley': 'morganstanley.com',
  'bank of america': 'bofa.com',
  ubs: 'ubs.com',
  citi: 'citi.com',
  blackrock: 'blackrock.com',
  visa: 'visa.com',
  mastercard: 'mastercard.com',
  americanexpress: 'aexp.com',
  'american express': 'aexp.com',
  accenture: 'accenture.com',
  capgemini: 'capgemini.com',
  ibm: 'ibm.com',
  oracle: 'oracle.com',
  salesforce: 'salesforce.com',
  sap: 'sap.com',
  cisco: 'cisco.com',
  nvidia: 'nvidia.com',
  amd: 'amd.com',
  apple: 'apple.com',
  netflix: 'netflix.com',
  uber: 'uber.com',
  airbnb: 'airbnb.com',
  atlassian: 'atlassian.com',
  shopify: 'shopify.com',
  twilio: 'twilio.com',
  snowflake: 'snowflake.com',
  databricks: 'databricks.com'
};

function classifyExtractedEmail(email) {
  const local = String(email || '').split('@')[0].toLowerCase();
  if (/(career|job|recruit|talent|hiring|hr|people|grad|earlycareer|campus|intern|university)/.test(local)) {
    return 'Recruiting / HR (in job post)';
  }
  if (/(access|accommodat|adjust|disabilit|inclusion)/.test(local)) {
    return 'Candidate Support / Adjustments (in job post)';
  }
  if (/^[a-z]+[._-][a-z]+$/.test(local)) {
    return 'Direct Contact (in job post)';
  }
  return 'Listed in Job Description';
}

function resolveOfficialCompanyDomain(job, verifiedEmails = []) {
  for (const item of verifiedEmails) {
    const dom = String(item.email || '').split('@')[1]?.toLowerCase();
    if (dom && !FREEMAIL_DOMAINS.has(dom) && !ATS_AND_BOARD_HOSTS.some((h) => dom === h || dom.endsWith(`.${h}`))) {
      return dom;
    }
  }

  const companyNorm = String(job?.company || '')
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|inc|llc|llp|uk|group|technologies|technology|corp|corporation)\b/g, '')
    .replace(/[^a-z0-9.&'\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (companyNorm && KNOWN_UK_COMPANY_DOMAINS[companyNorm]) {
    return KNOWN_UK_COMPANY_DOMAINS[companyNorm];
  }
  const fullNorm = String(job?.company || '').toLowerCase().trim();
  if (fullNorm && KNOWN_UK_COMPANY_DOMAINS[fullNorm]) {
    return KNOWN_UK_COMPANY_DOMAINS[fullNorm];
  }
  for (const [key, dom] of Object.entries(KNOWN_UK_COMPANY_DOMAINS)) {
    if (key.length >= 4 && (companyNorm === key || fullNorm.startsWith(`${key} `))) {
      return dom;
    }
  }

  if (job?.apply_url && isValidHttpUrl(job.apply_url)) {
    try {
      const host = new URL(job.apply_url).hostname.toLowerCase();
      const isBoard = ATS_AND_BOARD_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
      if (!isBoard) {
        return host.replace(/^(?:www|careers|jobs|apply|boards|join|talent|uk|en|work|recruiting)\./i, '');
      }
    } catch (_) {}
  }

  return '';
}

function inferHiringManagerTitle(job, reportingTo = '') {
  if (reportingTo) return reportingTo;
  const cat = String(job?.role_category || '').toLowerCase();
  const title = String(job?.title || '').toLowerCase();
  if (/data|ml|machine learning|ai|analytics|scientist/.test(cat + ' ' + title)) return 'Head of Data OR Data Science Manager';
  if (/quant|trading|research/.test(cat + ' ' + title)) return 'Head of Quantitative Research OR Quant Lead';
  if (/product|pm\b/.test(cat + ' ' + title)) return 'Head of Product OR Product Manager';
  if (/design|ux|ui/.test(cat + ' ' + title)) return 'Head of Design OR Design Manager';
  if (/finance|bank|audit|consult|accounting/.test(cat + ' ' + title)) return 'Hiring Manager OR Talent Acquisition';
  if (/cyber|security|cloud|devops|infra/.test(cat + ' ' + title)) return 'Head of Security OR Infrastructure Manager';
  return 'Engineering Manager OR Head of Engineering';
}

function extractJobContacts(job) {
  const rawDesc = cleanPlainText(job?.description || '');
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const ignoredLocalRe = /^(?:no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce|privacy|dpo|gdpr|legal|unsubscribe|support)$/i;
  const ignoredDomainRe = /^(?:example\.com|test\.com|domain\.com|email\.com|company\.com|yourdomain\.com|sentry\.io|w3\.org)$/i;

  const seen = new Set();
  const verifiedEmails = [];
  let match;
  while ((match = emailRegex.exec(rawDesc)) !== null) {
    const cleaned = match[0].replace(/[.,;:!?)]+$/, '');
    const lower = cleaned.toLowerCase();
    const [local, dom] = lower.split('@');
    if (!local || !dom || seen.has(lower)) continue;
    if (ignoredLocalRe.test(local) || ignoredDomainRe.test(dom)) continue;
    if (/\.(png|jpg|jpeg|svg|gif|webp|css|js)$/i.test(dom)) continue;
    seen.add(lower);
    verifiedEmails.push({
      email: cleaned,
      label: classifyExtractedEmail(cleaned),
      verified: true
    });
  }

  // Sort recruiting/direct emails ahead of support/adjustments
  verifiedEmails.sort((a, b) => {
    const score = (x) => (x.label.includes('Recruiting') ? 0 : x.label.includes('Direct') ? 1 : 2);
    return score(a) - score(b);
  });

  // Extract explicit contact person or reporting manager role mentioned in description
  let namedContact = '';
  const nameMatch = rawDesc.match(/(?:hiring manager|recruiter|talent partner|contact person|reach out to|contact)\s*[:\-]?\s+([A-Z][a-z]{1,18}\s+[A-Z][a-z]{1,22})\b/);
  if (nameMatch && !/^(?:Our Team|The Team|Human Resources|Talent Acquisition|United Kingdom|Your Application)$/i.test(nameMatch[1])) {
    namedContact = nameMatch[1].trim();
  }

  let reportingTo = '';
  const reportMatch = rawDesc.match(/report(?:ing|s)?\s+(?:directly\s+)?to\s+(?:the\s+|our\s+)?([A-Z][A-Za-z&/\-\s]{3,42}?)(?=[.,;\n]|(?:\s+(?:and|who|in|at|based|to)\b))/);
  if (reportMatch) {
    reportingTo = reportMatch[1].trim();
  }

  const domain = resolveOfficialCompanyDomain(job, verifiedEmails);
  const isEarlyCareer = /graduate|intern|placement|student|junior|entry/i.test(`${job?.level || ''} ${job?.title || ''}`);

  const suggestedEmails = [];
  if (!verifiedEmails.length && domain) {
    if (isEarlyCareer) {
      suggestedEmails.push({ email: `earlycareers@${domain}`, label: 'Common Early Careers inbox (unverified)', verified: false });
      suggestedEmails.push({ email: `careers@${domain}`, label: 'Common Recruiting inbox (unverified)', verified: false });
    } else {
      suggestedEmails.push({ email: `careers@${domain}`, label: 'Common Recruiting inbox (unverified)', verified: false });
      suggestedEmails.push({ email: `talent@${domain}`, label: 'Common Talent inbox (unverified)', verified: false });
    }
  }

  const company = String(job?.company || '').trim();
  const city = extractCityLabel(job?.location || '');
  const cityPart = city && city !== 'United Kingdom' && city !== 'Remote' ? ` ${city}` : ' UK';

  const recruiterQuery = isEarlyCareer
    ? `"${company}" ("Early Careers" OR "University Recruiter" OR "Campus Recruiter" OR "Talent Acquisition")${cityPart}`
    : `"${company}" ("Recruiter" OR "Talent Acquisition" OR "People Partner")${cityPart}`;
  const managerRole = inferHiringManagerTitle(job, reportingTo);
  const managerQuery = namedContact
    ? `"${namedContact}" "${company}"`
    : `"${company}" (${managerRole})${cityPart}`;

  return {
    verifiedEmails: verifiedEmails.slice(0, 3),
    suggestedEmails,
    namedContact,
    reportingTo,
    domain,
    linkedinRecruiterUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(recruiterQuery)}`,
    linkedinManagerUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(managerQuery)}`
  };
}

function buildOutreachDrafts(job, contactInfo) {
  const p = state.profile || {};
  const senderName = (p.full_name || state.user?.displayName || '[Your Name]').trim();
  const matched = (job?.match?.matchedSkills || []).slice(0, 3);
  const skillsLine = matched.length
    ? `my background in ${matched.join(', ')}`
    : (p.headline ? `my background as a ${p.headline}` : 'my relevant technical and academic background');
  const greeting = contactInfo?.namedContact ? `Hi ${contactInfo.namedContact.split(' ')[0]},` : `Hi ${job.company} Recruiting Team,`;
  const links = [p.linkedin, p.github, p.portfolio].filter(Boolean).slice(0, 2);
  const linksLine = links.length ? `\nProfile: ${links.join(' | ')}` : '';
  const subject = `Application Inquiry: ${job.title} — ${senderName}`;
  const emailBody = `${greeting}\n\nI recently applied for the ${job.title} role at ${job.company} (${extractCityLabel(job.location)}) and wanted to reach out directly. With ${skillsLine}, I'm excited about the opportunity to contribute to the team.\n\nWould you be able to share any insight into the hiring timeline or the best contact for this role? Happy to share my tailored CV directly.\n\nBest regards,\n${senderName}${linksLine}`;

  const shortGreeting = contactInfo?.namedContact ? `Hi ${contactInfo.namedContact.split(' ')[0]},` : 'Hi there,';
  let linkedinNote = `${shortGreeting} I'm applying for the ${job.title} role at ${job.company} and would love to connect. I bring experience in ${matched.length ? matched.slice(0, 2).join(' & ') : 'this space'} and would appreciate any tips on the team or hiring process. Thanks! — ${senderName}`;
  if (linkedinNote.length > 290) {
    linkedinNote = `${shortGreeting} Applying for ${job.title} at ${job.company} and would love to connect! Strong match on ${matched[0] || 'key requirements'}—would really appreciate any advice on the role. — ${senderName}`.slice(0, 290);
  }

  return { subject, emailBody, linkedinNote };
}

function buildMailtoHref(email, subject, body) {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function renderDescriptionWithContacts(container, job) {
  if (!container) return;
  const text = cleanPlainText(job?.description) || 'Open the employer portal for full requirements.';
  const contactInfo = extractJobContacts(job);
  const drafts = buildOutreachDrafts(job, contactInfo);

  container.textContent = '';
  const emailRe = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  let lastIndex = 0;
  let m;
  while ((m = emailRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    const rawEmail = m[1];
    const cleanEmail = rawEmail.replace(/[.,;:!?)]+$/, '');
    const trailing = rawEmail.slice(cleanEmail.length);
    const a = document.createElement('a');
    a.className = 'drawer-desc-email';
    a.href = buildMailtoHref(cleanEmail, drafts.subject, drafts.emailBody);
    a.textContent = cleanEmail;
    a.title = `Email ${cleanEmail}`;
    container.appendChild(a);
    if (trailing) container.appendChild(document.createTextNode(trailing));
    lastIndex = m.index + rawEmail.length;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function renderLiveLookupResults(liveRoot, data, job, baseDrafts) {
  if (!liveRoot) return;
  if (!data) {
    liveRoot.innerHTML = '';
    liveRoot.classList.add('hidden');
    return;
  }
  liveRoot.classList.remove('hidden');

  if (!data.configured) {
    liveRoot.innerHTML = `
      <div class="contact-live-notice">
        <strong>Activate live HR &amp; Manager email lookup:</strong>
        <span>Add a free-tier <code>HUNTER_API_KEY</code> or <code>APOLLO_API_KEY</code> in your server environment secrets (AI Studio Secrets or Vercel Environment Variables) to fetch verified recruiter emails automatically.</span>
      </div>
    `;
    return;
  }

  const contacts = Array.isArray(data.contacts) ? data.contacts : [];
  if (!contacts.length) {
    liveRoot.innerHTML = `<div class="contact-live-notice"><span>${escapeHtml(data.message || 'No public recruiting contacts returned for this company yet.')}</span></div>`;
    return;
  }

  const rowsHtml = contacts
    .map((c) => {
      const firstName = String(c.name || '').split(/\s+/)[0];
      const personalBody = firstName && firstName !== 'Recruiting'
        ? baseDrafts.emailBody.replace(/^Hi [^,\n]+,/, `Hi ${firstName},`)
        : baseDrafts.emailBody;
      const mailto = c.email ? buildMailtoHref(c.email, baseDrafts.subject, personalBody) : '';
      const confText = c.confidence ? `${c.confidence}%` : '';
      const badgeCls = c.verified ? 'verified' : 'suggested';
      const badgeText = c.verified ? `Verified${confText ? ` · ${confText}` : ''}` : (c.provider || 'Match');
      const safeLinkedin = isValidHttpUrl(c.linkedin) ? c.linkedin : '';

      return `
        <div class="contact-row">
          <div class="contact-email-wrap">
            <div class="contact-person-head">
              <strong class="contact-person-name">${escapeHtml(c.name || 'Recruiting Contact')}</strong>
              <span class="contact-confidence ${badgeCls}">${escapeHtml(badgeText)}</span>
            </div>
            <span class="contact-tag">${escapeHtml(c.title || 'Recruiting / HR')} · ${escapeHtml(c.provider || 'Live')}</span>
            ${c.email ? `<a class="contact-email" href="${escapeHtml(mailto)}">${escapeHtml(c.email)}</a>` : ''}
          </div>
          <div class="contact-row-actions">
            ${c.email ? `<button type="button" class="contact-mini-btn btn-copy-contact-email" data-email="${escapeHtml(c.email)}">Copy</button>` : ''}
            ${c.email ? `<a class="contact-mini-btn primary-mini" href="${escapeHtml(mailto)}">Email ↗</a>` : ''}
            ${safeLinkedin ? `<a class="contact-mini-btn" href="${escapeHtml(safeLinkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  const patternHtml = data.pattern && data.domain
    ? `<div class="contact-pattern-note">Detected company email format: <strong>${escapeHtml(data.pattern)}@${escapeHtml(data.domain)}</strong></div>`
    : '';

  liveRoot.innerHTML = `
    <div class="contact-live-head">
      <span class="contact-live-label">Live Enriched Contacts${data.cached ? ' (cached)' : ''}</span>
      <span class="contact-tag">${escapeHtml((data.usedProviders || []).join(' + '))}</span>
    </div>
    <div class="contact-list">${rowsHtml}</div>
    ${patternHtml}
  `;

  liveRoot.querySelectorAll('.btn-copy-contact-email').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.email || '');
      showToast(`Copied ${btn.dataset.email}`, 'success');
    });
  });
}

function renderJobContactCard(container, job) {
  if (!container || !job) return;
  const info = extractJobContacts(job);
  const drafts = buildOutreachDrafts(job, info);
  const emails = info.verifiedEmails.length ? info.verifiedEmails : info.suggestedEmails;
  const lookupCacheKey = `${(info.domain || job.company || '').toLowerCase()}|${(job.role_category || '').toLowerCase()}`;
  const cachedLookup = state.contactLookupCache.get(lookupCacheKey) || null;

  const statusPill = info.verifiedEmails.length
    ? '<span class="contact-status-pill verified">Verified in job post</span>'
    : cachedLookup?.contacts?.length
      ? '<span class="contact-status-pill verified">Live contacts found</span>'
      : info.suggestedEmails.length
        ? '<span class="contact-status-pill suggested">Not in post · Typical inbox</span>'
        : '<span class="contact-status-pill finder">Direct LinkedIn lookup</span>';

  const clueParts = [];
  if (info.namedContact) clueParts.push(`<strong>Mentioned contact:</strong> ${escapeHtml(info.namedContact)}`);
  if (info.reportingTo) clueParts.push(`<strong>Reports to:</strong> ${escapeHtml(info.reportingTo)}`);
  if (!info.verifiedEmails.length && !cachedLookup?.contacts?.length) {
    clueParts.push(
      info.suggestedEmails.length
        ? `No personal HR email was published in this listing. Try live lookup below, use common inboxes for <strong>${escapeHtml(info.domain)}</strong> (unverified), or find the recruiter directly on LinkedIn.`
        : `Most employer ATS boards hide individual HR emails to prevent spam. Use Live HR Lookup or the targeted LinkedIn buttons below to reach the recruiter or hiring manager directly.`
    );
  }

  const emailRowsHtml = emails
    .map((item) => {
      const mailto = buildMailtoHref(item.email, drafts.subject, drafts.emailBody);
      return `
        <div class="contact-row">
          <div class="contact-email-wrap">
            <a class="contact-email" href="${escapeHtml(mailto)}">${escapeHtml(item.email)}</a>
            <span class="contact-tag">${escapeHtml(item.label)}</span>
          </div>
          <div class="contact-row-actions">
            <button type="button" class="contact-mini-btn btn-copy-contact-email" data-email="${escapeHtml(item.email)}">Copy</button>
            <a class="contact-mini-btn primary-mini" href="${escapeHtml(mailto)}">Draft Email ↗</a>
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="contact-head">
      <span class="contact-title">Direct Recruiter &amp; Manager Outreach</span>
      ${statusPill}
    </div>
    <div class="contact-live-bar">
      <button type="button" class="contact-live-btn" data-live-lookup="1">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <span>${cachedLookup?.contacts?.length ? 'Refresh Verified HR Emails' : 'Find Verified HR & Manager Emails'}</span>
      </button>
    </div>
    <div class="contact-live-panel hidden"></div>
    ${emailRowsHtml ? `<div class="contact-list">${emailRowsHtml}</div>` : ''}
    ${clueParts.length ? `<div class="contact-clue">${clueParts.join(' · ')}</div>` : ''}
    <div class="contact-finders">
      <a class="contact-mini-btn" href="${escapeHtml(info.linkedinRecruiterUrl)}" target="_blank" rel="noopener noreferrer">Find HR / Recruiter on LinkedIn ↗</a>
      <a class="contact-mini-btn" href="${escapeHtml(info.linkedinManagerUrl)}" target="_blank" rel="noopener noreferrer">Find ${info.namedContact ? escapeHtml(info.namedContact) : 'Hiring Manager'} on LinkedIn ↗</a>
    </div>
    <details class="contact-pitch-box">
      <summary class="contact-pitch-summary">
        <span>Ready-to-Send Outreach Message</span>
        <span class="muted small">Email &amp; LinkedIn ▾</span>
      </summary>
      <div class="contact-pitch-body">
        <div class="contact-pitch-tabs">
          <div class="cv-mode-toggle" role="group" aria-label="Outreach template format">
            <button type="button" class="cv-mode-btn active" data-pitch-mode="email">Cold Email</button>
            <button type="button" class="cv-mode-btn" data-pitch-mode="linkedin">LinkedIn Note</button>
          </div>
          <button type="button" class="contact-mini-btn primary-mini btn-copy-pitch">Copy Message</button>
        </div>
        <pre class="contact-pitch-text"></pre>
      </div>
    </details>
  `;

  const livePanel = container.querySelector('.contact-live-panel');
  const lookupBtn = container.querySelector('[data-live-lookup]');
  if (cachedLookup) {
    renderLiveLookupResults(livePanel, cachedLookup, job, drafts);
  }

  lookupBtn?.addEventListener('click', async () => {
    const labelSpan = lookupBtn.querySelector('span');
    lookupBtn.disabled = true;
    if (labelSpan) labelSpan.textContent = 'Searching Hunter / Apollo...';
    try {
      const res = await api('/api/contacts/lookup', {
        method: 'POST',
        body: JSON.stringify({
          company: job.company || '',
          domain: info.domain || '',
          role_title: job.title || '',
          role_category: job.role_category || ''
        })
      });
      state.contactLookupCache.set(lookupCacheKey, res);
      renderLiveLookupResults(livePanel, res, job, drafts);
      if (res.configured && res.contacts?.length) {
        showToast(`Found ${res.contacts.length} verified contact${res.contacts.length > 1 ? 's' : ''}`, 'success');
      }
      if (labelSpan) {
        labelSpan.textContent = res.contacts?.length ? 'Refresh Verified HR Emails' : 'Find Verified HR & Manager Emails';
      }
    } catch (err) {
      showToast(err.message || 'Could not complete live contact lookup');
      if (labelSpan) labelSpan.textContent = 'Find Verified HR & Manager Emails';
    } finally {
      lookupBtn.disabled = false;
    }
  });

  const emailFullText = `Subject: ${drafts.subject}\n\n${drafts.emailBody}`;
  let activePitchMode = 'email';
  const pitchPre = container.querySelector('.contact-pitch-text');
  if (pitchPre) pitchPre.textContent = emailFullText;

  container.querySelectorAll('.btn-copy-contact-email').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.email || '');
      showToast(`Copied ${btn.dataset.email}`, 'success');
    });
  });

  container.querySelectorAll('[data-pitch-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activePitchMode = btn.dataset.pitchMode === 'linkedin' ? 'linkedin' : 'email';
      container.querySelectorAll('[data-pitch-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      if (pitchPre) {
        pitchPre.textContent = activePitchMode === 'linkedin' ? drafts.linkedinNote : emailFullText;
      }
    });
  });

  container.querySelector('.btn-copy-pitch')?.addEventListener('click', () => {
    const text = activePitchMode === 'linkedin' ? drafts.linkedinNote : emailFullText;
    navigator.clipboard?.writeText(text);
    showToast(activePitchMode === 'linkedin' ? 'LinkedIn note copied' : 'Outreach email copied', 'success');
  });
}

function parseUkAnnualSalary(job) {
  const hay = `${job?.salary || ''} ${(job?.description || '').slice(0, 600)}`;
  const matches = [...hay.matchAll(/£\s*(\d{2,3}(?:,\d{3})|\d{2,3})\s*(k)?/gi)];
  const values = [];
  for (const m of matches) {
    let num = Number(String(m[1]).replace(/,/g, ''));
    if (!Number.isFinite(num)) continue;
    if (m[2] || num < 200) num *= 1000;
    if (num >= 18000 && num <= 350000) values.push(num);
  }
  if (!values.length) return null;
  return { min: Math.min(...values), max: Math.max(...values) };
}

function evaluateUkVisaFit(job, isNewEntrant = true) {
  const isIntern = job.level === 'Internship' || job.level === 'Industrial Placement';
  const noSponsor = job.visa_signal === 'No Sponsorship';
  const likelySponsor = job.visa_signal === 'Likely Sponsors' || job.visa_signal === 'Visa Friendly / Student OK';
  const salaryInfo = parseUkAnnualSalary(job);
  const threshold = isNewEntrant ? 30960 : 38700;

  let studentStatus = { label: 'After Grad', cls: 'is-warn', note: 'Full-time permanent roles normally start after finishing your Student Visa course (switch to Graduate Route or Skilled Worker).' };
  if (isIntern) {
    studentStatus = noSponsor
      ? { label: 'Check Page', cls: 'is-warn', note: 'UK Student Visa permits full-time summer internships & assessed placements, though this listing flags work-right restrictions.' }
      : { label: 'Eligible', cls: 'is-good', note: 'UK Student Visa covers full-time vacation internships and assessed industrial placements without separate sponsorship.' };
  }

  const gradRouteStatus = noSponsor
    ? { label: 'Check Page', cls: 'is-warn', note: 'Graduate Route gives 2 years unrestricted work right, but check if the employer requires permanent right to work without future sponsorship.' }
    : { label: 'Strong Fit', cls: 'is-good', note: '2-year UK Graduate Route lets you start immediately without employer sponsorship while building toward Skilled Worker.' };

  let swStatus;
  if (noSponsor) {
    swStatus = { label: 'Unlikely', cls: 'is-no', note: 'Job posting indicates no Skilled Worker visa sponsorship for this role.' };
  } else if (salaryInfo) {
    if (salaryInfo.max >= threshold) {
      swStatus = {
        label: likelySponsor ? 'Strong Fit' : 'Meets Salary',
        cls: likelySponsor ? 'is-good' : 'is-warn',
        note: `Listed salary (up to £${salaryInfo.max.toLocaleString()}) meets the £${threshold.toLocaleString()} ${isNewEntrant ? 'New Entrant' : 'Standard'} Skilled Worker threshold${likelySponsor ? ' and employer shows positive sponsor signal.' : ' — confirm sponsor license on portal.'}`
      };
    } else {
      swStatus = {
        label: 'Below Threshold',
        cls: 'is-warn',
        note: `Listed salary (up to £${salaryInfo.max.toLocaleString()}) is below the £${threshold.toLocaleString()} ${isNewEntrant ? 'New Entrant' : 'Standard'} Skilled Worker floor.`
      };
    }
  } else {
    swStatus = likelySponsor
      ? { label: 'Likely Eligible', cls: 'is-good', note: `Employer shows positive UK sponsor signal. Target salary at or above £${threshold.toLocaleString()} (${isNewEntrant ? 'New Entrant 70% discount' : 'Standard Skilled Worker floor'}).` }
      : { label: 'Verify Sponsor', cls: 'is-warn', note: `Salary & sponsorship not explicitly confirmed — check employer on the UK Sponsor Register (threshold: £${threshold.toLocaleString()}).` };
  }

  return { studentStatus, gradRouteStatus, swStatus, threshold, salaryInfo };
}

function renderDrawerVisaChecker(job) {
  const container = $('drawerVisaChecker');
  if (!container || !job) return;
  const isNewEntrant = state.visaNewEntrant !== false;
  const result = evaluateUkVisaFit(job, isNewEntrant);

  container.innerHTML = `
    <div class="vc-head">
      <span class="vc-title">UK Visa Pathway Checker</span>
      <label class="vc-toggle" title="Applies if you're under 26 or switching from a UK Student/Graduate Visa">
        <input type="checkbox" id="vcNewEntrantToggle" ${isNewEntrant ? 'checked' : ''} />
        <span>New Entrant (Under 26 / UK Grad)</span>
      </label>
    </div>
    <div class="vc-rows">
      <div class="vc-row">
        <div class="vc-row-main">
          <span class="vc-route-name">Student Visa</span>
          <span class="vc-route-note">${escapeHtml(result.studentStatus.note)}</span>
        </div>
        <span class="vc-status ${result.studentStatus.cls}">${escapeHtml(result.studentStatus.label)}</span>
      </div>
      <div class="vc-row">
        <div class="vc-row-main">
          <span class="vc-route-name">Graduate Route (2 yrs)</span>
          <span class="vc-route-note">${escapeHtml(result.gradRouteStatus.note)}</span>
        </div>
        <span class="vc-status ${result.gradRouteStatus.cls}">${escapeHtml(result.gradRouteStatus.label)}</span>
      </div>
      <div class="vc-row">
        <div class="vc-row-main">
          <span class="vc-route-name">Skilled Worker (${isNewEntrant ? '£30,960 floor' : '£38,700 floor'})</span>
          <span class="vc-route-note">${escapeHtml(result.swStatus.note)}</span>
        </div>
        <span class="vc-status ${result.swStatus.cls}">${escapeHtml(result.swStatus.label)}</span>
      </div>
    </div>
    <div class="vc-footnote">Guide based on UK Skilled Worker thresholds (£30,960 New Entrant · £38,700 Standard). Always confirm exact role code &amp; offer terms with HR.</div>
  `;

  $('vcNewEntrantToggle')?.addEventListener('change', (e) => {
    state.visaNewEntrant = e.target.checked;
    renderDrawerVisaChecker(job);
  });
}

// ==========================================
// APPLICATION STATUS & DAWS PROGRESS
// ==========================================

async function setJobStatus(jobId, status, { toast = '', withLogo = false, skipCoffee = false } = {}) {
  if (!(await requireSignIn('track this application'))) return false;
  const existing = getAppForJob(jobId);
  const job = findJobById(jobId) || existing || { id: jobId };
  const wasAppliedAlready = existing?.status === 'Applied';
  try {
    await getFb().upsertUserApplication(job, {
      job_id: jobId,
      status,
      deadline: existing?.deadline || job?.closing_date || '',
      notes: existing?.notes || '',
      cover_letter: existing?.cover_letter || ''
    });
    await loadApplications();
    updateDawnProgress();
    if (toast) showToast(toast, 'success', { withLogo });
    await loadJobs(false);
    if (status === 'Applied' && !skipCoffee && !wasAppliedAlready) {
      schedulePostApplyCoffee(job, { immediate: true });
    }
    return true;
  } catch (err) {
    handleCloudError(err, 'Could not update application status');
    return false;
  }
}

function updateDawnProgress() {
  const overlay = $('heroDawnOverlay');
  if (!overlay) return;
  const count = state.applications.length;
  overlay.style.opacity = String(Math.min(0.95, 0.25 + count * 0.1));
}

// ==========================================
// APPLY STUDIO (EMPTY 3-STEP + SPLIT LIVE CV)
// ==========================================

function renderStudioEmptyRecent() {
  const container = $('studioRecentJobs');
  if (!container) return;
  const candidates = [];
  const seen = new Set();

  state.applications.forEach((app) => {
    if (!seen.has(app.job_id)) {
      seen.add(app.job_id);
      candidates.push({
        id: app.job_id,
        title: app.title,
        company: app.company,
        location: app.location,
        status: app.status
      });
    }
  });
  state.jobs.slice(0, 6).forEach((j) => {
    if (!seen.has(j.id) && candidates.length < 6) {
      seen.add(j.id);
      candidates.push({ id: j.id, title: j.title, company: j.company, location: j.location, status: 'Top Match' });
    }
  });

  if (!candidates.length) {
    container.innerHTML = '<p class="muted small">Save a role from Browse Jobs to see it here.</p>';
    return;
  }

  container.innerHTML = candidates
    .slice(0, 6)
    .map(
      (c) => `
      <button type="button" class="recent-job-pill" data-open-studio-id="${escapeHtml(c.id)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
          <strong style="font-size:0.88rem;">${escapeHtml(c.title)}</strong>
          <span class="badge">${escapeHtml(c.status)}</span>
        </div>
        <div class="muted small">${escapeHtml(c.company)} · ${escapeHtml(c.location || 'UK')}</div>
      </button>
    `
    )
    .join('');

  container.querySelectorAll('.recent-job-pill').forEach((btn) => {
    btn.addEventListener('click', () => openStudio(btn.dataset.openStudioId));
  });
}

function renderScreeningAnswers(containerEl, answers) {
  containerEl.innerHTML = (answers || [])
    .map(
      (item, idx) => `
      <div class="answer-box">
        <div class="q">
          <span>${escapeHtml(item.question)}</span>
          <button class="btn ghost small" data-copy-ans="${idx}" type="button">Copy</button>
        </div>
        <textarea data-ans-idx="${idx}" rows="2">${escapeHtml(item.answer)}</textarea>
      </div>
    `
    )
    .join('');

  containerEl.querySelectorAll('[data-copy-ans]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ta = containerEl.querySelector(`textarea[data-ans-idx="${btn.dataset.copyAns}"]`);
      navigator.clipboard?.writeText(ta.value);
      btn.textContent = 'Copied ✓';
      setTimeout(() => (btn.textContent = 'Copy'), 1200);
    });
  });
}

async function openStudio(jobId, regenerate = false) {
  state.activeStudioJobId = jobId;
  switchTab('studio');
  $('studioEmpty').classList.add('hidden');
  $('studioWorkspace').classList.remove('hidden');
  $('studioLoadingText')?.classList.remove('hidden');

  const p = state.profile || buildEmptyGuestProfile(state.user);
  const profileIsEmpty = !p.full_name && !(p.skills?.length) && !(p.education?.length);
  $('studioNoProfileBanner')?.classList.toggle('hidden', !profileIsEmpty);

  const localJob = findJobById(jobId);
  const existing = getAppForJob(jobId);
  try {
    const pkg = await api('/api/applications/prepare', {
      method: 'POST',
      body: JSON.stringify({
        job_id: jobId,
        job: localJob || undefined,
        profile: p,
        stateless: true,
        status: existing?.status || 'Ready to Apply',
        notes: existing?.notes || '',
        deadline: existing?.deadline || '',
        use_ai: regenerate
      })
    });

    const preparedApp = pkg.application || {};
    state.activeStudioJob = pkg.job;
    state.activeCvHtml = preparedApp.tailored_cv_html || '';
    $('studioJobTitle').textContent = pkg.job.title;
    $('studioJobMeta').textContent = `${pkg.job.company} · ${pkg.job.location} · ${pkg.job.work_mode} · Match ${pkg.match.score}%`;
    $('studioBadges').innerHTML = `${sponsorBadgeHtml(pkg.job.visa_signal)} <span class="badge">${escapeHtml(pkg.job.role_category || 'General')}</span>`;
    $('studioApplyLink').href = pkg.job.apply_url || '#';
    $('studioAiStatus').textContent = `Package mode: ${pkg.aiStatus?.mode === 'llm' ? 'AI-Enhanced' : 'Smart Instant Tailoring'}`;
    $('studioJobDesc').textContent = (cleanPlainText(pkg.job.description) || 'Full job specification available via employer portal.').slice(0, 420);

    const matchedSkills = pkg.match?.matchedSkills || [];
    const missingSkills = pkg.match?.missingSkills || [];
    $('studioMatchedKeywords').innerHTML = matchedSkills.length
      ? matchedSkills.map((k) => `<span class="badge visa-ok">✓ ${escapeHtml(k)}</span>`).join('')
      : '<span class="muted small">Add skills in My CV & Profile to highlight keyword matches here.</span>';
    renderJobContactCard($('studioContactCard'), { ...pkg.job, match: pkg.match });

    const totalSkills = matchedSkills.length + missingSkills.length;
    const atsPct = totalSkills > 0
      ? Math.round((matchedSkills.length / totalSkills) * 100)
      : Math.max(0, Math.min(100, Number(pkg.match?.score || 0)));
    if ($('studioAtsPct')) {
      $('studioAtsPct').textContent = totalSkills > 0
        ? `${atsPct}% · ${matchedSkills.length}/${totalSkills} skills`
        : `${atsPct}% match`;
    }
    if ($('studioAtsFill')) {
      $('studioAtsFill').style.width = `${atsPct}%`;
    }

    $('appStatus').value = existing?.status || preparedApp.status || 'Ready to Apply';
    syncCustomSelect($('appStatus'));
    $('appDeadline').value = existing?.deadline || pkg.job.closing_date || '';
    $('appNotes').value = existing?.notes || '';
    $('appCoverLetter').value = existing?.cover_letter || preparedApp.cover_letter || '';
    renderStudioCvPreview();

    renderScreeningAnswers($('screeningAnswersList'), preparedApp.screening_answers || []);
    state.activeInterviewPrep = pkg.interviewPrep || null;
    renderInterviewPrep(pkg.interviewPrep);
  } catch (err) {
    console.error('Failed to open Apply Studio:', err);
    showToast(err.message || 'Could not prepare tailored package for this role');
  } finally {
    $('studioLoadingText')?.classList.add('hidden');
  }
}

function renderInterviewPrep(prep) {
  const root = $('interviewPrepContent');
  const subtitle = $('interviewPrepSubtitle');
  if (!root) return;
  if (!prep) {
    root.innerHTML = '<p class="muted small">Open any role to generate tailored interview questions and STAR prompts.</p>';
    return;
  }
  if (subtitle) {
    subtitle.textContent = `Tailored for ${prep.company} · ${prep.category}`;
  }

  const talkingHtml = (prep.talkingPoints || [])
    .map((pt) => `<li>${escapeHtml(pt)}</li>`)
    .join('');

  const questionsHtml = (prep.questions || [])
    .map(
      (q, idx) => `
      <details class="ip-q-item" ${idx === 0 ? 'open' : ''}>
        <summary>
          <span class="ip-q-meta">
            <span>${escapeHtml(q.tag || 'Question')}</span>
            <span class="ip-q-chevron" aria-hidden="true">▾</span>
          </span>
          <span class="ip-q-text">${escapeHtml(q.question)}</span>
        </summary>
        <div class="ip-star-guide"><strong>How to answer (STAR):</strong> ${escapeHtml(q.starGuide)}</div>
      </details>
    `
    )
    .join('');

  const askHtml = (prep.questionsToAsk || [])
    .map((q) => `<li>${escapeHtml(q)}</li>`)
    .join('');

  root.innerHTML = `
    <div>
      <p class="ip-block-title">Key Talking Points</p>
      <ul class="ip-points">${talkingHtml}</ul>
    </div>
    <div>
      <p class="ip-block-title">Likely Interview Questions (Click any to reveal STAR prompt)</p>
      <div class="ip-q-list">${questionsHtml}</div>
    </div>
    <div>
      <p class="ip-block-title">Smart Questions to Ask ${escapeHtml(prep.company)}</p>
      <ul class="ip-points">${askHtml}</ul>
    </div>
    ${prep.gapBridge ? `<div class="ip-gap-tip"><strong>Skill Bridge Tip:</strong> ${escapeHtml(prep.gapBridge)}</div>` : ''}
  `;
}

function formatInterviewPrepText(prep) {
  if (!prep) return '';
  const lines = [
    `INTERVIEW PREP PACK — ${prep.title} at ${prep.company}`,
    '',
    'KEY TALKING POINTS:',
    ...(prep.talkingPoints || []).map((p) => `- ${p}`),
    '',
    'LIKELY INTERVIEW QUESTIONS & STAR GUIDES:',
    ...(prep.questions || []).flatMap((q, i) => [
      `${i + 1}. [${q.tag}] ${q.question}`,
      `   STAR Guide: ${q.starGuide}`
    ]),
    '',
    `QUESTIONS TO ASK ${prep.company.toUpperCase()}:`,
    ...(prep.questionsToAsk || []).map((q) => `- ${q}`),
    '',
    `SKILL BRIDGE TIP: ${prep.gapBridge || ''}`
  ];
  return lines.join('\n');
}

function getRenderedCvHtml() {
  const html = state.activeCvHtml || '';
  if (!html || state.cvPreviewMode !== 'clean') return html;
  const cleanCss = '<style id="dj-clean-print">mark.kw-hit{background:transparent!important;color:inherit!important;padding:0!important;font-weight:inherit!important;border-radius:0!important;}</style>';
  return html.includes('</head>') ? html.replace('</head>', `${cleanCss}</head>`) : `${cleanCss}${html}`;
}

function renderStudioCvPreview() {
  const frame = $('cvPreviewFrame');
  if (frame) frame.srcdoc = getRenderedCvHtml();
  const hint = $('cvPreviewHint');
  if (hint) {
    hint.textContent = state.cvPreviewMode === 'clean'
      ? 'Clean recruiter-ready layout (keyword highlights hidden)'
      : 'Matching job keywords highlighted in gold';
  }
  document.querySelectorAll('#cvHighlightToggle .cv-mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cvMode === state.cvPreviewMode);
  });
}

async function saveActiveApplication(overrideStatus = null) {
  if (!state.activeStudioJobId) return;
  if (!(await requireSignIn('save your tailored application'))) return;
  const status = overrideStatus || $('appStatus').value;
  $('appStatus').value = status;
  syncCustomSelect($('appStatus'));

  const job = state.activeStudioJob || findJobById(state.activeStudioJobId) || { id: state.activeStudioJobId };
  try {
    await getFb().upsertUserApplication(job, {
      job_id: state.activeStudioJobId,
      status,
      deadline: $('appDeadline').value,
      notes: $('appNotes').value.trim(),
      cover_letter: $('appCoverLetter').value
    });
    await loadApplications();
    updateDawnProgress();
    showToast(`Saved (${status})`, 'success');
    launchMilestoneCelebration(status);
  } catch (err) {
    handleCloudError(err, 'Could not save application');
  }
}

// ==========================================
// QUICK APPLY MODAL
// ==========================================

async function openQuickApply(jobId) {
  state.batchQueue = [jobId];
  state.batchIndex = 0;
  await loadQuickApplyItem();
}

async function startBatchApply() {
  if (!state.selectedIds.size) return;
  state.batchQueue = Array.from(state.selectedIds);
  state.batchIndex = 0;
  await loadQuickApplyItem();
}

async function loadQuickApplyItem() {
  const jobId = state.batchQueue[state.batchIndex];
  if (!jobId) return;
  const localJob = findJobById(jobId);
  const pkg = await api('/api/applications/prepare', {
    method: 'POST',
    body: JSON.stringify({
      job_id: jobId,
      job: localJob || undefined,
      profile: state.profile || buildEmptyGuestProfile(state.user),
      stateless: true,
      use_ai: false
    })
  });

  const preparedApp = pkg.application || {};
  state.qaJob = pkg.job;
  state.qaCvHtml = preparedApp.tailored_cv_html || '';

  $('qaBatchBadge').textContent =
    state.batchQueue.length > 1 ? `Quick Apply (${state.batchIndex + 1} of ${state.batchQueue.length})` : 'Quick Apply';
  $('qaTitle').textContent = pkg.job.title;
  $('qaMeta').textContent = `${pkg.job.company} · ${pkg.job.location} · Match ${pkg.match.score}%`;

  const p = state.profile || {};
  $('qaCandidateBar').innerHTML = `<span><strong>${escapeHtml(p.full_name || 'Candidate')}</strong> · ${escapeHtml(p.email || '')}</span><span class="muted">${escapeHtml(p.visa_status || '')}</span>`;

  const existing = getAppForJob(jobId);
  $('qaDeadline').value = existing?.deadline || pkg.job.closing_date || '';
  $('qaNotes').value = existing?.notes || '';
  $('qaCoverLetter').value = existing?.cover_letter || preparedApp.cover_letter || '';
  renderScreeningAnswers($('qaAnswers'), preparedApp.screening_answers || []);

  $('qaPrevRole').classList.toggle('hidden', state.batchIndex <= 0);
  $('qaNextRole').classList.toggle('hidden', state.batchIndex >= state.batchQueue.length - 1);
  $('applyModal').classList.remove('hidden');
}

function printHtmlDocument(html) {
  const w = window.open('', '_blank', 'width=900,height=720');
  if (!w) return;
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}

function downloadHtmlFile(filename, html) {
  const blob = new Blob([html], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

// ==========================================
// MY APPLICATIONS: KPI FILTERS, TABLE & KANBAN
// ==========================================

function setTrackerView(mode) {
  state.trackerView = mode;
  const toggle = $('trackerViewToggle');
  toggle?.classList.toggle('board-active', mode === 'board');
  toggle?.querySelectorAll('.vt-btn').forEach((b) => b.classList.toggle('active', b.dataset.tview === mode));
  renderTracker();
}

function renderTrackerKpis(apps) {
  const kpiStages = ['Saved', 'Ready to Apply', 'Applied', 'Assessment / OA', 'Interview', 'Offer'];
  const counts = {};
  kpiStages.forEach((s) => (counts[s] = 0));
  apps.forEach((a) => {
    if (counts[a.status] !== undefined) counts[a.status]++;
  });

  const root = $('trackerKpis');
  if (!root) return;
  root.innerHTML = kpiStages
    .map((stage) => {
      const m = STAGE_META[stage] || STAGE_META.Saved;
      const isAct = state.trackerFilter === stage;
      return `
        <button type="button" class="kpi-filter ${isAct ? 'active' : ''}" data-kpi-stage="${stage}">
          <div class="kpi-top">
            <span class="lbl">${stage}</span>
            <span class="kpi-icon" style="background:${m.tint};color:${m.fg};">${m.icon}</span>
          </div>
          <span class="val">${counts[stage]}</span>
        </button>
      `;
    })
    .join('');

  root.querySelectorAll('.kpi-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stage = btn.dataset.kpiStage;
      state.trackerFilter = state.trackerFilter === stage ? 'All' : stage;
      $('trackerStatusFilter').value = state.trackerFilter;
      syncCustomSelect($('trackerStatusFilter'));
      renderTracker();
    });
  });
}

function daysBetweenNow(isoStr) {
  if (!isoStr) return 0;
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24)));
}

function renderTrackerTable(filteredApps) {
  const tbody = $('trackerTableBody');
  if (!tbody) return;
  tbody.innerHTML = filteredApps
    .map((app) => {
      const meta = STAGE_META[app.status] || STAGE_META.Saved;
      const refDate = app.applied_at || app.updated_at;
      const verb = app.status === 'Applied' ? 'Applied' : app.status === 'Saved' ? 'Saved' : 'Updated';
      const relStr = `${verb} ${formatRelativeDate(refDate)}`;
      const staleDays = daysBetweenNow(app.updated_at || app.applied_at);
      const needsFollowUp = staleDays >= 7 && !['Offer', 'Rejected'].includes(app.status);

      return `
        <tr data-row-job-id="${escapeHtml(app.job_id)}">
          <td>
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="company-avatar" style="width:36px;height:36px;border-radius:10px;font-size:0.8rem;background:${companyAvatarBg(app.company)};">${escapeHtml(companyInitials(app.company))}</div>
              <div>
                <a href="#" class="open-studio-link" data-job-id="${escapeHtml(app.job_id)}" style="font-weight:700;color:var(--text);text-decoration:none;">${escapeHtml(app.title)}</a>
                <div class="muted small">${escapeHtml(app.company)} · ${escapeHtml(app.location || 'UK')}${app.job_is_expired ? ' <span class="badge badge-closed" title="' + escapeHtml(app.job_expiration_reason || 'Role closed or expired') + '">Closed</span>' : ''}</div>
              </div>
            </div>
          </td>
          <td>${sponsorBadgeHtml(app.visa_signal)}</td>
          <td>
            <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;">
              <span class="stage-pill ${meta.cls}">${meta.icon} ${escapeHtml(app.status)}</span>
              <select class="row-stage-select" data-job-id="${escapeHtml(app.job_id)}" style="width:150px;">
                ${Object.keys(STAGE_META)
                  .map((s) => `<option value="${s}" ${app.status === s ? 'selected' : ''}>${s}</option>`)
                  .join('')}
              </select>
            </div>
          </td>
          <td>
            <div style="font-size:0.84rem;font-weight:500;">${escapeHtml(relStr)}</div>
            ${needsFollowUp ? '<span class="badge badge-followup" style="display:inline-block;margin-top:4px;">Follow up</span>' : ''}
          </td>
          <td>
            <div style="display:flex;flex-direction:column;gap:5px;">
              <div>
                ${
                  app.deadline
                    ? `<span class="badge">Due ${escapeHtml(app.deadline)}</span> <button type="button" class="btn ghost small btn-inline-deadline" data-job-id="${escapeHtml(app.job_id)}">Edit</button>`
                    : `<button type="button" class="btn ghost small btn-inline-deadline" data-job-id="${escapeHtml(app.job_id)}">+ Set deadline</button>`
                }
              </div>
              <div>
                ${
                  app.notes
                    ? `<span class="muted small">${escapeHtml(app.notes)}</span> <button type="button" class="btn ghost small btn-inline-note" data-job-id="${escapeHtml(app.job_id)}">Edit note</button>`
                    : `<button type="button" class="btn ghost small btn-inline-note" data-job-id="${escapeHtml(app.job_id)}">+ Add note</button>`
                }
              </div>
            </div>
          </td>
          <td>
            <div class="actions-row">
              <button class="btn secondary small open-studio-link" data-job-id="${escapeHtml(app.job_id)}" type="button">Studio</button>
              <button class="btn ghost small btn-del-app" data-job-id="${escapeHtml(app.job_id)}" type="button">Remove</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.row-stage-select').forEach((sel) => {
    upgradeSelect(sel, true);
    sel.addEventListener('change', async () => {
      await setJobStatus(sel.dataset.jobId, sel.value, { toast: `Moved to ${sel.value}` });
      launchMilestoneCelebration(sel.value);
    });
  });

  tbody.querySelectorAll('.open-studio-link').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openStudio(el.dataset.jobId);
    });
  });

  tbody.querySelectorAll('.btn-del-app').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!(await requireSignIn('remove applications'))) return;
      try {
        await getFb().deleteUserApplication(btn.dataset.jobId);
        await loadApplications();
        updateDawnProgress();
        showToast('Removed from tracker');
      } catch (err) {
        handleCloudError(err, 'Could not remove application');
      }
    });
  });

  tbody.querySelectorAll('.btn-inline-deadline').forEach((btn) => {
    btn.addEventListener('click', () => {
      const app = getAppForJob(btn.dataset.jobId);
      const wrap = btn.parentElement;
      wrap.innerHTML = `<div class="inline-note-box"><input type="date" value="${escapeHtml(app?.deadline || '')}" /><button type="button" class="btn primary small">Save</button></div>`;
      const inp = wrap.querySelector('input');
      inp.focus();
      wrap.querySelector('button').addEventListener('click', async () => {
        if (!(await requireSignIn('update deadlines'))) return;
        try {
          await getFb().upsertUserApplication(app, { job_id: app.job_id, deadline: inp.value });
          await loadApplications();
          showToast('Deadline updated', 'success');
        } catch (err) {
          handleCloudError(err, 'Could not update deadline');
        }
      });
    });
  });

  tbody.querySelectorAll('.btn-inline-note').forEach((btn) => {
    btn.addEventListener('click', () => {
      const app = getAppForJob(btn.dataset.jobId);
      const wrap = btn.parentElement;
      wrap.innerHTML = `<div class="inline-note-box"><input type="text" placeholder="Interview prep or contact..." value="${escapeHtml(app?.notes || '')}" /><button type="button" class="btn primary small">Save</button></div>`;
      const inp = wrap.querySelector('input');
      inp.focus();
      const commit = async () => {
        if (!(await requireSignIn('save notes'))) return;
        try {
          await getFb().upsertUserApplication(app, { job_id: app.job_id, notes: inp.value.trim() });
          await loadApplications();
          showToast('Note saved', 'success');
        } catch (err) {
          handleCloudError(err, 'Could not save note');
        }
      };
      wrap.querySelector('button').addEventListener('click', commit);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
      });
    });
  });
}

function renderTrackerBoard(apps) {
  const board = $('trackerBoardView');
  if (!board) return;

  board.innerHTML = KANBAN_STAGES.map((stage) => {
    const m = STAGE_META[stage];
    const items = apps.filter((a) => a.status === stage);
    return `
      <div class="kanban-col" data-stage="${stage}">
        <div class="kanban-col-head">
          <span class="stage-pill ${m.cls}">${m.icon} ${stage}</span>
          <span class="muted small">${items.length}</span>
        </div>
        ${items
          .map((a) => {
            const staleDays = daysBetweenNow(a.updated_at || a.applied_at);
            const followUp = staleDays >= 7 && !['Offer', 'Rejected'].includes(a.status);
            return `
              <div class="kanban-card" draggable="true" data-job-id="${escapeHtml(a.job_id)}">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                  <div class="company-avatar" style="width:28px;height:28px;border-radius:8px;font-size:0.7rem;background:${companyAvatarBg(a.company)};">${escapeHtml(companyInitials(a.company))}</div>
                  <strong style="font-size:0.84rem;line-height:1.25;">${escapeHtml(a.title)}</strong>
                </div>
                <div class="muted small">${escapeHtml(a.company)}</div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:4px;flex-wrap:wrap;">
                  <span class="muted small">${escapeHtml(formatRelativeDate(a.updated_at))}</span>
                  ${a.job_is_expired ? '<span class="badge badge-closed">Closed</span>' : ''}
                  ${!a.job_is_expired && followUp ? '<span class="badge badge-followup">Follow up</span>' : ''}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }).join('');

  board.querySelectorAll('.kanban-card').forEach((card) => {
    card.addEventListener('dragstart', () => {
      state.dragJobId = card.dataset.jobId;
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
    });
    card.addEventListener('click', () => openStudio(card.dataset.jobId));
  });

  board.querySelectorAll('.kanban-col').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    });
    col.addEventListener('dragleave', (e) => {
      if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over');
    });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      if (!state.dragJobId) return;
      const newStage = col.dataset.stage;
      const movedId = state.dragJobId;
      state.dragJobId = null;
      await setJobStatus(movedId, newStage, { toast: `Moved to ${newStage}` });
      launchMilestoneCelebration(newStage);
    });
  });
}

function launchMilestoneCelebration(stage) {
  if (stage === 'Offer') {
    launchOfferCelebration();
    showToast('Congratulations on the Offer!', 'success', { withLogo: true });
  } else if (stage === 'Interview') {
    launchConfetti();
    showToast('Interview stage unlocked! Check Apply Studio for your STAR prep pack.', 'success', { withLogo: true });
  }
}

function renderCareerMomentum(apps) {
  const root = $('careerMomentumCard');
  if (!root) return;

  const milestones = [
    { key: 'Saved', label: 'Saved', filter: 'Saved', statuses: ['Saved', 'Ready to Apply'] },
    { key: 'Applied', label: 'Applied', filter: 'Applied', statuses: ['Applied'] },
    { key: 'OA', label: 'OA / Test', filter: 'Assessment / OA', statuses: ['Assessment / OA'] },
    { key: 'Interview', label: 'Interview', filter: 'Interview', statuses: ['Interview'] },
    { key: 'Offer', label: 'Offer', filter: 'Offer', statuses: ['Offer'] }
  ];

  const counts = milestones.map((m) => apps.filter((a) => m.statuses.includes(a.status)).length);
  let furthestIdx = -1;
  counts.forEach((c, idx) => {
    if (c > 0) furthestIdx = idx;
  });

  const fillPct = furthestIdx < 0 ? 0 : Math.max(10, Math.round((furthestIdx / (milestones.length - 1)) * 100));
  const planeLeft = furthestIdx < 0 ? 3 : Math.min(97, Math.max(10, fillPct));

  let summary = 'Save or apply to your first UK role to launch your career flight path.';
  if (counts[4] > 0) {
    summary = `${counts[4]} offer${counts[4] > 1 ? 's' : ''} landed — incredible finish!`;
  } else if (counts[3] > 0) {
    summary = `${counts[3]} interview${counts[3] > 1 ? 's' : ''} active — use Apply Studio to review tailored STAR answers.`;
  } else if (counts[2] > 0) {
    summary = `${counts[2]} online assessment${counts[2] > 1 ? 's' : ''} in progress — you're moving through the funnel.`;
  } else if (counts[1] > 0) {
    summary = `${counts[1]} application${counts[1] > 1 ? 's' : ''} sent — aim for steady weekly momentum.`;
  } else if (counts[0] > 0) {
    summary = `${counts[0]} role${counts[0] > 1 ? 's' : ''} shortlisted — open Apply Studio to tailor and submit.`;
  }

  root.innerHTML = `
    <div class="mom-head">
      <h3 class="mom-title">Career Momentum</h3>
      <span class="mom-summary">${escapeHtml(summary)}</span>
    </div>
    <div class="mom-rail-wrap">
      <div class="mom-rail">
        <div class="mom-rail-fill" style="width:${fillPct}%"></div>
        <span class="mom-plane" style="left:${planeLeft}%" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <path d="M21 3L3 10.6l6.7 2.8L12.5 20L21 3z" fill="url(#momPlaneGrad)" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
            <defs>
              <linearGradient id="momPlaneGrad" x1="3" y1="3" x2="21" y2="20" gradientUnits="userSpaceOnUse">
                <stop stop-color="#6C73E0"/>
                <stop offset="1" stop-color="#E9B85A"/>
              </linearGradient>
            </defs>
          </svg>
        </span>
      </div>
      <div class="mom-steps">
        ${milestones.map((m, idx) => {
          const reached = furthestIdx >= idx;
          const current = furthestIdx === idx;
          return `
            <button type="button" class="mom-step${reached ? ' reached' : ''}${current ? ' current' : ''}" data-mom-filter="${escapeHtml(m.filter)}" style="background:none;border:0;cursor:pointer;padding:2px 4px;">
              <span class="mom-step-count">${counts[idx]}</span>
              <span class="mom-step-lbl">${escapeHtml(m.label)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;

  root.querySelectorAll('.mom-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.momFilter;
      state.trackerFilter = state.trackerFilter === target ? 'All' : target;
      renderTracker();
    });
  });
}

function renderTracker() {
  renderCareerMomentum(state.applications);
  renderTrackerKpis(state.applications);
  const filter = state.trackerFilter;
  const filtered = filter === 'All' ? state.applications : state.applications.filter((a) => a.status === filter);
  const hasAny = state.applications.length > 0;
  const isFilteredEmpty = hasAny && state.trackerView === 'table' && filtered.length === 0;
  const isEmpty = !hasAny || isFilteredEmpty;

  $('btnExportCsv')?.classList.toggle('hidden', !hasAny);
  $('trackerEmptyState').classList.toggle('hidden', !isEmpty);
  $('trackerTableView').classList.toggle('hidden', isEmpty || state.trackerView !== 'table');
  $('trackerBoardView').classList.toggle('hidden', !hasAny || state.trackerView !== 'board');

  if (isFilteredEmpty) {
    if ($('trackerEmptyTitle')) $('trackerEmptyTitle').textContent = `No applications in "${filter}" yet`;
    if ($('trackerEmptyDesc')) $('trackerEmptyDesc').textContent = 'Switch back to All Stages or drag a role into this stage in Board view.';
    $('btnTrackerClearFilter')?.classList.remove('hidden');
    $('btnTrackerBrowse')?.classList.add('hidden');
  } else {
    if ($('trackerEmptyTitle')) $('trackerEmptyTitle').textContent = 'No applications tracked yet';
    if ($('trackerEmptyDesc')) $('trackerEmptyDesc').textContent = 'Save roles or click Apply in Browse Jobs to track deadlines, follow-ups, and interviews here.';
    $('btnTrackerClearFilter')?.classList.add('hidden');
    $('btnTrackerBrowse')?.classList.remove('hidden');
  }

  if (state.trackerView === 'table') renderTrackerTable(filtered);
  else renderTrackerBoard(state.applications);
}

async function loadApplications() {
  const prevLen = state.applications.length;
  const fb = getFb();
  if (isSignedIn() && fb) {
    try {
      state.applications = await fb.loadUserApplications();
    } catch (err) {
      console.error('Failed to load cloud applications:', err);
      state.applications = [];
    }
  } else {
    state.applications = [];
  }
  updateDawnProgress();
  updateNavAppCount(state.applications.length !== prevLen);
  renderTracker();
  renderStudioEmptyRecent();
}

// ==========================================
// MY CV & PROFILE STUDIO (CHIPS, RING, UPLOAD, AUTOSAVE)
// ==========================================

function calculateProfileStrength() {
  let score = 10;
  const tips = [];
  if ($('pFullName').value.trim()) score += 10;
  else tips.push('Add your full name');

  if ($('pEmail').value.trim() && $('pPhone').value.trim()) score += 10;
  else tips.push('Add email and UK phone number');

  if ($('pHeadline').value.trim() && $('pSummary').value.trim().length > 25) score += 15;
  else tips.push('Write a concise 2-sentence headline & summary');

  let eduOk = false;
  let expOk = false;
  try { eduOk = JSON.parse($('pEducationJson').value || '[]').length > 0; } catch (_) {}
  try { expOk = JSON.parse($('pExperienceJson').value || '[]').length > 0; } catch (_) {}

  if (eduOk) score += 15;
  else tips.push('Add your university degree in Education');

  if (expOk) score += 15;
  else tips.push('Add internship or project experience to boost tailoring');

  if (state.skillsList.length >= 8) score += 20;
  else if (state.skillsList.length >= 4) {
    score += 12;
    tips.push(`Add ${8 - state.skillsList.length} more skills to raise your matches`);
  } else {
    tips.push('Add at least 6 technical or domain skills');
  }

  if ($('pLinkedin').value.trim() || $('pGithub').value.trim()) score += 5;
  else tips.push('Add a GitHub or LinkedIn URL');

  return { score: Math.min(100, score), tips: tips.slice(0, 3) };
}

function updateProfileStrengthAndPreview() {
  const { score, tips } = calculateProfileStrength();
  $('profileStrengthRing').innerHTML = scoreRingHtml(score, 56);
  $('profileStrengthLabel').textContent = score >= 85 ? 'Strong & ATS Ready' : score >= 60 ? 'Good · Almost there' : 'Needs more detail';
  $('profileSuggestions').innerHTML = tips.length
    ? tips.map((t) => `<li>${escapeHtml(t)}</li>`).join('')
    : '<li>Profile looks complete and ready for instant tailoring.</li>';

  const visaVal = $('pVisaStatus').value;
  $('visaExplainerText').textContent = VISA_EXPLAINERS[visaVal] || '';
  updateCvNudgeBanner();

  const previewFrame = $('profileCvPreviewFrame');
  if (previewFrame) {
    let edu = [];
    let exp = [];
    let proj = [];
    try { edu = JSON.parse($('pEducationJson').value || '[]'); } catch (_) {}
    try { exp = JSON.parse($('pExperienceJson').value || '[]'); } catch (_) {}
    try { proj = JSON.parse($('pProjectsJson').value || '[]'); } catch (_) {}

    const contactLine = [$('pLocation').value, $('pEmail').value, $('pPhone').value]
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join(' · ');

    previewFrame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;color:#141A33;margin:16px;font-size:11px;line-height:1.45;}
      h1{font-size:16px;margin:0 0 2px;color:#141A33;}
      .sub{color:#5A6482;font-size:10px;margin-bottom:8px;}
      h2{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid #E2E6F3;padding-bottom:3px;margin:10px 0 5px;color:#5B5BF0;}
      ul{margin:3px 0 6px;padding-left:15px;}
      .item{margin-bottom:6px;}
      .chip{display:inline-block;background:#EEF2FF;color:#4338CA;padding:2px 6px;border-radius:999px;font-size:9.5px;margin:2px 3px 2px 0;}
    </style></head><body>
      <h1>${escapeHtml($('pFullName').value || 'Your Name')}</h1>
      <div class="sub">${$('pHeadline').value ? `${escapeHtml($('pHeadline').value)}<br/>` : ''}${escapeHtml(contactLine || 'Upload your CV or fill in details on the left')}</div>
      ${$('pSummary').value ? `<h2>Profile</h2><p>${escapeHtml($('pSummary').value)}</p>` : ''}
      <h2>Skills</h2>
      <div>${state.skillsList.map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join('') || 'Add skills...'}</div>
      ${edu.length ? `<h2>Education</h2>${edu.map((e) => {
        const grad = e.graduation || e.years || '';
        return `<div class="item"><strong>${escapeHtml(e.degree || 'Degree')}</strong>${e.institution ? ` — ${escapeHtml(e.institution)}` : ''}${grad ? ` (${escapeHtml(grad)})` : ''}${e.grade ? `<div class="sub" style="margin:1px 0 0;">${escapeHtml(e.grade)}</div>` : ''}</div>`;
      }).join('')}` : ''}
      ${exp.length ? `<h2>Experience</h2>${exp.map((x) => {
        const period = x.period || x.dates || '';
        return `<div class="item"><strong>${escapeHtml(x.role || 'Role')}</strong>${x.company ? ` · ${escapeHtml(x.company)}` : ''}${period ? ` (${escapeHtml(period)})` : ''}<ul>${(x.bullets || []).filter(Boolean).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul></div>`;
      }).join('')}` : ''}
      ${proj.length ? `<h2>Projects</h2>${proj.map((p) => `<div class="item"><strong>${escapeHtml(p.name || 'Project')}</strong>${p.tech ? ` (${escapeHtml(p.tech)})` : ''}${(p.bullets || []).filter(Boolean).length ? `<ul>${p.bullets.filter(Boolean).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>` : ''}</div>`).join('')}` : ''}
    </body></html>`;
  }
}

function getStructuredList(textareaId) {
  try {
    const parsed = JSON.parse($(textareaId)?.value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function setStructuredList(textareaId, items, { triggerSave = true } = {}) {
  const el = $(textareaId);
  if (el) el.value = JSON.stringify(items, null, 2);
  updateProfileStrengthAndPreview();
  if (triggerSave) scheduleProfileAutosave();
}

function renderEducationBuilder() {
  const root = $('educationBuilderList');
  if (!root) return;
  const items = getStructuredList('pEducationJson');
  if (!items.length) {
    root.innerHTML = '<div class="structured-empty">No education added yet — upload your CV above or click <strong>+ Add Education</strong>.</div>';
    return;
  }
  root.innerHTML = items.map((ed, idx) => `
    <div class="structured-card" data-edu-idx="${idx}">
      <div class="structured-card-top">
        <span class="structured-card-label">Education #${idx + 1}</span>
        <button type="button" class="btn ghost small" data-rm-edu="${idx}">Remove</button>
      </div>
      <div class="two-col">
        <div class="field"><label>University / Institution</label><input type="text" data-edu-field="institution" value="${escapeHtml(ed.institution || '')}" placeholder="e.g. University of Manchester" /></div>
        <div class="field"><label>Degree &amp; Subject</label><input type="text" data-edu-field="degree" value="${escapeHtml(ed.degree || '')}" placeholder="e.g. MSc Computer Science" /></div>
        <div class="field"><label>Grade / Honours</label><input type="text" data-edu-field="grade" value="${escapeHtml(ed.grade || '')}" placeholder="e.g. First Class / Distinction" /></div>
        <div class="field"><label>Graduation Date</label><input type="text" data-edu-field="graduation" value="${escapeHtml(ed.graduation || ed.years || '')}" placeholder="e.g. June 2027" /></div>
      </div>
      <div class="field"><label>Key Modules / Achievements (optional)</label><input type="text" data-edu-field="highlights" value="${escapeHtml(ed.highlights || '')}" placeholder="e.g. Machine Learning, Algorithms, Financial Modelling" /></div>
    </div>
  `).join('');

  root.querySelectorAll('[data-rm-edu]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = getStructuredList('pEducationJson');
      next.splice(Number(btn.dataset.rmEdu), 1);
      setStructuredList('pEducationJson', next);
      renderEducationBuilder();
    });
  });

  root.querySelectorAll('.structured-card').forEach((card) => {
    const idx = Number(card.dataset.eduIdx);
    card.querySelectorAll('[data-edu-field]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const next = getStructuredList('pEducationJson');
        next[idx] = { ...(next[idx] || {}), [inp.dataset.eduField]: inp.value };
        setStructuredList('pEducationJson', next);
      });
    });
  });
}

function renderExperienceBuilder() {
  const root = $('experienceBuilderList');
  if (!root) return;
  const items = getStructuredList('pExperienceJson');
  if (!items.length) {
    root.innerHTML = '<div class="structured-empty">No internships or work roles yet — upload your CV above or click <strong>+ Add Experience</strong>.</div>';
    return;
  }
  root.innerHTML = items.map((ex, idx) => `
    <div class="structured-card" data-exp-idx="${idx}">
      <div class="structured-card-top">
        <span class="structured-card-label">Experience #${idx + 1}</span>
        <button type="button" class="btn ghost small" data-rm-exp="${idx}">Remove</button>
      </div>
      <div class="two-col">
        <div class="field"><label>Role / Title</label><input type="text" data-exp-field="role" value="${escapeHtml(ex.role || '')}" placeholder="e.g. Software Engineering Intern" /></div>
        <div class="field"><label>Company</label><input type="text" data-exp-field="company" value="${escapeHtml(ex.company || '')}" placeholder="e.g. Monzo" /></div>
        <div class="field"><label>Dates</label><input type="text" data-exp-field="period" value="${escapeHtml(ex.period || ex.dates || '')}" placeholder="e.g. Jun 2026 - Sep 2026" /></div>
        <div class="field"><label>Location</label><input type="text" data-exp-field="location" value="${escapeHtml(ex.location || '')}" placeholder="e.g. London, UK" /></div>
      </div>
      <div class="field"><label>Key Achievements (one bullet per line)</label><textarea rows="3" data-exp-bullets placeholder="Built REST APIs in Python, reducing latency by 35%.&#10;Automated test suites used by 10+ engineers.">${escapeHtml(Array.isArray(ex.bullets) ? ex.bullets.join('\n') : '')}</textarea></div>
    </div>
  `).join('');

  root.querySelectorAll('[data-rm-exp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = getStructuredList('pExperienceJson');
      next.splice(Number(btn.dataset.rmExp), 1);
      setStructuredList('pExperienceJson', next);
      renderExperienceBuilder();
    });
  });

  root.querySelectorAll('.structured-card').forEach((card) => {
    const idx = Number(card.dataset.expIdx);
    card.querySelectorAll('[data-exp-field]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const next = getStructuredList('pExperienceJson');
        next[idx] = { ...(next[idx] || {}), [inp.dataset.expField]: inp.value };
        setStructuredList('pExperienceJson', next);
      });
    });
    const bulletsEl = card.querySelector('[data-exp-bullets]');
    bulletsEl?.addEventListener('input', () => {
      const next = getStructuredList('pExperienceJson');
      const lines = bulletsEl.value.split('\n').map((l) => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
      next[idx] = { ...(next[idx] || {}), bullets: lines };
      setStructuredList('pExperienceJson', next);
    });
  });
}

function renderProjectsBuilder() {
  const root = $('projectsBuilderList');
  if (!root) return;
  const items = getStructuredList('pProjectsJson');
  if (!items.length) {
    root.innerHTML = '<div class="structured-empty">No projects added yet — click <strong>+ Add Project</strong> to showcase university or personal work.</div>';
    return;
  }
  root.innerHTML = items.map((pr, idx) => `
    <div class="structured-card" data-proj-idx="${idx}">
      <div class="structured-card-top">
        <span class="structured-card-label">Project #${idx + 1}</span>
        <button type="button" class="btn ghost small" data-rm-proj="${idx}">Remove</button>
      </div>
      <div class="two-col">
        <div class="field"><label>Project Name</label><input type="text" data-proj-field="name" value="${escapeHtml(pr.name || '')}" placeholder="e.g. UK Visa Job Matcher" /></div>
        <div class="field"><label>Tech / Tools Used</label><input type="text" data-proj-field="tech" value="${escapeHtml(pr.tech || '')}" placeholder="e.g. Python, React, SQL, Docker" /></div>
      </div>
      <div class="field"><label>Highlights (one bullet per line)</label><textarea rows="2" data-proj-bullets placeholder="Built real-time analytics dashboard processing 50k events/min.">${escapeHtml(Array.isArray(pr.bullets) ? pr.bullets.join('\n') : '')}</textarea></div>
    </div>
  `).join('');

  root.querySelectorAll('[data-rm-proj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = getStructuredList('pProjectsJson');
      next.splice(Number(btn.dataset.rmProj), 1);
      setStructuredList('pProjectsJson', next);
      renderProjectsBuilder();
    });
  });

  root.querySelectorAll('.structured-card').forEach((card) => {
    const idx = Number(card.dataset.projIdx);
    card.querySelectorAll('[data-proj-field]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const next = getStructuredList('pProjectsJson');
        next[idx] = { ...(next[idx] || {}), [inp.dataset.projField]: inp.value };
        setStructuredList('pProjectsJson', next);
      });
    });
    const bulletsEl = card.querySelector('[data-proj-bullets]');
    bulletsEl?.addEventListener('input', () => {
      const next = getStructuredList('pProjectsJson');
      const lines = bulletsEl.value.split('\n').map((l) => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
      next[idx] = { ...(next[idx] || {}), bullets: lines };
      setStructuredList('pProjectsJson', next);
    });
  });
}

function renderStructuredProfileBuilders() {
  renderEducationBuilder();
  renderExperienceBuilder();
  renderProjectsBuilder();
}

function renderSkillChips() {
  const box = $('skillsChipsBox');
  if (!box) return;
  box.innerHTML = state.skillsList
    .map(
      (skill, idx) =>
        `<span class="skill-chip">${escapeHtml(skill)}<button type="button" data-rm-skill="${idx}" aria-label="Remove ${escapeHtml(skill)}">×</button></span>`
    )
    .join('');

  box.querySelectorAll('[data-rm-skill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.skillsList.splice(Number(btn.dataset.rmSkill), 1);
      $('pSkills').value = state.skillsList.join(', ');
      renderSkillChips();
      updateProfileStrengthAndPreview();
      scheduleProfileAutosave();
    });
  });
  $('pSkills').value = state.skillsList.join(', ');
}

function addSkillChip(rawSkill) {
  const clean = String(rawSkill || '').trim();
  if (!clean) return;
  if (!state.skillsList.some((s) => s.toLowerCase() === clean.toLowerCase())) {
    state.skillsList.push(clean);
    renderSkillChips();
    updateProfileStrengthAndPreview();
    scheduleProfileAutosave();
  }
  $('skillChipInput').value = '';
  $('skillSuggestions').classList.add('hidden');
}

function initSkillChipInput() {
  const input = $('skillChipInput');
  const sug = $('skillSuggestions');
  if (!input || !sug) return;

  const updateSug = () => {
    const q = input.value.trim().toLowerCase();
    const matches = SKILL_BANK.filter(
      (s) => !state.skillsList.some((ex) => ex.toLowerCase() === s.toLowerCase()) && (!q || s.toLowerCase().includes(q))
    ).slice(0, 6);
    if (!matches.length || (!q && document.activeElement !== input)) {
      sug.classList.add('hidden');
      return;
    }
    sug.innerHTML = matches
      .map((s) => `<div class="suggestion-item" data-skill="${escapeHtml(s)}"><span>${escapeHtml(s)}</span><span class="badge">+ Add</span></div>`)
      .join('');
    sug.classList.remove('hidden');
    sug.querySelectorAll('.suggestion-item').forEach((item) => {
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        addSkillChip(item.dataset.skill);
      });
    });
  };

  input.addEventListener('focus', updateSug);
  input.addEventListener('input', updateSug);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSkillChip(input.value);
    }
  });
  $('btnAddSkillChip')?.addEventListener('click', () => addSkillChip(input.value));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.skill-input-wrap')) sug.classList.add('hidden');
  });
}

function flashSyncedField(el) {
  if (!el) return;
  el.classList.remove('field-synced');
  void el.offsetWidth;
  el.classList.add('field-synced');
}

async function applyParsedCvToProfile(parsed, sourceLabel = 'Resume') {
  const isUntouchedDemo =
    ($('pFullName').value.trim() === '' || $('pFullName').value.trim() === 'Aarav Sharma') &&
    ($('pEmail').value.trim() === '' || $('pEmail').value.trim() === 'aarav.sharma@university.ac.uk');

  const updatedFields = [];
  const setField = (id, val, label) => {
    if (!val || !$(id)) return;
    $(id).value = val;
    flashSyncedField($(id));
    updatedFields.push(label);
  };

  setField('pFullName', parsed.full_name, 'name');
  setField('pEmail', parsed.email, 'email');
  setField('pPhone', parsed.phone, 'phone');
  setField('pLocation', parsed.location, 'location');
  setField('pLinkedin', parsed.linkedin, 'LinkedIn');
  setField('pGithub', parsed.github, 'GitHub');
  setField('pHeadline', parsed.headline, 'headline');
  setField('pSummary', parsed.summary, 'summary');
  setField('pExpectedGrad', parsed.expected_graduation, 'graduation');

  if (Array.isArray(parsed.education) && parsed.education.length) {
    $('pEducationJson').value = JSON.stringify(parsed.education, null, 2);
    flashSyncedField($('pEducationJson'));
    updatedFields.push(`${parsed.education.length} education`);
  }
  if (Array.isArray(parsed.experience) && parsed.experience.length) {
    $('pExperienceJson').value = JSON.stringify(parsed.experience, null, 2);
    flashSyncedField($('pExperienceJson'));
    updatedFields.push(`${parsed.experience.length} experience`);
  }
  if (Array.isArray(parsed.projects) && parsed.projects.length) {
    $('pProjectsJson').value = JSON.stringify(parsed.projects, null, 2);
    flashSyncedField($('pProjectsJson'));
    updatedFields.push(`${parsed.projects.length} projects`);
  }

  if (parsed.raw_cv) {
    state.rawCv = parsed.raw_cv;
  }

  const parsedSkills = Array.isArray(parsed.skills) ? parsed.skills : [];
  let skillsAdded = 0;
  if (isUntouchedDemo && parsedSkills.length > 0) {
    state.skillsList = [...parsedSkills];
    skillsAdded = parsedSkills.length;
  } else {
    parsedSkills.forEach((skill) => {
      if (!state.skillsList.some((s) => s.toLowerCase() === skill.toLowerCase())) {
        state.skillsList.push(skill);
        skillsAdded++;
      }
    });
  }

  renderSkillChips();
  renderStructuredProfileBuilders();
  updateProfileStrengthAndPreview();
  await saveProfile(true);

  const summaryBits = [];
  if (parsedSkills.length) summaryBits.push(`${parsedSkills.length} skills${skillsAdded !== parsedSkills.length ? ` (${skillsAdded} new)` : ''}`);
  if (updatedFields.length) summaryBits.push(`updated ${updatedFields.slice(0, 5).join(', ')}`);

  const banner = $('cvParseBanner');
  if (banner) {
    banner.classList.remove('hidden', 'banner-error');
    banner.classList.add('banner-success');
    banner.textContent = `Parsed ${sourceLabel} ✓${summaryBits.length ? ` · ${summaryBits.join(' · ')}` : ''}`;
  }
  showToast('CV parsed & synced to profile', 'success');
}

async function handleCvFileUpload(file) {
  if (!file) return;
  const banner = $('cvParseBanner');
  banner.classList.remove('hidden', 'banner-error', 'banner-success');
  banner.textContent = `Parsing ${file.name}...`;

  const maxBytes = 4 * 1024 * 1024;
  if (file.size > maxBytes) {
    banner.classList.add('banner-error');
    banner.textContent = `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB (limit is 4 MB). Please compress the PDF or paste your resume text below.`;
    return;
  }

  try {
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve(result.includes(',') ? result.split(',')[1] : result);
      };
      reader.onerror = () => reject(new Error('Failed to read CV file'));
      reader.readAsDataURL(file);
    });

    const parsed = await api('/api/profile/parse-cv', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, base64Data })
    });

    await applyParsedCvToProfile(parsed, file.name);
  } catch (err) {
    banner.classList.remove('banner-success');
    banner.classList.add('banner-error');
    banner.textContent = err.message || 'Could not parse resume file.';
    showToast(err.message || 'Resume parsing failed');
  } finally {
    const inp = $('cvFileInput');
    if (inp) inp.value = '';
  }
}

async function handleCvTextParse() {
  const rawText = $('cvPasteText')?.value.trim() || '';
  const banner = $('cvParseBanner');
  if (rawText.length < 20) {
    banner.classList.remove('hidden', 'banner-success');
    banner.classList.add('banner-error');
    banner.textContent = 'Please paste at least a few lines of your resume text first.';
    return;
  }
  banner.classList.remove('hidden', 'banner-error', 'banner-success');
  banner.textContent = 'Parsing pasted resume text...';

  try {
    const parsed = await api('/api/profile/parse-cv', {
      method: 'POST',
      body: JSON.stringify({ fileName: 'pasted-cv.txt', text: rawText })
    });
    await applyParsedCvToProfile(parsed, 'pasted resume');
    $('cvPasteBox')?.classList.add('hidden');
  } catch (err) {
    banner.classList.remove('banner-success');
    banner.classList.add('banner-error');
    banner.textContent = err.message || 'Could not parse resume text.';
    showToast(err.message || 'Resume parsing failed');
  }
}

function initCvDropzone() {
  const zone = $('cvDropzone');
  const inp = $('cvFileInput');
  if (!zone || !inp) return;

  inp.addEventListener('change', () => {
    if (inp.files?.[0]) handleCvFileUpload(inp.files[0]);
  });
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    if (e.dataTransfer.files?.[0]) handleCvFileUpload(e.dataTransfer.files[0]);
  });

  $('btnTogglePasteCv')?.addEventListener('click', () => {
    $('cvPasteBox')?.classList.toggle('hidden');
    if (!$('cvPasteBox')?.classList.contains('hidden')) {
      $('cvPasteText')?.focus();
    }
  });
  $('btnParsePastedCv')?.addEventListener('click', handleCvTextParse);
}

async function handleQuickBrowseCvFile(file) {
  if (!file) return;
  const maxBytes = 4 * 1024 * 1024;
  if (file.size > maxBytes) {
    showToast(`File is ${(file.size / (1024 * 1024)).toFixed(1)} MB (limit is 4 MB).`);
    return;
  }

  setJobsLoadingBar(true);
  showToast(`Scanning ${file.name} & matching UK roles...`);

  try {
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve(result.includes(',') ? result.split(',')[1] : result);
      };
      reader.onerror = () => reject(new Error('Failed to read CV file'));
      reader.readAsDataURL(file);
    });

    const parsed = await api('/api/profile/parse-cv', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, base64Data })
    });

    await applyParsedCvToProfile(parsed, file.name);
    updateCvNudgeBanner();

    const activeTab = document.querySelector('.tab.active')?.dataset?.tab;
    if (activeTab !== 'discover') {
      switchTab('discover');
    }

    await loadJobs(false);
    const listGrid = state.section === 'internships' ? $('summerInternshipsList') : $('jobsList');
    if (listGrid) {
      listGrid.classList.remove('is-rescoring');
      void listGrid.offsetWidth;
      listGrid.classList.add('is-rescoring');
      setTimeout(() => listGrid.classList.remove('is-rescoring'), 750);
    }

    const total = state.jobs.length;
    const strong = state.jobs.filter((j) => Number(j.match?.score || 0) >= 70).length;
    if (strong > 0 && !prefersReducedMotion()) {
      launchConfetti();
    }
    showToast(
      strong > 0
        ? `Matched your CV against ${total} UK roles — ${strong} strong matches!`
        : `CV scanned (${state.skillsList.length} skills) & roles re-ranked!`,
      'success',
      { withLogo: true }
    );
  } catch (err) {
    showToast(err.message || 'Could not parse CV file — try PDF, DOCX, or TXT');
  } finally {
    setJobsLoadingBar(false);
    const quickInp = $('quickCvFileInput');
    if (quickInp) quickInp.value = '';
  }
}

function initGlobalCvDrop() {
  const overlay = $('globalCvDropOverlay');
  if (!overlay) return;
  let dragDepth = 0;

  const isFileDrag = (e) => {
    const types = Array.from(e.dataTransfer?.types || []);
    return types.includes('Files');
  };

  window.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    if (e.target?.closest?.('#cvDropzone')) return;
    e.preventDefault();
    dragDepth += 1;
    overlay.classList.remove('hidden');
  });

  window.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
  });

  window.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.add('hidden');
  });

  window.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = 0;
    overlay.classList.add('hidden');
    if (e.target?.closest?.('#cvDropzone')) return;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleQuickBrowseCvFile(file);
  });

  $('btnQuickDropCv')?.addEventListener('click', () => $('quickCvFileInput')?.click());
  $('quickCvFileInput')?.addEventListener('change', (e) => {
    const file = e.target?.files?.[0];
    if (file) handleQuickBrowseCvFile(file);
  });
}

function scheduleProfileAutosave() {
  $('autosaveStatus').textContent = isSignedIn() ? 'Syncing...' : 'Sign in to save to cloud';
  clearTimeout(state.autosaveTimer);
  state.autosaveTimer = setTimeout(() => saveProfile(true), 1400);
}

async function saveProfile(silent = false) {
  clearTimeout(state.autosaveTimer);
  const parseJson = (id, fallback) => {
    try {
      return JSON.parse($(id).value);
    } catch (_) {
      return fallback;
    }
  };

  const sponsorAns = $('pAuthSponsor').value.trim();
  const rightAns = $('pAuthRight').value.trim();
  const expectedGrad = $('pExpectedGrad').value.trim();

  const payload = {
    full_name: $('pFullName').value.trim(),
    email: $('pEmail').value.trim(),
    phone: $('pPhone').value.trim(),
    location: $('pLocation').value.trim(),
    linkedin: $('pLinkedin').value.trim(),
    github: $('pGithub').value.trim(),
    headline: $('pHeadline').value.trim(),
    summary: $('pSummary').value.trim(),
    visa_status: $('pVisaStatus').value,
    expected_graduation: expectedGrad,
    skills: state.skillsList.slice(),
    education: parseJson('pEducationJson', state.profile?.education || []),
    experience: parseJson('pExperienceJson', state.profile?.experience || []),
    projects: parseJson('pProjectsJson', state.profile?.projects || []),
    raw_cv: state.rawCv || state.profile?.raw_cv || '',
    work_auth: {
      ...(state.profile?.work_auth || {}),
      require_sponsorship_uk: sponsorAns,
      require_sponsorship: sponsorAns,
      right_to_work_uk: rightAns,
      right_to_work: rightAns,
      expected_graduation: expectedGrad
    }
  };

  // Always update in-memory profile so live preview & job match scores work immediately
  state.profile = { ...(state.profile || buildEmptyGuestProfile()), ...payload };

  if (!isSignedIn()) {
    if (silent) {
      $('autosaveStatus').textContent = 'Sign in to save to cloud';
      await loadJobs(false);
      return;
    }
    if (!(await requireSignIn('save your private CV & profile'))) {
      $('autosaveStatus').textContent = 'Sign in to save to cloud';
      return;
    }
  }

  try {
    state.profile = await getFb().saveUserProfile(payload);
    $('autosaveStatus').textContent = 'Saved to cloud ✓';
    if (!silent) showToast('Profile & CV saved privately to cloud', 'success');
    await loadJobs(false);
  } catch (err) {
    $('autosaveStatus').textContent = 'Save failed';
    if (!silent) handleCloudError(err, 'Could not save profile to cloud');
  }
}

async function loadProfile() {
  const fb = getFb();
  let p = null;
  if (isSignedIn() && fb) {
    try {
      p = await fb.loadUserProfile();
    } catch (err) {
      console.error('Failed to load cloud profile:', err);
      p = buildEmptyGuestProfile(state.user);
    }
  } else {
    p = state.profile || buildEmptyGuestProfile();
  }

  state.profile = p;
  state.rawCv = p.raw_cv || '';
  $('pFullName').value = p.full_name || '';
  $('pEmail').value = p.email || '';
  $('pPhone').value = p.phone || '';
  $('pLocation').value = p.location || '';
  $('pLinkedin').value = p.linkedin || '';
  $('pGithub').value = p.github || '';
  $('pHeadline').value = p.headline || '';
  $('pSummary').value = p.summary || '';
  $('pVisaStatus').value = p.visa_status || 'Need Skilled Worker Visa Sponsorship';
  syncCustomSelect($('pVisaStatus'));
  $('pExpectedGrad').value = p.expected_graduation || p.work_auth?.expected_graduation || '';

  state.skillsList = Array.isArray(p.skills) ? [...p.skills] : [];
  renderSkillChips();

  $('pEducationJson').value = JSON.stringify(p.education || [], null, 2);
  $('pExperienceJson').value = JSON.stringify(p.experience || [], null, 2);
  $('pProjectsJson').value = JSON.stringify(p.projects || [], null, 2);
  $('pAuthSponsor').value = p.work_auth?.require_sponsorship_uk || p.work_auth?.require_sponsorship || '';
  $('pAuthRight').value = p.work_auth?.right_to_work_uk || p.work_auth?.right_to_work || '';

  renderStructuredProfileBuilders();
  updateProfileStrengthAndPreview();
  syncVisaStageFromProfile(p);
  $('autosaveStatus').textContent = isSignedIn() ? 'All changes synced' : 'Sign in to save to cloud';

  if (state.isAdmin) {
    try {
      const [boards, settings] = await Promise.all([api('/api/boards'), api('/api/settings')]);
      renderBoards(boards);
      $('sAiProvider').value = settings.ai_provider || 'none';
      syncCustomSelect($('sAiProvider'));
      $('sAiBaseUrl').value = settings.ai_base_url || '';
      $('sAiModel').value = settings.ai_model || '';
      $('sAdzunaId').value = settings.adzuna_app_id || '';
      if ($('sCoffeeUrl')) $('sCoffeeUrl').value = settings.coffee_url || '';
      if (isValidHttpUrl(settings.coffee_url)) state.coffeeUrl = settings.coffee_url;
      if ($('sGaMeasurementId')) $('sGaMeasurementId').value = settings.ga_measurement_id || '';
      if (isValidGaId(settings.ga_measurement_id)) {
        state.gaMeasurementId = settings.ga_measurement_id.toUpperCase();
        initGoogleAnalytics(state.gaMeasurementId);
      }
      $('sAiKeyBadge').textContent = settings.ai_api_key_set ? '(Configured)' : '(Optional)';
      $('sAdzunaBadge').textContent = settings.adzuna_app_key_set ? '(Configured)' : '';
      $('sReedBadge').textContent = settings.reed_api_key_set ? '(Configured)' : '';
      loadAndRenderAdminAnalytics();
    } catch (_) {}
  }
}

function renderBoards(boards) {
  $('boardsList').innerHTML = boards
    .map((b) => {
      const company = b.company_name || b.company || 'Company';
      const slug = b.slug || b.board_slug || '';
      const sponsor = b.sponsors_uk || b.uk_sponsor_hint || 'unknown';
      return `
      <div class="board-item">
        <div>
          <strong>${escapeHtml(company)}</strong>
          <span class="badge">${escapeHtml(b.provider)}/${escapeHtml(slug)}</span>
          <span class="badge">${sponsor === 'yes' ? 'UK Sponsor' : sponsor === 'no' ? 'No Sponsor' : 'Check Visa'}</span>
        </div>
        <button class="btn ghost small btn-del-board" data-id="${b.id}" type="button">Delete</button>
      </div>
    `;
    })
    .join('');

  document.querySelectorAll('.btn-del-board').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/boards/${btn.dataset.id}`, { method: 'DELETE' });
      showToast('Board removed');
      loadProfile();
    });
  });
}

function initProfileAutoBind() {
  const ids = ['pFullName', 'pEmail', 'pPhone', 'pLocation', 'pLinkedin', 'pGithub', 'pHeadline', 'pSummary', 'pExpectedGrad', 'pEducationJson', 'pExperienceJson', 'pProjectsJson', 'pAuthSponsor', 'pAuthRight'];
  ids.forEach((id) => {
    $(id)?.addEventListener('input', () => {
      updateProfileStrengthAndPreview();
      scheduleProfileAutosave();
    });
  });
  $('pVisaStatus')?.addEventListener('change', () => {
    const defaults = VISA_PORTAL_DEFAULTS[$('pVisaStatus').value];
    if (defaults) {
      if (!$('pAuthSponsor').value.trim()) $('pAuthSponsor').value = defaults.sponsor;
      if (!$('pAuthRight').value.trim()) $('pAuthRight').value = defaults.right;
    }
    updateProfileStrengthAndPreview();
    scheduleProfileAutosave();
  });

  $('btnAddEducation')?.addEventListener('click', () => {
    const next = getStructuredList('pEducationJson');
    next.push({ institution: '', degree: '', grade: '', graduation: '', highlights: '' });
    setStructuredList('pEducationJson', next, { triggerSave: false });
    renderEducationBuilder();
    $('educationBuilderList')?.querySelector('.structured-card:last-child input')?.focus();
  });

  $('btnAddExperience')?.addEventListener('click', () => {
    const next = getStructuredList('pExperienceJson');
    next.push({ role: '', company: '', period: '', location: '', bullets: [] });
    setStructuredList('pExperienceJson', next, { triggerSave: false });
    renderExperienceBuilder();
    $('experienceBuilderList')?.querySelector('.structured-card:last-child input')?.focus();
  });

  $('btnAddProject')?.addEventListener('click', () => {
    const next = getStructuredList('pProjectsJson');
    next.push({ name: '', tech: '', bullets: [] });
    setStructuredList('pProjectsJson', next, { triggerSave: false });
    renderProjectsBuilder();
    $('projectsBuilderList')?.querySelector('.structured-card:last-child input')?.focus();
  });

  document.querySelectorAll('.pnav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelectorAll('.pnav-link').forEach((l) => l.classList.remove('active'));
      link.classList.add('active');
      const sec = $(link.dataset.psec);
      if (link.dataset.psec === 'adminAdvancedBox' && sec) {
        sec.open = true;
        loadAndRenderAdminAnalytics();
      }
      sec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // Live scroll-spy for sticky profile navigation
  if (typeof IntersectionObserver !== 'undefined') {
    const profileSections = ['sec-basics', 'sec-experience', 'sec-skills', 'sec-visa'].map($).filter(Boolean);
    const spy = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((en) => en.isIntersecting);
        if (!visible) return;
        document.querySelectorAll('.pnav-link').forEach((l) => {
          l.classList.toggle('active', l.dataset.psec === visible.target.id);
        });
      },
      { rootMargin: '-25% 0px -60% 0px', threshold: 0 }
    );
    profileSections.forEach((sec) => spy.observe(sec));
  }
}

// ==========================================
// SYNC, IMPORT MODAL & GLOBAL WIRING
// ==========================================

async function syncJobs() {
  const sources = Array.from(document.querySelectorAll('.sync-src:checked')).map((el) => el.value);
  const btn = $('btnSyncJobs');
  const lbl = $('syncBtnLabel');
  btn.disabled = true;
  btn.classList.add('syncing');
  lbl.textContent = 'Syncing...';
  setJobsLoadingBar(true);
  showSyncingBanner('Syncing live roles from UK company boards...');

  try {
    const res = await api('/api/jobs/sync', {
      method: 'POST',
      body: JSON.stringify({ sources, query: $('fQuery').value.trim(), location: $('fLocation').value.trim() || 'London' })
    });
    const skippedMsg = res.skippedExpired ? ` · Skipped ${res.skippedExpired} expired` : '';
    const banner = $('syncStatusBanner');
    banner.className = 'banner banner-success';
    banner.textContent = `Synced ${res.totalUpserted} active roles${skippedMsg}`;
    await loadJobs(true);
    showToast(`Synced ${res.totalUpserted} active roles`, 'success');
  } catch (err) {
    const banner = $('syncStatusBanner');
    if (banner) banner.classList.add('hidden');
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.classList.remove('syncing');
    lbl.textContent = 'Sync Live Jobs';
    setJobsLoadingBar(false);
  }
}

function initBrandLockup() {
  const lockup = $('brandHomeLink');
  if (!lockup) return;
  lockup.addEventListener('click', (e) => {
    e.preventDefault();
    switchTab('discover');
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });
  if (!prefersReducedMotion() && !sessionStorage.getItem('dreamjob_logo_glided')) {
    sessionStorage.setItem('dreamjob_logo_glided', '1');
    lockup.classList.add('logo-glide-in');
    setTimeout(() => lockup.classList.remove('logo-glide-in'), 700);
  }
}

function wireEvents() {
  initBrandLockup();
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  // Visa Stepper
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const stage = btn.dataset.stage;
      const popOpen = !$('visaPopover').classList.contains('hidden');
      if (popOpen && state.visaStage === stage) closeVisaPopover();
      else openVisaPopover(stage);
    });
  });
  $('vpClose')?.addEventListener('click', closeVisaPopover);

  // Hero Visa Dropdown
  $('visaTrigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('visaMenu');
    const isOpen = !menu.classList.contains('hidden');
    closeAllCustomSelects();
    menu.classList.toggle('hidden', isOpen);
    $('visaTrigger').setAttribute('aria-expanded', isOpen ? 'false' : 'true');
  });
  document.querySelectorAll('#visaMenu .cs-option').forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      setVisaValue(opt.dataset.value, opt.textContent);
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.visa-journey-wrap')) closeVisaPopover();
    if (!e.target.closest('.custom-select')) {
      closeAllCustomSelects();
      $('visaMenu')?.classList.add('hidden');
      $('visaTrigger')?.setAttribute('aria-expanded', 'false');
    }
  });

  // Search & Filters
  $('btnApplyFilters').addEventListener('click', () => {
    state.pageLimit = 60;
    loadJobs(true);
  });
  $('btnToggleMoreFilters').addEventListener('click', () => $('moreFiltersPanel').classList.toggle('hidden'));
  $('fCategory').addEventListener('change', () => { state.pageLimit = 60; loadJobs(true); });
  $('fWorkMode').addEventListener('change', () => { state.pageLimit = 60; loadJobs(true); });
  $('fExclude').addEventListener('input', debounce(() => { state.pageLimit = 60; loadJobs(); }, 180));
  $('btnShowAllSections')?.addEventListener('click', () => setActiveSection('all'));
  $('btnResetFilters').addEventListener('click', resetAllFilters);

  // Batch & View Toggle
  $('btnBatchApply').addEventListener('click', startBatchApply);
  $('btnClearBatch').addEventListener('click', () => {
    state.selectedIds.clear();
    document.querySelectorAll('.round-selector').forEach((b) => { b.classList.remove('selected'); b.textContent = ''; });
    updateSelectedCount();
  });
  document.querySelectorAll('#viewToggle .vt-btn').forEach((btn) => {
    btn.addEventListener('click', () => setViewMode(btn.dataset.view));
  });
  $('btnClearMapCity').addEventListener('click', () => {
    state.mapCity = '';
    loadJobs();
  });

  $('btnSyncJobs').addEventListener('click', syncJobs);
  $('btnOpenImportModal').addEventListener('click', () => {
    $('importError').classList.add('hidden');
    $('importModal').classList.remove('hidden');
  });
  $('btnCloseImportModal').addEventListener('click', () => $('importModal').classList.add('hidden'));
  $('btnCancelImport').addEventListener('click', () => $('importModal').classList.add('hidden'));

  $('btnSubmitImport').addEventListener('click', async () => {
    $('importError').classList.add('hidden');
    if (!(await requireSignIn('save a personal job link'))) return;
    const closingDate = $('mDeadline').value;
    if (closingDate && closingDate < new Date().toISOString().slice(0, 10)) {
      $('importError').textContent = `Closing date (${closingDate}) has already passed.`;
      $('importError').classList.remove('hidden');
      return;
    }
    try {
      const created = await getFb().createUserCustomJob({
        title: $('mTitle').value.trim(),
        company: $('mCompany').value.trim(),
        location: $('mLocation').value.trim() || 'London, UK',
        apply_url: $('mUrl').value.trim(),
        closing_date: closingDate,
        salary: $('mSalary').value.trim(),
        tags: $('mTags').value.split(',').map((s) => s.trim()).filter(Boolean),
        description: $('mDesc').value.trim()
      });
      state.customJobs = [created, ...state.customJobs];
      $('importModal').classList.add('hidden');
      ['mTitle', 'mCompany', 'mLocation', 'mUrl', 'mDeadline', 'mSalary', 'mTags', 'mDesc'].forEach((id) => {
        if ($(id)) $(id).value = '';
      });
      showToast('Personal job saved to your private account', 'success');
      await loadJobs(true);
    } catch (err) {
      $('importError').textContent = err?.originalMessage || err.message || 'Could not add job';
      $('importError').classList.remove('hidden');
    }
  });

  // Drawer & Studio
  $('btnCloseDrawer').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  $('btnGoDiscover').addEventListener('click', () => switchTab('discover'));
  $('btnTrackerBrowse').addEventListener('click', () => switchTab('discover'));

  $('btnRegeneratePackage').addEventListener('click', () => {
    if (state.activeStudioJobId) openStudio(state.activeStudioJobId, true);
  });
  $('btnSaveApplication').addEventListener('click', () => saveActiveApplication());
  $('btnStudioApplyNow').addEventListener('click', () => {
    const btn = $('btnStudioApplyNow');
    const rawHref = $('studioApplyLink').getAttribute('href') || '';
    const job =
      state.jobs.find((j) => j.id === state.activeStudioJobId) ||
      state.heroJobs.find((j) => j.id === state.activeStudioJobId) ||
      { id: state.activeStudioJobId, company: $('studioJobMeta').textContent.split('·')[0].trim(), apply_url: rawHref };
    triggerPaperPlaneApply({
      job,
      sourceEl: btn,
      buttonEl: btn,
      onApplied: async () => {
        await saveActiveApplication('Applied');
        showToast('Application on its way', 'success', { withLogo: true });
      }
    });
  });
  $('btnCopyCoverLetter').addEventListener('click', () => {
    navigator.clipboard?.writeText($('appCoverLetter').value);
    showToast('Cover letter copied', 'success');
  });
  $('btnPrintCv').addEventListener('click', () => printHtmlDocument(getRenderedCvHtml()));
  $('btnDownloadCvHtml').addEventListener('click', () => downloadHtmlFile('DreamJob_Tailored_CV.html', getRenderedCvHtml()));
  document.querySelectorAll('#cvHighlightToggle .cv-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cvPreviewMode = btn.dataset.cvMode === 'clean' ? 'clean' : 'highlight';
      renderStudioCvPreview();
    });
  });

  // Quick Apply Modal
  $('btnCloseApplyModal').addEventListener('click', () => $('applyModal').classList.add('hidden'));
  $('qaPrintCv').addEventListener('click', () => printHtmlDocument(state.qaCvHtml));
  $('qaDownloadCv').addEventListener('click', () => downloadHtmlFile('DreamJob_CV.html', state.qaCvHtml));
  $('qaCopyCover').addEventListener('click', () => {
    navigator.clipboard?.writeText($('qaCoverLetter').value);
    showToast('Cover letter copied');
  });
  $('qaCopyAllAnswers').addEventListener('click', () => {
    const text = Array.from($('qaAnswers').querySelectorAll('.answer-box'))
      .map((box) => `${box.querySelector('.q span').textContent}\n${box.querySelector('textarea').value}`)
      .join('\n\n');
    navigator.clipboard?.writeText(text);
    showToast('All screening answers copied');
  });
  $('qaOpenFullStudio').addEventListener('click', () => {
    $('applyModal').classList.add('hidden');
    if (state.qaJob) openStudio(state.qaJob.id);
  });
  $('qaSaveDraft').addEventListener('click', async () => {
    if (!state.qaJob) return;
    if (!(await requireSignIn('save your draft'))) return;
    try {
      await getFb().upsertUserApplication(state.qaJob, {
        job_id: state.qaJob.id,
        status: 'Ready to Apply',
        deadline: $('qaDeadline').value,
        notes: $('qaNotes').value.trim(),
        cover_letter: $('qaCoverLetter').value
      });
      await loadApplications();
      showToast('Draft saved privately to cloud', 'success');
    } catch (err) {
      handleCloudError(err, 'Could not save draft');
    }
  });
  $('qaLaunchAndApply').addEventListener('click', () => {
    if (!state.qaJob) return;
    const btn = $('qaLaunchAndApply');
    const qaJob = state.qaJob;
    const hasMoreInBatch = state.batchIndex < state.batchQueue.length - 1;
    triggerPaperPlaneApply({
      job: qaJob,
      sourceEl: btn,
      buttonEl: btn,
      deferCoffeePrompt: hasMoreInBatch,
      onApplied: async () => {
        if (await requireSignIn('track this application')) {
          try {
            await getFb().upsertUserApplication(qaJob, {
              job_id: qaJob.id,
              status: 'Applied',
              deadline: $('qaDeadline').value,
              notes: $('qaNotes').value.trim(),
              cover_letter: $('qaCoverLetter').value
            });
            await loadApplications();
            await loadJobs(false);
            showToast('Application on its way', 'success', { withLogo: true });
          } catch (err) {
            handleCloudError(err, 'Could not save application');
          }
        }
        if (state.batchIndex < state.batchQueue.length - 1) {
          state.batchIndex++;
          await loadQuickApplyItem();
        } else {
          $('applyModal').classList.add('hidden');
        }
      }
    });
  });
  $('qaPrevRole').addEventListener('click', () => {
    if (state.batchIndex > 0) {
      state.batchIndex--;
      loadQuickApplyItem();
    }
  });
  $('qaNextRole').addEventListener('click', () => {
    if (state.batchIndex < state.batchQueue.length - 1) {
      state.batchIndex++;
      loadQuickApplyItem();
    }
  });

  // Tracker & Auth & Privacy
  $('trackerStatusFilter').addEventListener('change', () => {
    state.trackerFilter = $('trackerStatusFilter').value;
    renderTracker();
  });
  document.querySelectorAll('#trackerViewToggle .vt-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTrackerView(btn.dataset.tview));
  });
  $('btnExportCsv')?.addEventListener('click', exportApplicationsCsv);

  $('btnGoogleSignIn')?.addEventListener('click', () => triggerGoogleSignIn());
  document.querySelectorAll('[data-google-signin]').forEach((btn) => {
    btn.addEventListener('click', () => triggerGoogleSignIn());
  });
  $('btnSignOut')?.addEventListener('click', async () => {
    const fb = getFb();
    if (!fb) return;
    await fb.signOutUser();
    state.user = null;
    state.isAdmin = false;
    state.profile = buildEmptyGuestProfile();
    state.applications = [];
    state.customJobs = [];
    renderAuthUi();
    await loadProfile();
    await loadApplications();
    await loadJobs(false);
    showToast('Signed out cleanly');
  });

  $('btnOpenPrivacyModal')?.addEventListener('click', () => $('privacyModal')?.classList.remove('hidden'));
  $('btnClosePrivacyModal')?.addEventListener('click', () => $('privacyModal')?.classList.add('hidden'));
  $('btnDismissPrivacyModal')?.addEventListener('click', () => $('privacyModal')?.classList.add('hidden'));

  $('btnOpenCoffeeModal')?.addEventListener('click', () => openCoffeeModal(null, { manual: true }));
  $('btnHeroBuyCoffee')?.addEventListener('click', () => openCoffeeModal(null, { manual: true }));
  ['homeBuyCoffeeCta', 'studioBuyCoffeeCta'].forEach((id) => {
    $(id)?.addEventListener('click', () => {
      trackSiteEvent('coffee_click');
      setTimeout(() => showToast('Thank you so much for supporting DreamJob! 💛', 'success'), 150);
    });
  });
  $('btnCloseCoffeeModal')?.addEventListener('click', () => closeCoffeeModal({ rememberLater: true }));
  $('btnCoffeeLater')?.addEventListener('click', () => closeCoffeeModal({ rememberLater: true }));
  $('btnCoffeeNever')?.addEventListener('click', () => closeCoffeeModal({ optOut: true }));
  $('btnBuyCoffeeCta')?.addEventListener('click', () => {
    trackSiteEvent('coffee_click');
    setTimeout(() => {
      closeCoffeeModal({ rememberLater: true });
      showToast('Thank you so much for supporting DreamJob! 💛', 'success');
    }, 150);
  });
  $('btnRefreshAdminAnalytics')?.addEventListener('click', () => {
    loadAndRenderAdminAnalytics({ showFeedback: true });
  });
  document.querySelectorAll('.btn-copy-utm').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const utm = btn.dataset.utm || 'whatsapp';
      const trackedUrl = `${window.location.origin}/?utm_source=${encodeURIComponent(utm)}`;
      try {
        await navigator.clipboard.writeText(trackedUrl);
        showToast(`Copied ${utm} share link`, 'success');
      } catch {
        showToast(trackedUrl);
      }
    });
  });
  $('btnCoffeeOpenAdminSetup')?.addEventListener('click', () => {
    closeCoffeeModal();
    switchTab('profile');
    const box = $('adminAdvancedBox');
    if (box) {
      box.classList.remove('hidden');
      box.open = true;
      setTimeout(() => $('sCoffeeUrl')?.focus(), 100);
    }
  });

  // Friendly navigation & UX shortcuts
  $('btnStudioBack')?.addEventListener('click', () => switchTab('discover'));
  $('btnStudioSetupCv')?.addEventListener('click', () => switchTab('profile'));
  $('btnCopyInterviewPrep')?.addEventListener('click', async () => {
    const text = formatInterviewPrepText(state.activeInterviewPrep);
    if (!text) return;
    await navigator.clipboard.writeText(text);
    showToast('Interview prep pack copied', 'success');
  });
  $('btnNudgeUploadCv')?.addEventListener('click', () => {
    switchTab('profile');
    setTimeout(() => $('cvDropzone')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  });
  $('btnDismissCvNudge')?.addEventListener('click', () => {
    sessionStorage.setItem('dreamjob_cv_nudge_dismissed', '1');
    $('cvNudgeBanner')?.classList.add('hidden');
  });
  $('btnTrackerClearFilter')?.addEventListener('click', () => {
    state.trackerFilter = 'All';
    if ($('trackerStatusFilter')) {
      $('trackerStatusFilter').value = 'All';
      syncCustomSelect($('trackerStatusFilter'));
    }
    renderTracker();
  });

  // Click backdrop to close modals
  ['applyModal', 'importModal', 'privacyModal', 'coffeeModal'].forEach((id) => {
    $(id)?.addEventListener('click', (e) => {
      if (e.target === $(id)) {
        if (id === 'coffeeModal') closeCoffeeModal({ rememberLater: true });
        else $(id).classList.add('hidden');
      }
    });
  });

  // Interactive hero stat pills
  $('statPillTotal')?.addEventListener('click', () => {
    setActiveSection('all');
    setViewMode('list');
    $('categoryCards')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('statPillSponsored')?.addEventListener('click', () => {
    setActiveSection('sponsored');
    setViewMode('list');
    $('categoryCards')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('statPillCompanies')?.addEventListener('click', () => {
    setViewMode('map');
    $('mapViewContainer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Quick interactive filter chips & sort
  document.querySelectorAll('#quickFilterBar .qf-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.dataset.qf;
      state.pageLimit = 60;
      if (key === 'london') {
        const isOn = ($('fLocation').value.trim().toLowerCase() === 'london' || state.mapCity === 'London');
        $('fLocation').value = isOn ? '' : 'London';
        state.mapCity = '';
        loadJobs(true);
      } else if (key === 'remote') {
        const isOn = $('fWorkMode').value === 'Remote';
        $('fWorkMode').value = isOn ? 'All' : 'Remote';
        syncCustomSelect($('fWorkMode'));
        loadJobs(true);
      } else if (key === 'sponsored') {
        const isOn = $('fVisa').value === 'Likely Sponsors';
        setVisaValue(isOn ? 'Any' : 'Likely Sponsors', isOn ? 'Any visa' : 'Visa Sponsored');
      } else {
        if (state.quickFilters.has(key)) state.quickFilters.delete(key);
        else state.quickFilters.add(key);
        syncQuickFilterUi();
        if (state.lastJobsData) renderJobsList(state.lastJobsData);
      }
    });
  });

  $('fSort')?.addEventListener('change', () => {
    state.sortBy = $('fSort').value || 'match';
    if (state.lastJobsData) renderJobsList(state.lastJobsData);
  });

  window.addEventListener('resize', debounce(updateTabIndicator, 120));

  // Profile
  $('btnSaveProfile').addEventListener('click', () => saveProfile(false));
  $('btnAddBoard').addEventListener('click', async () => {
    const companyName = $('bCompany').value.trim();
    const slug = $('bSlug').value.trim();
    if (!companyName || !slug) {
      showToast('Enter both Company name and ATS slug');
      return;
    }
    try {
      await api('/api/boards', {
        method: 'POST',
        body: JSON.stringify({
          provider: $('bProvider').value,
          company_name: companyName,
          slug,
          sponsors_uk: $('bSponsor').value
        })
      });
      $('bCompany').value = '';
      $('bSlug').value = '';
      showToast(`Added ${companyName} board`, 'success');
      loadProfile();
    } catch (err) {
      showToast(err.message || 'Could not add board');
    }
  });
  $('btnSaveSettings').addEventListener('click', async () => {
    const coffeeRaw = $('sCoffeeUrl')?.value.trim() || '';
    if (coffeeRaw && !isValidHttpUrl(coffeeRaw)) {
      showToast('Support URL must start with http:// or https://');
      return;
    }
    const gaRaw = ($('sGaMeasurementId')?.value || '').trim().toUpperCase();
    if (gaRaw && !isValidGaId(gaRaw)) {
      showToast('Google Analytics ID must look like G-XXXXXXXXXX');
      return;
    }
    const payload = {
      ai_provider: $('sAiProvider').value,
      ai_base_url: $('sAiBaseUrl').value.trim(),
      ai_model: $('sAiModel').value.trim(),
      adzuna_app_id: $('sAdzunaId').value.trim(),
      coffee_url: coffeeRaw,
      ga_measurement_id: gaRaw
    };
    if ($('sAiKey').value.trim()) payload.ai_api_key = $('sAiKey').value.trim();
    if ($('sAdzunaKey').value.trim()) payload.adzuna_app_key = $('sAdzunaKey').value.trim();
    if ($('sReedKey').value.trim()) payload.reed_api_key = $('sReedKey').value.trim();
    try {
      const saved = await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      state.coffeeUrl = isValidHttpUrl(saved?.coffee_url) ? saved.coffee_url : '';
      syncCoffeeCtaLinks();
      state.gaMeasurementId = isValidGaId(saved?.ga_measurement_id) ? saved.ga_measurement_id.toUpperCase() : '';
      if (state.gaMeasurementId) initGoogleAnalytics(state.gaMeasurementId);
      $('settingsSaveMsg').textContent = 'Admin settings saved.';
      $('settingsSaveMsg').classList.remove('hidden');
    } catch (err) {
      showToast(err.message || 'Could not save admin settings');
    }
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const modal = $('cmdPaletteModal');
      if (modal?.classList.contains('hidden')) openCommandPalette();
      else closeCommandPalette();
      return;
    }
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      if ($('tab-discover').classList.contains('active')) {
        $('fQuery').focus();
        $('fQuery').select();
      }
    }
    if (e.key === 'Escape') {
      closeCommandPalette();
      closeDrawer();
      closeVisaPopover();
      closeAllCustomSelects();
      $('visaMenu')?.classList.add('hidden');
      $('searchSuggestions')?.classList.add('hidden');
      $('applyModal')?.classList.add('hidden');
      $('importModal')?.classList.add('hidden');
      $('privacyModal')?.classList.add('hidden');
      if (!$('coffeeModal')?.classList.contains('hidden')) closeCoffeeModal({ rememberLater: true });
    }
  });
}

// ==========================================
// SPOTLIGHT COMMAND BAR (⌘K / Ctrl+K)
// ==========================================

let cmdPaletteItems = [];
let cmdPaletteActiveIdx = 0;

function closeCommandPalette() {
  const modal = $('cmdPaletteModal');
  if (modal) modal.classList.add('hidden');
}

function getTopMatchedJob() {
  const pool = [...(state.jobs || []), ...(state.heroJobs || [])];
  if (!pool.length) return null;
  return pool.reduce((best, cur) => ((cur.match?.score || 0) > (best.match?.score || 0) ? cur : best), pool[0]);
}

function buildCommandPaletteItems(query = '') {
  const q = String(query || '').trim().toLowerCase();
  const topJob = getTopMatchedJob();
  const cityCounts = state.lastJobsData?.cityCounts || {};
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

  const actions = [
    ...(topJob
      ? [{
          group: 'Quick Actions',
          title: `Open Top Match in Apply Studio`,
          sub: `${topJob.title} · ${topJob.company}`,
          tag: `${topJob.match?.score || 0}% match`,
          keywords: `top match studio tailor cv ${topJob.title} ${topJob.company}`,
          run: () => openStudio(topJob.id)
        }]
      : []),
    {
      group: 'Quick Actions',
      title: 'Filter Visa Sponsored UK Roles',
      sub: 'Show Likely Sponsors roles across the UK',
      tag: 'Visa',
      keywords: 'visa sponsor skilled worker sponsorship filter',
      run: () => {
        switchTab('discover');
        $('fVisa').value = 'Likely Sponsors';
        syncCustomSelect($('fVisa'));
        syncQuickFilterUi();
        state.pageLimit = 60;
        loadJobs(true);
        showToast('Filtered to Likely Sponsors', 'success');
      }
    },
    {
      group: 'Quick Actions',
      title: 'Upload / Drop CV to Re-Rank Jobs',
      sub: 'Parse PDF, DOCX, or TXT and score all roles live',
      tag: 'CV',
      keywords: 'upload drop cv resume parse score re-rank',
      run: () => $('quickCvFileInput')?.click()
    },
    {
      group: 'Quick Actions',
      title: 'Open UK Opportunity Map',
      sub: 'Explore interactive city pins, rent & salary insights',
      tag: 'Map',
      keywords: 'map uk cities salary rent living vibe',
      run: () => {
        switchTab('discover');
        setViewMode('map');
        $('discoverJobsAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    {
      group: 'Quick Actions',
      title: isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
      sub: 'Toggle DreamJob color theme instantly',
      tag: 'Theme',
      keywords: 'dark light mode theme appearance',
      run: () => {
        const next = isDark ? 'light' : 'dark';
        applyTheme(next);
        showToast(`Switched to ${next} mode`);
      }
    },
    {
      group: 'Quick Actions',
      title: 'Sync Live UK Company Boards',
      sub: 'Pull fresh graduate & tech openings now',
      tag: 'Sync',
      keywords: 'sync refresh fetch live jobs boards',
      run: () => $('btnSyncNow')?.click()
    }
  ];

  const tabs = [
    { id: 'discover', title: 'Browse Jobs', sub: 'Search UK grad, intern & tech roles', tag: 'Tab' },
    { id: 'studio', title: 'Apply Studio', sub: 'Tailored CV, cover letter & STAR interview prep', tag: 'Tab' },
    { id: 'tracker', title: 'My Applications', sub: 'Career momentum, deadlines & Kanban board', tag: 'Tab' },
    { id: 'profile', title: 'My CV & Profile', sub: 'Edit skills, experience, projects & visa status', tag: 'Tab' }
  ].map((t) => ({
    group: 'Navigate',
    title: t.title,
    sub: t.sub,
    tag: t.tag,
    keywords: `${t.title} ${t.sub} ${t.id}`,
    run: () => switchTab(t.id)
  }));

  const cities = UK_MAP_PINS.map((pin) => {
    const count = cityCounts[pin.city] || 0;
    const prof = UK_CITY_PROFILES[pin.city];
    return {
      group: 'UK Cities',
      title: `Jump to ${pin.city}`,
      sub: prof ? `Grad ${prof.gradSalary} · Rent ${prof.avgRent}` : `Filter roles in ${pin.city}`,
      tag: count > 0 ? `${count} roles` : 'City',
      keywords: `city uk ${pin.city} location`,
      run: () => {
        switchTab('discover');
        state.mapCity = pin.city;
        $('fLocation').value = pin.city;
        syncQuickFilterUi();
        state.pageLimit = 60;
        loadJobs(true);
        showToast(`Showing UK roles in ${pin.city}`, 'success');
      }
    };
  });

  const allRoles = (state.jobs || [])
    .filter((j) => !isClientJobExpired(j))
    .filter((j) => {
      if (!q) return true;
      const hay = `${j.title} ${j.company} ${j.location} ${j.role_category || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, q ? 6 : 3)
    .map((j) => ({
      group: q ? 'Matching Roles' : 'Top Live Roles',
      title: j.title,
      sub: `${j.company} · ${extractCityLabel(j.location)}`,
      tag: `${j.match?.score || 0}%`,
      keywords: `${j.title} ${j.company} ${j.location}`,
      run: () => openDrawer(j.id)
    }));

  const filterMatch = (item) => {
    if (!q) return true;
    const hay = `${item.title} ${item.sub} ${item.keywords || ''}`.toLowerCase();
    return q.split(/\s+/).every((part) => hay.includes(part));
  };

  return [
    ...actions.filter(filterMatch),
    ...cities.filter(filterMatch).slice(0, q ? 8 : 4),
    ...allRoles,
    ...tabs.filter(filterMatch)
  ];
}

function renderCommandPaletteList(query = '') {
  const list = $('cmdPaletteList');
  if (!list) return;
  cmdPaletteItems = buildCommandPaletteItems(query);
  cmdPaletteActiveIdx = 0;

  if (!cmdPaletteItems.length) {
    list.innerHTML = `<div class="cmd-empty">No matching actions, cities, or roles for "${escapeHtml(query)}".</div>`;
    return;
  }

  let html = '';
  let lastGroup = '';
  cmdPaletteItems.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      html += `<div class="cmd-group-label">${escapeHtml(item.group)}</div>`;
    }
    html += `
      <button type="button" class="cmd-item${idx === 0 ? ' is-active' : ''}" role="option" aria-selected="${idx === 0 ? 'true' : 'false'}" data-cmd-idx="${idx}">
        <span class="cmd-item-main">
          <span class="cmd-item-title">${escapeHtml(item.title)}</span>
          <span class="cmd-item-sub">${escapeHtml(item.sub)}</span>
        </span>
        <span class="cmd-item-tag">${escapeHtml(item.tag)}</span>
      </button>
    `;
  });
  list.innerHTML = html;

  list.querySelectorAll('.cmd-item').forEach((btn) => {
    btn.addEventListener('mouseenter', () => {
      setCommandPaletteActive(Number(btn.dataset.cmdIdx));
    });
    btn.addEventListener('click', () => {
      executeCommandPaletteItem(Number(btn.dataset.cmdIdx));
    });
  });
}

function setCommandPaletteActive(idx) {
  const list = $('cmdPaletteList');
  if (!list || !cmdPaletteItems.length) return;
  cmdPaletteActiveIdx = (idx + cmdPaletteItems.length) % cmdPaletteItems.length;
  list.querySelectorAll('.cmd-item').forEach((el, i) => {
    const active = i === cmdPaletteActiveIdx;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}

function executeCommandPaletteItem(idx) {
  const item = cmdPaletteItems[idx];
  if (!item) return;
  closeCommandPalette();
  item.run();
}

function openCommandPalette() {
  const modal = $('cmdPaletteModal');
  const input = $('cmdPaletteInput');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  input.value = '';
  renderCommandPaletteList('');
  requestAnimationFrame(() => input.focus());
}

function initCommandPalette() {
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const kbd = $('cmdKbdHint');
  if (kbd) kbd.textContent = isMac ? '⌘K' : 'Ctrl K';

  $('btnOpenCmdPalette')?.addEventListener('click', openCommandPalette);

  const modal = $('cmdPaletteModal');
  const input = $('cmdPaletteInput');
  if (!modal || !input) return;

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeCommandPalette();
  });

  input.addEventListener('input', () => {
    renderCommandPaletteList(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCommandPaletteActive(cmdPaletteActiveIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCommandPaletteActive(cmdPaletteActiveIdx - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeCommandPaletteItem(cmdPaletteActiveIdx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
    }
  });
}

async function checkExpiryAndRefresh({ forceServer = true } = {}) {
  state.lastExpiryCheckAt = Date.now();
  // Immediate local expiry sweep so expired hero cards fade & swap right away
  if (state.jobs.some((j) => isClientJobExpired(j)) || state.heroJobs.some((j) => isClientJobExpired(j))) {
    state.jobs = state.jobs.filter((j) => !isClientJobExpired(j));
    state.heroJobs = selectHeroJobs(state.jobs, state.heroJobs.filter((j) => !isClientJobExpired(j)));
    renderHeroFloatingCards(state.heroJobs);
  }
  if (forceServer) {
    try {
      await Promise.all([loadJobs(false), loadApplications()]);
    } catch (_) {}
  }
}

function initAutoExpiryRefresh() {
  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      checkExpiryAndRefresh({ forceServer: true });
    }
  }, FIVE_MINUTES_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const elapsed = Date.now() - (state.lastExpiryCheckAt || 0);
      checkExpiryAndRefresh({ forceServer: elapsed > 5000 });
      if (state.pendingHeroApply) {
        const pending = state.pendingHeroApply;
        state.pendingHeroApply = null;
        showConfirmApplyToast(pending);
      } else if (state.pendingCoffeeJob) {
        setTimeout(flushPendingCoffeePrompt, 350);
      }
    }
  });
  window.addEventListener('focus', () => {
    if (state.pendingHeroApply) {
      const pending = state.pendingHeroApply;
      state.pendingHeroApply = null;
      showConfirmApplyToast(pending);
    } else if (state.pendingCoffeeJob) {
      setTimeout(flushPendingCoffeePrompt, 350);
    }
  });
}

async function refreshPrivateCloudData() {
  const fb = getFb();
  if (isSignedIn() && fb) {
    try {
      state.customJobs = await fb.loadUserCustomJobs();
    } catch (_) {
      state.customJobs = [];
    }
  } else {
    state.customJobs = [];
  }
  await Promise.allSettled([loadProfile(), loadApplications()]);
}

window.addEventListener('dreamjob:firebase-notice', (e) => {
  if (e?.detail?.message) showToast(e.detail.message);
});

window.addEventListener('dreamjob:auth-changed', async (e) => {
  const detail = e?.detail || {};
  const prevUid = state.user?.uid || null;
  const nextUid = detail.user?.uid || null;
  state.authReady = Boolean(detail.authReady);
  state.user = detail.user || null;
  state.isAdmin = Boolean(detail.isAdmin);
  renderAuthUi();

  if (prevUid !== nextUid) {
    if (!nextUid) {
      state.profile = buildEmptyGuestProfile();
    }
    await refreshPrivateCloudData();
    await loadJobs(false);
  }
});

(async function init() {
  initTheme();
  upgradeAllSelects();
  animateHeroHeadline();
  initCursorEffects();
  initScrollReveals();
  initCategoryInteractions();
  initSearchSuggestions();
  initSkillChipInput();
  initCvDropzone();
  initGlobalCvDrop();
  initProfileAutoBind();
  initCommandPalette();
  wireEvents();
  requestAnimationFrame(updateTabIndicator);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => requestAnimationFrame(updateTabIndicator)).catch(() => {});
  }
  if (typeof ResizeObserver !== 'undefined' && $('mainTabs')) {
    const tabRo = new ResizeObserver(() => requestAnimationFrame(updateTabIndicator));
    tabRo.observe($('mainTabs'));
  }

  // Start rotating the frame-0 flight loader caption & fetch jobs + support config immediately in parallel with Firebase Auth
  startLoaderMessageCycle();
  loadSupportConfig();
  trackInitialPageVisit();
  const initialJobsPromise = loadJobs(false);

  // Hydrate Firebase Auth & private user data without blocking initial job render
  const fb = getFb();
  if (fb?.ready) {
    try {
      await fb.ready;
    } catch (_) {}
    state.authReady = fb.authReady;
    state.user = fb.user || null;
    state.isAdmin = fb.isAdmin;
  }
  renderAuthUi();

  await refreshPrivateCloudData();
  await initialJobsPromise;
  // If signed in with saved CV skills/custom jobs, seamlessly re-score loaded roles
  if (state.user && (state.profile?.skills?.length || state.customJobs?.length)) {
    await loadJobs(false);
  }
  initAutoExpiryRefresh();

  // On fresh or restarted containers where only starter jobs are present, always fetch live UK boards
  if ((state.totalDbRoles ?? state.jobs.length) <= 12 && !state.liveBootstrapAttempted) {
    state.liveBootstrapAttempted = true;
    setJobsLoadingBar(true);
    showSyncingBanner('Loading fresh UK roles from live company boards...');
    api('/api/jobs/sync', {
      method: 'POST',
      body: JSON.stringify({
        sources: ['boards', 'arbeitnow', 'remotive', 'github_uk'],
        location: 'London',
        auto: true
      })
    })
      .then(async (res) => {
        await loadJobs(false);
        const banner = $('syncStatusBanner');
        if (banner && res?.totalUpserted) {
          banner.className = 'banner banner-success';
          banner.textContent = `Loaded ${res.totalUpserted.toLocaleString()} fresh roles from live boards`;
          setTimeout(() => banner.classList.add('hidden'), 4200);
        } else {
          banner?.classList.add('hidden');
        }
      })
      .catch(() => {
        $('syncStatusBanner')?.classList.add('hidden');
      })
      .finally(() => {
        setJobsLoadingBar(false);
      });
  }
})();
