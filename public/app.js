const state = {
  section: 'graduate',
  viewMode: 'list',
  mapCity: '',
  visaStage: 'student',
  jobs: [],
  applications: [],
  profile: null,
  activeStudioJobId: null,
  activeCvHtml: '',
  activeDrawerJobId: null,
  selectedIds: new Set(),
  batchQueue: [],
  batchIndex: 0,
  qaJob: null,
  qaCvHtml: '',
  firstStatsLoaded: false,
  loadSeq: 0,
  pageLimit: 60
};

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
      setVisaValue('Any', 'Any Visa');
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

// 8 UK cities with map coordinates + zoom offsets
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

const PIPELINE_STEPS = ['Saved', 'Applied', 'Interview', 'Offer'];
const DAWN_WEIGHTS = { Saved: 1, 'Ready to Apply': 1, Applied: 2, 'Assessment / OA': 3, Interview: 3, Offer: 5 };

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

const $ = (id) => document.getElementById(id);

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message) {
  const container = $('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="toast-dot"></span><span>${escapeHtml(message)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 220);
  }, 2600);
}

function spawnSparkles(el) {
  if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < 8; i++) {
    const sp = document.createElement('span');
    sp.className = 'sparkle-burst';
    sp.textContent = i % 2 === 0 ? '✦' : '•';
    const angle = (Math.PI * 2 * i) / 8;
    const dist = 22 + Math.random() * 18;
    sp.style.left = `${cx}px`;
    sp.style.top = `${cy}px`;
    sp.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
    sp.style.setProperty('--ty', `${Math.sin(angle) * dist}px`);
    document.body.appendChild(sp);
    setTimeout(() => sp.remove(), 580);
  }
}

function fireGoldConfetti(count = 90) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = $('confettiCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.classList.remove('hidden');

  const colors = ['#F5B84B', '#FDE68A', '#5B5BF0', '#10B981', '#FFFFFF'];
  const pieces = Array.from({ length: count }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 120,
    vx: (Math.random() - 0.5) * 6,
    vy: 3 + Math.random() * 5,
    size: 5 + Math.random() * 6,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.24,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));

  let frames = 0;
  function tick() {
    frames++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.08;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      ctx.restore();
    }
    if (frames < 105) requestAnimationFrame(tick);
    else canvas.classList.add('hidden');
  }
  requestAnimationFrame(tick);
}

function updateJourneyBar(apps = state.applications) {
  let pts = 0;
  for (const a of apps) pts += DAWN_WEIGHTS[a.status] || 0;
  const stageBonus = state.visaStage === 'skilled' ? 2 : state.visaStage === 'graduate' ? 1 : 0;
  const pct = Math.min(100, Math.round(((pts + stageBonus) / 10) * 100));
  if ($('dawnFill')) $('dawnFill').style.width = `${pct}%`;
  if ($('dawnPct')) $('dawnPct').textContent = `${pct}%`;
  if ($('heroDawnOverlay')) $('heroDawnOverlay').style.opacity = ((pct / 100) * 0.95).toFixed(2);
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  $('themeIconSun')?.classList.toggle('hidden', next !== 'dark');
  $('themeIconMoon')?.classList.toggle('hidden', next === 'dark');
  try {
    localStorage.setItem('dreamjob_theme', next);
  } catch {}
}

function initHeadlineWordAnimation() {
  const el = $('heroHeadline');
  if (!el) return;
  const words = el.textContent.trim().split(/\s+/);
  el.innerHTML = words
    .map((w, i) => `<span class="hero-word" style="animation-delay:${i * 55}ms">${escapeHtml(w)}</span>`)
    .join(' ');
}

function setVisaValue(value, label) {
  $('fVisa').value = value;
  $('visaTriggerText').textContent = label || value;
  document.querySelectorAll('#visaMenu .cs-option').forEach((opt) => {
    const isSel = opt.dataset.value === value;
    opt.classList.toggle('selected', isSel);
    opt.setAttribute('aria-selected', isSel ? 'true' : 'false');
  });
}

function animateCountUp(el, target) {
  if (!el) return;
  const end = Number(target) || 0;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduced || state.firstStatsLoaded) {
    el.textContent = String(end);
    el.dataset.target = String(end);
    return;
  }
  const start = Number(el.dataset.target || 0);
  el.dataset.target = String(end);
  const duration = 450;
  const t0 = performance.now();
  function frame(now) {
    const p = Math.min(1, (now - t0) / duration);
    el.textContent = String(Math.round(start + (end - start) * p));
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function renderSkeletons(containerId, count = 6) {
  const el = $(containerId);
  if (!el) return;
  el.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="skeleton-card" aria-hidden="true">
        <div style="display:flex;justify-content:space-between;gap:10px;">
          <div style="display:flex;gap:10px;flex:1;">
            <div class="skel" style="width:42px;height:42px;"></div>
            <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
              <div class="skel" style="height:15px;width:72%;"></div>
              <div class="skel" style="height:12px;width:48%;"></div>
            </div>
          </div>
          <div class="skel" style="width:46px;height:46px;border-radius:50%;"></div>
        </div>
        <div class="skel" style="height:22px;width:65%;"></div>
        <div class="skel" style="height:34px;width:100%;"></div>
      </div>`
    )
    .join('');
}

function getInitials(company = '') {
  const words = company.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return (company.slice(0, 2) || 'DJ').toUpperCase();
}

function getAvatarGradient(company = '') {
  const gradients = [
    'linear-gradient(135deg, #5B5BF0, #818CF8)',
    'linear-gradient(135deg, #7C3AED, #5B5BF0)',
    'linear-gradient(135deg, #0EA5E9, #5B5BF0)',
    'linear-gradient(135deg, #F5B84B, #5B5BF0)',
    'linear-gradient(135deg, #10B981, #0EA5E9)'
  ];
  let hash = 0;
  for (let i = 0; i < company.length; i++) hash = (hash * 31 + company.charCodeAt(i)) | 0;
  return gradients[Math.abs(hash) % gradients.length];
}

function renderScoreRing(score = 50) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.max(0, Math.min(100, score)) / 100) * c;
  return `
    <div class="score-ring" title="Profile Match Score: ${score}%">
      <svg viewBox="0 0 46 46">
        <circle class="ring-bg" cx="23" cy="23" r="${r}"></circle>
        <circle class="ring-fg" cx="23" cy="23" r="${r}" style="--ring-c:${c.toFixed(1)};--ring-target:${offset.toFixed(1)}"></circle>
      </svg>
      <div class="ring-val">${score}%</div>
    </div>`;
}

// DATA FIX: accurate relative dates (<= 90 days)
function getDateMeta(postedAt = '') {
  if (!postedAt) return { label: 'Posted recently', isNew: false };
  const isoMatch = String(postedAt).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const parsed = isoMatch
    ? new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])))
    : new Date(postedAt);
  if (Number.isNaN(parsed.getTime())) return { label: 'Posted recently', isNew: false };
  const diffDays = Math.max(0, Math.min(90, Math.floor((Date.now() - parsed.getTime()) / 86400000)));
  let label;
  if (diffDays === 0) label = 'Posted today';
  else if (diffDays === 1) label = '1 day ago';
  else if (diffDays < 7) label = `${diffDays} days ago`;
  else if (diffDays < 14) label = '1 week ago';
  else if (diffDays < 30) label = `${Math.floor(diffDays / 7)} weeks ago`;
  else if (diffDays < 60) label = '1 month ago';
  else label = '2 months ago';
  return { label, isNew: diffDays < 4 };
}

function getStageAwareVisaDisplay(job) {
  const sig = job.visa_signal || 'Check Policy';
  if (sig === 'No Sponsorship') {
    return { text: 'No sponsorship', cls: 'visa-no', tip: job.visa_notes || 'No visa sponsorship indicated.' };
  }
  if (state.visaStage === 'student') {
    if (sig === 'Likely Sponsors' || sig === 'Visa Friendly / Student OK') {
      return {
        text: job.level === 'Internship' || job.level === 'Industrial Placement' ? 'Likely sponsors · Student OK' : 'Likely sponsors',
        cls: 'visa-ok',
        tip: job.visa_notes || 'Supports Student Visa internships or Skilled Worker return offers.'
      };
    }
    return { text: 'Check Student eligibility', cls: 'visa-check', tip: job.visa_notes || 'Check vacation/placement eligibility.' };
  }
  if (state.visaStage === 'graduate') {
    if (sig === 'Likely Sponsors' || sig === 'Visa Friendly / Student OK') {
      return { text: 'Likely sponsors', cls: 'visa-ok', tip: 'Welcomes Graduate Route & Skilled Worker applicants.' };
    }
    return { text: 'Graduate Route OK', cls: 'visa-ok', tip: 'Unrestricted work permitted during 2-year Graduate Route; verify long-term sponsorship.' };
  }
  if (sig === 'Likely Sponsors' || sig === 'Visa Friendly / Student OK') {
    return { text: 'Likely sponsors', cls: 'visa-ok', tip: job.visa_notes || 'Known Skilled Worker sponsor.' };
  }
  return { text: 'Check sponsorship', cls: 'visa-check', tip: job.visa_notes || 'No explicit Skilled Worker statement detected.' };
}

// --- BROWSE JOBS ---
function setActiveSection(section) {
  state.section = section;
  state.pageLimit = 60;
  document.querySelectorAll('.cat-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.section === section);
  });
  $('btnShowAllSections').textContent = section === 'all' ? 'Viewing All' : 'Show All';
  loadJobs(false, true);
}

function setViewMode(mode) {
  state.viewMode = mode;
  $('viewToggle')?.classList.toggle('map-active', mode === 'map');
  document.querySelectorAll('.vt-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === mode));
  $('listViewContainer').classList.toggle('hidden', mode !== 'list');
  $('mapViewContainer').classList.toggle('hidden', mode !== 'map');
  if (mode === 'map') renderMapJobs();
}

let liveFilterTimer = null;
function scheduleLiveFilter() {
  state.pageLimit = 60;
  clearTimeout(liveFilterTimer);
  liveFilterTimer = setTimeout(() => loadJobs(false, true), 110);
}

async function loadJobs(showSkeleton = true, animateShuffle = false) {
  const seq = ++state.loadSeq;
  if (showSkeleton && state.viewMode === 'list') {
    if (state.section === 'internships') {
      renderSkeletons('summerInternshipsList', 3);
      renderSkeletons('otherInternshipsList', 3);
    } else {
      renderSkeletons('jobsList', 6);
    }
  } else if (animateShuffle && state.viewMode === 'list') {
    document.querySelectorAll('#listViewContainer .job-card').forEach((c) => c.classList.add('shrinking'));
  }

  const params = new URLSearchParams({
    section: state.section,
    q: $('fQuery').value.trim(),
    category: $('fCategory').value,
    level: $('fLevel').value,
    visaType: $('fVisa').value,
    location: $('fLocation').value.trim(),
    workMode: $('fWorkMode').value,
    exclude: $('fExclude').value.trim()
  });

  const data = await api(`/api/jobs?${params.toString()}`);
  if (seq !== state.loadSeq) return;
  state.jobs = data.jobs;

  const counts = data.categoryCounts || {};
  $('countGraduate').textContent = counts.graduate ?? 0;
  $('countSponsored').textContent = counts.sponsored ?? 0;
  $('countInternships').textContent = counts.internships ?? 0;

  const stats = data.stats || {};
  animateCountUp($('statCountTotal'), stats.totalRoles ?? data.total);
  animateCountUp($('statCountSponsored'), stats.sponsoredRoles ?? counts.sponsored ?? 0);
  animateCountUp($('statCountCompanies'), stats.companies ?? 0);
  state.firstStatsLoaded = true;

  const sectionLabel = {
    graduate: 'Graduate Roles',
    sponsored: 'Sponsored Jobs',
    internships: 'Internships',
    all: 'All Categories'
  }[state.section] || 'Roles';
  $('resultsCount').textContent = `${data.total} ${sectionLabel.toLowerCase()}`;

  renderVisibleJobsView();

  renderUkMapPins(data.cityCounts || {});
  if (state.viewMode === 'map') renderMapJobs();
  if (state.activeDrawerJobId) openJobDrawer(state.activeDrawerJobId, true);
}

function renderVisibleJobsView() {
  if (state.section === 'internships') {
    $('jobsList').classList.add('hidden');
    $('internshipsContainer').classList.remove('hidden');

    const summerJobs = state.jobs.filter((j) => j.internship_type === 'Summer Internship');
    const otherJobs = state.jobs.filter((j) => j.internship_type !== 'Summer Internship');

    $('countSummerInternships').textContent = `${summerJobs.length} role(s)`;
    $('countOtherInternships').textContent = `${otherJobs.length} role(s)`;

    $('summerInternshipsList').innerHTML = renderJobCardsHtml(summerJobs, state.pageLimit);
    $('otherInternshipsList').innerHTML = renderJobCardsHtml(otherJobs, state.pageLimit);
  } else {
    $('internshipsContainer').classList.add('hidden');
    $('jobsList').classList.remove('hidden');
    $('jobsList').innerHTML = renderJobCardsHtml(state.jobs, state.pageLimit);
  }
}

function renderJobCardsHtml(jobs, limit = state.pageLimit) {
  if (!jobs.length) {
    return `
      <div class="card empty-state">
        <img src="/assets/empty-isometric.jpg" alt="" style="width:140px;border-radius:16px;margin-bottom:12px;" />
        <p class="muted" style="margin-bottom:12px;">No roles match yet. Try clearing a filter.</p>
        <button type="button" class="btn secondary small" data-action="reset-empty">Reset filters</button>
      </div>`;
  }

  const visible = jobs.slice(0, limit);
  const remaining = Math.max(0, jobs.length - visible.length);

  const cardsHtml = visible
    .map((j, idx) => {
      const checked = state.selectedIds.has(j.id) ? 'checked' : '';
      const isSaved = Boolean(j.application_status);
      const isApplied = j.application_status === 'Applied';
      const typeLabel = j.internship_type || j.level;
      const visaInfo = getStageAwareVisaDisplay(j);
      const dateMeta = getDateMeta(j.posted_at);

      return `
      <article class="job-card" data-card-id="${escapeHtml(j.id)}" tabindex="0" style="animation-delay:${Math.min(idx * 35, 240)}ms">
        <div>
          <div class="job-top">
            <div class="job-identity">
              <input type="checkbox" class="job-select-cb" data-select-id="${escapeHtml(j.id)}" ${checked} title="Select for batch apply" />
              <div class="company-avatar" style="background:${getAvatarGradient(j.company)}">${escapeHtml(getInitials(j.company))}</div>
              <div>
                <h3 class="job-title">${escapeHtml(j.title)}</h3>
                <div class="job-company">${escapeHtml(j.company)} · ${escapeHtml(j.location)}</div>
              </div>
            </div>
            ${renderScoreRing(j.match?.score || 50)}
          </div>

          <div class="badges">
            <span class="badge has-tooltip ${visaInfo.cls}" tabindex="0" data-tooltip="${escapeHtml(visaInfo.tip)}">${escapeHtml(visaInfo.text)}</span>
            <span class="badge">${escapeHtml(typeLabel)}</span>
            ${dateMeta.isNew ? '<span class="badge badge-new">New</span>' : ''}
            ${j.closing_date ? `<span class="badge">Closes ${escapeHtml(j.closing_date)}</span>` : ''}
          </div>

          <div class="job-meta-row">
            ${j.salary ? `<span>${escapeHtml(j.salary)}</span><span>·</span>` : ''}
            <span>${escapeHtml(dateMeta.label)}</span>
            ${j.application_status && !isApplied ? `<span>· <strong style="color:var(--gold-text);">${escapeHtml(j.application_status)}</strong></span>` : ''}
          </div>
        </div>

        <div class="job-footer">
          <button class="btn ${isApplied ? 'applied-btn' : 'primary'} small magnetic" data-action="apply" data-id="${escapeHtml(j.id)}">${isApplied ? '✓ Applied' : 'Apply'}</button>
          <div class="icon-actions-row">
            <button class="icon-btn has-tooltip ${isSaved ? 'saved' : ''}" data-action="save" data-id="${escapeHtml(j.id)}" data-tooltip="${isSaved ? 'Saved in pipeline' : 'Save job'}" aria-label="Save job">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
              </svg>
            </button>
            <button class="icon-btn has-tooltip" data-action="prepare" data-id="${escapeHtml(j.id)}" data-tooltip="Tailor CV for this role" aria-label="Tailor CV">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
            </button>
          </div>
        </div>
      </article>`;
    })
    .join('');

  if (remaining > 0) {
    return `${cardsHtml}
      <div class="empty-state" style="padding:18px 0;">
        <button type="button" class="btn secondary" data-action="show-more">Show ${Math.min(60, remaining)} more roles (${remaining} remaining)</button>
      </div>`;
  }
  return cardsHtml;
}

function renderUkMapPins(cityCounts) {
  const layer = $('ukMapPins');
  if (!layer) return;
  layer.innerHTML = UK_MAP_PINS.map((pin, idx) => {
    const count = cityCounts[pin.city] ?? 0;
    const active = state.mapCity.toLowerCase() === pin.city.toLowerCase() ? 'active' : '';
    return `
      <button type="button" class="map-pin ${active}" data-city="${escapeHtml(pin.city)}" style="left:${pin.x}%;top:${pin.y}%;animation-delay:${idx * 65}ms">
        <span class="map-pin-dot"></span>
        <span>${escapeHtml(pin.city)} (${count})</span>
        <span class="map-pin-hovercard">${count} open role${count === 1 ? '' : 's'} in ${escapeHtml(pin.city)}</span>
      </button>`;
  }).join('');
}

function applyMapZoom() {
  const zoomLayer = $('ukMapZoomLayer');
  if (!zoomLayer) return;
  if (!state.mapCity) {
    zoomLayer.style.transform = 'scale(1) translate3d(0, 0, 0)';
    return;
  }
  const pin = UK_MAP_PINS.find((p) => p.city.toLowerCase() === state.mapCity.toLowerCase());
  if (!pin) return;
  zoomLayer.style.transform = `scale(1.45) translate3d(${pin.zx}%, ${pin.zy}%, 0)`;
}

function renderMapJobs() {
  applyMapZoom();
  const filtered = state.mapCity
    ? state.jobs.filter((j) => `${j.location} ${j.country}`.toLowerCase().includes(state.mapCity.toLowerCase()))
    : state.jobs;
  $('mapCityHeading').textContent = state.mapCity ? `Roles in ${state.mapCity}` : 'All UK & Remote Roles';
  $('mapCityCount').textContent = `${filtered.length} role(s)`;
  $('mapJobsList').innerHTML = renderJobCardsHtml(filtered);
}

// --- VISA JOURNEY STEPPER & POPOVER ---
function setVisaJourneyStage(stage, openPopover = false, persist = false) {
  state.visaStage = stage;
  const order = ['student', 'graduate', 'skilled'];
  const idx = order.indexOf(stage);
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn, i) => {
    btn.classList.toggle('completed', i < idx);
    btn.classList.toggle('active', i === idx);
    btn.setAttribute('aria-expanded', openPopover && i === idx ? 'true' : 'false');
  });

  const info = VISA_STAGE_INFO[stage];
  if (openPopover && info) {
    $('vpBadge').textContent = info.badge;
    $('vpTitle').textContent = info.title;
    $('vpDesc').textContent = info.desc;
    $('vpFilterBtn').textContent = info.cta;
    $('visaPopover').classList.remove('hidden');
  }

  updateJourneyBar();

  if (persist && info && state.profile) {
    api('/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ visa_status: info.visaStatusValue })
    }).then((updated) => {
      state.profile = updated;
      if ($('pVisaStatus')) $('pVisaStatus').value = updated.visa_status;
      loadJobs(false);
    }).catch(() => {});
  }
}

function closeVisaPopover() {
  $('visaPopover').classList.add('hidden');
  document.querySelectorAll('#visaJourney .vj-step').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

// --- SPRING PREVIEW DRAWER + MOVING PLANE TRACK + ANIMATED BARS ---
function openJobDrawer(jobId, keepOpen = false) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job) return;
  state.activeDrawerJobId = jobId;

  $('drawerAvatar').textContent = getInitials(job.company);
  $('drawerAvatar').style.background = getAvatarGradient(job.company);
  $('drawerTitle').textContent = job.title;
  $('drawerMeta').textContent = `${job.company} · ${job.location}`;
  $('drawerScoreRing').innerHTML = renderScoreRing(job.match?.score || 50);

  // Pipeline + moving plane track
  const currentStatus = job.application_status || '';
  const stepIdx = PIPELINE_STEPS.indexOf(currentStatus);
  document.querySelectorAll('#drawerPipeline .pipe-step').forEach((btn, i) => {
    btn.classList.toggle('current', i === stepIdx);
    btn.classList.toggle('done', stepIdx > i);
  });
  const pct = stepIdx >= 0 ? (stepIdx / 3) * 100 : 4;
  $('drawerPlaneFill').style.width = `${pct}%`;
  $('drawerTrackPlane').style.left = `${pct}%`;

  // Animated match breakdown bars
  const score = job.match?.score || 50;
  const matched = job.match?.matchedSkills || [];
  const missing = job.match?.missingSkills || [];
  const totalSkills = Math.max(1, matched.length + missing.length);
  const skillPct = Math.round((matched.length / totalSkills) * 100);
  const visaPct = job.visa_signal === 'No Sponsorship' ? 15 : (job.visa_signal === 'Check Policy' ? 60 : 95);
  $('drawerBars').innerHTML = `
    <div class="mb-row"><span>Overall Fit</span><div class="mb-rail"><div class="mb-fill" style="width:${score}%"></div></div><strong>${score}%</strong></div>
    <div class="mb-row"><span>Skills</span><div class="mb-rail"><div class="mb-fill" style="width:${skillPct}%"></div></div><strong>${skillPct}%</strong></div>
    <div class="mb-row"><span>Visa Fit</span><div class="mb-rail"><div class="mb-fill" style="width:${visaPct}%"></div></div><strong>${visaPct}%</strong></div>
  `;
  requestAnimationFrame(() => {
    document.querySelectorAll('#drawerBars .mb-fill').forEach((bar) => bar.classList.add('filled'));
  });

  const visaInfo = getStageAwareVisaDisplay(job);
  $('drawerBadges').innerHTML = `
    <span class="badge ${visaInfo.cls}">${escapeHtml(visaInfo.text)}</span>
    <span class="badge">${escapeHtml(job.internship_type || job.level)}</span>
    <span class="badge">${escapeHtml(job.work_mode)}</span>
    ${job.salary ? `<span class="badge">${escapeHtml(job.salary)}</span>` : ''}
    ${job.closing_date ? `<span class="badge">Closes ${escapeHtml(job.closing_date)}</span>` : ''}
  `;
  $('drawerVisaInfo').textContent = job.visa_notes || visaInfo.tip;

  $('drawerMatchedSkills').innerHTML = matched.length
    ? matched.map((s) => `<span class="badge visa-ok">✓ ${escapeHtml(s)}</span>`).join('')
    : '<span class="muted small">No matched skills from your CV yet.</span>';

  $('drawerMissingSkills').innerHTML = missing.length
    ? missing.map((s) => `<span class="badge badge-missing">${escapeHtml(s)}</span>`).join('')
    : '';
  const tipEl = $('drawerSkillTip');
  if (missing.length) {
    tipEl.textContent = 'Tip: Add any of the struck-through skills you know to your CV in My CV & Profile.';
    tipEl.classList.remove('hidden');
  } else {
    tipEl.classList.add('hidden');
  }

  $('drawerDesc').textContent = job.description || 'No description provided.';
  $('drawerBackdrop').classList.remove('hidden');
  $('jobDrawer').classList.remove('hidden');
  if (!keepOpen) {
    requestAnimationFrame(() => $('jobDrawer').classList.add('open'));
  } else {
    $('jobDrawer').classList.add('open');
  }
}

function closeJobDrawer() {
  $('jobDrawer').classList.remove('open');
  $('drawerBackdrop').classList.add('hidden');
  setTimeout(() => {
    if (!$('jobDrawer').classList.contains('open')) $('jobDrawer').classList.add('hidden');
  }, 240);
  state.activeDrawerJobId = null;
}

async function updateJobPipelineStatus(jobId, status, { openPortal = false, triggerEl = null } = {}) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (openPortal && job?.apply_url && job.apply_url !== '#') {
    window.open(job.apply_url, '_blank', 'noopener');
  }

  if (status === 'Saved' && triggerEl) spawnSparkles(triggerEl);
  if (status === 'Applied') fireGoldConfetti(42);

  await api('/api/applications', {
    method: 'POST',
    body: JSON.stringify({ job_id: jobId, status })
  });

  await loadApplications();
  await loadJobs(false);

  if (status === 'Saved') showToast('Saved');
  else if (status === 'Applied') showToast('Marked as applied');
  else if (status === 'Offer') {
    fireGoldConfetti(120);
    showToast('Offer! The sky is turning to dawn.');
  } else {
    showToast(`Moved to ${status}`);
  }
}

async function syncLiveJobs() {
  const btn = $('btnSyncJobs');
  const label = $('syncBtnLabel');
  const banner = $('syncStatusBanner');
  const sources = [...document.querySelectorAll('.sync-src:checked')].map((el) => el.value);
  btn.disabled = true;
  btn.classList.add('syncing');
  label.textContent = 'Syncing...';
  banner.classList.remove('hidden');
  banner.textContent = 'Fetching live roles...';

  try {
    const res = await api('/api/jobs/sync', {
      method: 'POST',
      body: JSON.stringify({
        sources,
        query: $('fQuery').value.trim(),
        location: $('fLocation').value.trim() || 'London'
      })
    });
    const okSources = res.report.filter((r) => !r.error).length;
    const skippedNote = res.skippedExpired ? ` (skipped ${res.skippedExpired} expired)` : '';
    banner.textContent = `Updated ${res.totalUpserted} active roles from ${okSources} live source(s)${skippedNote}.`;
    await loadJobs(false);
    showToast(`Synced ${res.totalUpserted} roles`);
  } catch (err) {
    banner.textContent = `Sync error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.classList.remove('syncing');
    label.textContent = 'Sync Live Jobs';
  }
}

function downloadHtmlFile(html, filename = 'tailored-cv.html') {
  if (!html) return;
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function printHtmlDocument(html) {
  if (!html) return;
  const w = window.open('', '_blank', 'width=850,height=950');
  if (!w) {
    alert('Allow popups to print/save PDF, or use Download HTML.');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}

function updateBatchBar() {
  const count = state.selectedIds.size;
  $('batchBar').classList.toggle('hidden', count === 0);
  $('batchCountLabel').textContent = `${count} selected`;
  $('btnBatchApply').textContent = `Apply Selected (${count})`;
}

// --- APPLY STUDIO ---
async function openApplyStudio(jobId) {
  closeJobDrawer();
  switchTab('studio');
  $('studioEmpty').classList.add('hidden');
  $('studioWorkspace').classList.remove('hidden');
  $('studioAiStatus').textContent = 'Preparing tailored CV and screening answers...';

  const data = await api('/api/applications/prepare', {
    method: 'POST',
    body: JSON.stringify({ job_id: jobId, use_ai: true })
  });

  state.activeStudioJobId = jobId;
  state.activeCvHtml = data.application.tailored_cv_html;

  const j = data.job;
  $('studioJobTitle').textContent = j.title;
  $('studioJobMeta').textContent = `${j.company} · ${j.location} · ${j.internship_type || j.level}`;
  $('studioAiStatus').textContent = data.aiStatus;
  $('studioApplyLink').href = j.apply_url;
  $('studioBadges').innerHTML = `
    <span class="badge ${getStageAwareVisaDisplay(j).cls}">${escapeHtml(getStageAwareVisaDisplay(j).text)}</span>
    <span class="badge">Match ${data.match.score}%</span>
  `;

  $('appStatus').value = data.application.status || 'Ready to Apply';
  $('appDeadline').value = data.application.deadline || '';
  $('appNotes').value = data.application.notes || '';
  $('appCoverLetter').value = data.application.cover_letter || '';
  $('cvPreviewFrame').srcdoc = state.activeCvHtml;

  renderScreeningAnswers(data.application.screening_answers || []);
  await loadApplications();
}

function renderScreeningAnswers(answers) {
  $('screeningAnswersList').innerHTML = answers
    .map(
      (a, idx) => `
      <div class="answer-box">
        <div class="q">
          <span>${escapeHtml(a.question)}</span>
          <button class="btn ghost small" type="button" data-copy-answer="${idx}">Copy</button>
        </div>
        <textarea rows="2" class="screening-answer-input" data-idx="${idx}">${escapeHtml(a.answer)}</textarea>
      </div>`
    )
    .join('');
}

async function openQuickApply(jobIds, startIndex = 0) {
  closeJobDrawer();
  const queue = Array.isArray(jobIds) ? jobIds : [jobIds];
  if (!queue.length) return;
  state.batchQueue = queue;
  state.batchIndex = Math.max(0, Math.min(startIndex, queue.length - 1));

  const jobId = state.batchQueue[state.batchIndex];
  $('applyModal').classList.remove('hidden');
  $('qaTitle').textContent = 'Preparing application...';
  $('qaMeta').textContent = '';

  const data = await api('/api/applications/prepare', {
    method: 'POST',
    body: JSON.stringify({ job_id: jobId, use_ai: true })
  });

  state.qaJob = data.job;
  state.qaCvHtml = data.application.tailored_cv_html;

  const isBatch = state.batchQueue.length > 1;
  $('qaBatchBadge').textContent = isBatch
    ? `Batch Apply · ${state.batchIndex + 1} of ${state.batchQueue.length}`
    : `Quick Apply · ${data.match.score}% match`;
  $('qaPrevRole').classList.toggle('hidden', !isBatch || state.batchIndex === 0);
  $('qaNextRole').classList.toggle('hidden', !isBatch || state.batchIndex >= state.batchQueue.length - 1);

  $('qaTitle').textContent = data.job.title;
  $('qaMeta').textContent = `${data.job.company} · ${data.job.location} · ${data.job.visa_signal}`;

  const p = state.profile || {};
  $('qaCandidateBar').innerHTML = `
    <span><strong>Candidate:</strong> ${escapeHtml(p.full_name || '')} (${escapeHtml(p.email || '')})</span>
    <span><strong>Visa:</strong> ${escapeHtml(p.visa_status || '')}</span>
  `;

  $('qaDeadline').value = data.application.deadline || '';
  $('qaNotes').value = data.application.notes || '';
  $('qaCoverLetter').value = data.application.cover_letter || '';

  const answers = data.application.screening_answers || [];
  $('qaAnswers').innerHTML = answers
    .map(
      (a, idx) => `
      <div class="answer-box">
        <div class="q">
          <span>${escapeHtml(a.question)}</span>
          <button class="btn ghost small" type="button" data-qa-copy="${idx}">Copy</button>
        </div>
        <textarea rows="2" class="qa-answer-input" data-idx="${idx}">${escapeHtml(a.answer)}</textarea>
      </div>`
    )
    .join('');

  await loadApplications();
  await loadJobs(false);
}

async function submitQuickApply(status) {
  if (!state.qaJob) return;
  const answerBoxes = [...document.querySelectorAll('#qaAnswers .answer-box')];
  const screening_answers = answerBoxes.map((box) => ({
    question: box.querySelector('.q span').textContent,
    answer: box.querySelector('textarea').value
  }));

  if (status === 'Applied' && state.qaJob.apply_url && state.qaJob.apply_url !== '#') {
    window.open(state.qaJob.apply_url, '_blank', 'noopener');
  }

  await api('/api/applications', {
    method: 'POST',
    body: JSON.stringify({
      job_id: state.qaJob.id,
      status,
      deadline: $('qaDeadline').value,
      notes: $('qaNotes').value,
      cover_letter: $('qaCoverLetter').value,
      screening_answers
    })
  });

  await loadApplications();
  await loadJobs(false);
  if (status === 'Applied') fireGoldConfetti(42);
  showToast(status === 'Applied' ? 'Marked as applied' : 'Saved');

  if (state.batchQueue.length > 1 && state.batchIndex < state.batchQueue.length - 1) {
    await openQuickApply(state.batchQueue, state.batchIndex + 1);
  } else {
    $('applyModal').classList.add('hidden');
  }
}

async function saveActiveApplication(overrideStatus = null) {
  if (!state.activeStudioJobId) return;
  const answerBoxes = [...document.querySelectorAll('#screeningAnswersList .answer-box')];
  const screening_answers = answerBoxes.map((box) => ({
    question: box.querySelector('.q span').textContent,
    answer: box.querySelector('textarea').value
  }));

  const status = overrideStatus || $('appStatus').value;
  $('appStatus').value = status;

  await api('/api/applications', {
    method: 'POST',
    body: JSON.stringify({
      job_id: state.activeStudioJobId,
      status,
      deadline: $('appDeadline').value,
      notes: $('appNotes').value,
      cover_letter: $('appCoverLetter').value,
      screening_answers
    })
  });
  await loadApplications();
  await loadJobs(false);
  if (status === 'Offer') {
    fireGoldConfetti(120);
    showToast('Offer! The sky is turning to dawn.');
  } else {
    if (status === 'Applied') fireGoldConfetti(42);
    showToast(status === 'Applied' ? 'Marked as applied' : 'Saved');
  }
}

// --- APPLICATION TRACKER ---
async function loadApplications() {
  const apps = await api('/api/applications');
  state.applications = apps;
  renderTracker(apps);
  updateJourneyBar(apps);
}

function renderTracker(apps) {
  const stages = ['Saved', 'Ready to Apply', 'Applied', 'Assessment / OA', 'Interview', 'Offer'];
  $('trackerKpis').innerHTML = stages
    .map((st) => {
      const count = apps.filter((a) => a.status === st).length;
      return `<div class="kpi"><div class="val">${count}</div><div class="lbl">${st}</div></div>`;
    })
    .join('');

  const filter = $('trackerStatusFilter').value;
  const visible = filter === 'All' ? apps : apps.filter((a) => a.status === filter);
  const tbody = $('trackerTableBody');
  if (!visible.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">No applications in this stage yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = visible
    .map(
      (a) => `
      <tr>
        <td><strong>${escapeHtml(a.company)}</strong><br /><span class="muted">${escapeHtml(a.title)}</span></td>
        <td>${escapeHtml(a.location)}<br /><span class="small muted">${escapeHtml(a.level)}</span></td>
        <td><span class="badge ${getStageAwareVisaDisplay(a).cls}">${escapeHtml(a.visa_signal)}</span></td>
        <td>
          <select class="tracker-stage" data-job-id="${escapeHtml(a.job_id)}">
            ${['Saved', 'Ready to Apply', 'Applied', 'Assessment / OA', 'Interview', 'Offer', 'Rejected']
              .map((s) => `<option value="${s}" ${a.status === s ? 'selected' : ''}>${s}</option>`)
              .join('')}
          </select>
        </td>
        <td>${escapeHtml(a.deadline || '—')}</td>
        <td class="small muted">${escapeHtml((a.notes || '').slice(0, 80))}</td>
        <td>
          <div class="actions-row">
            <button class="btn secondary small" data-open-studio="${escapeHtml(a.job_id)}">Studio</button>
            <a class="btn ghost small" href="${escapeHtml(a.apply_url)}" target="_blank" rel="noopener">↗</a>
            <button class="btn ghost small" data-del-app="${escapeHtml(a.job_id)}">✕</button>
          </div>
        </td>
      </tr>`
    )
    .join('');
}

// --- PROFILE & SOURCES ---
async function loadProfileAndSettings() {
  const p = await api('/api/profile');
  state.profile = p;
  $('pFullName').value = p.full_name || '';
  $('pEmail').value = p.email || '';
  $('pPhone').value = p.phone || '';
  $('pLocation').value = p.location || '';
  $('pLinkedin').value = p.linkedin || '';
  $('pGithub').value = p.github || '';
  $('pHeadline').value = p.headline || '';
  $('pSummary').value = p.summary || '';
  $('pSkills').value = (p.skills || []).join(', ');
  $('pVisaStatus').value = p.visa_status || 'Need Skilled Worker Visa Sponsorship';
  $('pExpectedGrad').value = p.work_auth?.expected_graduation || '';
  $('pAuthSponsor').value = p.work_auth?.require_sponsorship_uk || '';
  $('pAuthRight').value = p.work_auth?.right_to_work_uk || '';
  $('pEducationJson').value = JSON.stringify(p.education || [], null, 2);
  $('pExperienceJson').value = JSON.stringify(p.experience || [], null, 2);
  $('pProjectsJson').value = JSON.stringify(p.projects || [], null, 2);

  let initialStage = 'student';
  if (/graduate route/i.test(p.visa_status || '')) initialStage = 'graduate';
  else if (/skilled worker|h-?1b|right to work/i.test(p.visa_status || '')) initialStage = 'skilled';
  setVisaJourneyStage(initialStage, false, false);

  const s = await api('/api/settings');
  $('sAiProvider').value = s.ai_provider || 'none';
  $('sAiBaseUrl').value = s.ai_base_url || 'https://api.openai.com/v1';
  $('sAiModel').value = s.ai_model || 'gpt-4o-mini';
  $('sAiKeyBadge').textContent = s.ai_api_key_set ? '(Saved)' : '';
  $('sAdzunaId').value = s.adzuna_app_id || '';
  $('sAdzunaBadge').textContent = s.adzuna_app_key_set ? '(Saved)' : '';
  $('sReedBadge').textContent = s.reed_api_key_set ? '(Saved)' : '';

  await loadBoards();
}

async function saveProfile() {
  const msg = $('profileSaveMsg');
  try {
    const education = JSON.parse($('pEducationJson').value || '[]');
    const experience = JSON.parse($('pExperienceJson').value || '[]');
    const projects = JSON.parse($('pProjectsJson').value || '[]');
    const skills = $('pSkills').value.split(',').map((s) => s.trim()).filter(Boolean);

    const updated = await api('/api/profile', {
      method: 'PUT',
      body: JSON.stringify({
        full_name: $('pFullName').value,
        email: $('pEmail').value,
        phone: $('pPhone').value,
        location: $('pLocation').value,
        linkedin: $('pLinkedin').value,
        github: $('pGithub').value,
        headline: $('pHeadline').value,
        summary: $('pSummary').value,
        skills,
        visa_status: $('pVisaStatus').value,
        work_auth: {
          ...(state.profile?.work_auth || {}),
          expected_graduation: $('pExpectedGrad').value,
          require_sponsorship_uk: $('pAuthSponsor').value,
          right_to_work_uk: $('pAuthRight').value
        },
        education,
        experience,
        projects
      })
    });
    state.profile = updated;
    let nextStage = 'student';
    if (/graduate route/i.test($('pVisaStatus').value)) nextStage = 'graduate';
    else if (/skilled worker|h-?1b|right to work/i.test($('pVisaStatus').value)) nextStage = 'skilled';
    setVisaJourneyStage(nextStage, false, false);
    msg.classList.remove('hidden');
    msg.textContent = 'Profile saved!';
    showToast('Profile saved');
    await loadJobs(false);
  } catch (err) {
    msg.classList.remove('hidden');
    msg.textContent = `Could not save profile: ${err.message}`;
  }
}

async function loadBoards() {
  const boards = await api('/api/boards');
  $('boardsList').innerHTML = boards
    .map(
      (b) => `
      <div class="board-item">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" class="board-toggle" data-id="${b.id}" ${b.enabled ? 'checked' : ''} style="width:auto;" />
          <strong>${escapeHtml(b.company_name)}</strong>
          <span class="muted">(${escapeHtml(b.provider)}/${escapeHtml(b.slug)})</span>
        </label>
        <div class="actions-row">
          <span class="badge">${escapeHtml(b.sponsors_uk)}</span>
          <button class="btn ghost small" data-del-board="${b.id}">✕</button>
        </div>
      </div>`
    )
    .join('');
}

function resetAllFilters() {
  $('fQuery').value = '';
  $('fCategory').value = 'All';
  $('fLevel').value = 'All';
  setVisaValue('Any', 'Any Visa');
  $('fLocation').value = '';
  $('fWorkMode').value = 'All';
  $('fExclude').value = '';
  state.mapCity = '';
  $('searchSuggestions').classList.add('hidden');
  loadJobs(false, true);
}

// --- AUTOCOMPLETE SUGGESTIONS ---
function updateSuggestions(text, targetInput) {
  const menu = $('searchSuggestions');
  const q = text.trim().toLowerCase();
  if (!q) {
    menu.classList.add('hidden');
    return;
  }
  const matches = SUGGESTION_POOL.filter(
    (s) => s.target === targetInput && s.label.toLowerCase().includes(q) && s.label.toLowerCase() !== q
  ).slice(0, 6);
  if (!matches.length) {
    menu.classList.add('hidden');
    return;
  }
  menu.innerHTML = matches
    .map(
      (m) => `
      <button type="button" class="sugg-item" data-sugg-val="${escapeHtml(m.label)}" data-sugg-target="${m.target}">
        <span>${escapeHtml(m.label)}</span>
        <span class="sugg-type">${m.type}</span>
      </button>`
    )
    .join('');
  menu.classList.remove('hidden');
}

// --- EVENT WIRING ---
function handleJobCardAction(e) {
  const cb = e.target.closest('.job-select-cb');
  if (cb) {
    e.stopPropagation();
    const id = cb.dataset.selectId;
    if (cb.checked) state.selectedIds.add(id);
    else state.selectedIds.delete(id);
    updateBatchBar();
    return;
  }
  const btn = e.target.closest('button[data-action]');
  if (btn) {
    e.stopPropagation();
    const action = btn.dataset.action;
    if (action === 'reset-empty') {
      resetAllFilters();
      return;
    }
    if (action === 'show-more') {
      state.pageLimit += 60;
      renderVisibleJobsView();
      if (state.viewMode === 'map') renderMapJobs();
      return;
    }
    const jobId = btn.dataset.id;
    if (action === 'apply') {
      updateJobPipelineStatus(jobId, 'Applied', { openPortal: true, triggerEl: btn });
    } else if (action === 'prepare') {
      openApplyStudio(jobId);
    } else if (action === 'save') {
      updateJobPipelineStatus(jobId, 'Saved', { triggerEl: btn });
    }
    return;
  }
  if (e.target.closest('.has-tooltip')) return;
  const card = e.target.closest('.job-card[data-card-id]');
  if (card) openJobDrawer(card.dataset.cardId);
}

document.addEventListener('DOMContentLoaded', async () => {
  // Init theme (Light default, optional Dark toggle)
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem('dreamjob_theme') || 'light'; } catch {}
  applyTheme(savedTheme);
  $('themeToggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  initHeadlineWordAnimation();

  // Scroll Reveal Observer (threshold: 0 ensures tall containers never get stuck invisible)
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0 }
  );
  document.querySelectorAll('.reveal-section').forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight + 120) el.classList.add('in-view');
    else io.observe(el);
  });

  // Desktop cursor glow + hero parallax + magnetic buttons
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia?.('(pointer: fine)').matches;
  if (!reducedMotion && finePointer) {
    const cursorEl = $('cursorGlow');
    document.addEventListener('mousemove', (e) => {
      if (cursorEl) cursorEl.style.transform = `translate3d(${e.clientX - 140}px, ${e.clientY - 140}px, 0)`;
    }, { passive: true });

    const heroEl = $('heroSection');
    heroEl?.addEventListener('mousemove', (e) => {
      const rect = heroEl.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      document.querySelectorAll('#heroParallaxStage .parallax-layer').forEach((layer) => {
        const d = Number(layer.dataset.depth || 0.04) * 320;
        layer.style.transform = `translate3d(${nx * d}px, ${ny * d}px, 0)`;
      });
    }, { passive: true });

    document.querySelectorAll('#categoryCards .cat-card').forEach((card) => {
      card.addEventListener('mousemove', (e) => {
        const r = card.getBoundingClientRect();
        const rx = ((e.clientY - r.top) / r.height - 0.5) * -8;
        const ry = ((e.clientX - r.left) / r.width - 0.5) * 10;
        card.style.transform = `translate3d(0, -3px, 0) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg)`;
      });
      card.addEventListener('mouseleave', () => { card.style.transform = ''; });
    });

    document.addEventListener('mousemove', (e) => {
      const mag = e.target.closest('.magnetic');
      document.querySelectorAll('.magnetic').forEach((b) => {
        if (b !== mag) b.style.transform = '';
      });
      if (mag) {
        const r = mag.getBoundingClientRect();
        const dx = ((e.clientX - r.left) / r.width - 0.5) * 6;
        const dy = ((e.clientY - r.top) / r.height - 0.5) * 4;
        mag.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      }
    }, { passive: true });
  }

  document.querySelectorAll('.tab').forEach((btn) =>
    btn.addEventListener('click', () => switchTab(btn.dataset.tab))
  );

  const hv = $('heroVideo');
  hv?.addEventListener('error', () => { hv.style.display = 'none'; });

  document.querySelectorAll('.cat-card').forEach((card) => {
    const vid = card.querySelector('.cat-hover-video');
    if (vid) {
      vid.addEventListener('loadeddata', () => vid.classList.add('has-video'));
      vid.addEventListener('error', () => vid.remove());
      card.addEventListener('mouseenter', () => { if (vid.classList.contains('has-video')) vid.play().catch(() => {}); });
      card.addEventListener('mouseleave', () => { vid.pause(); vid.currentTime = 0; });
    }
  });

  // Custom Visa Dropdown
  const visaMenu = $('visaMenu');
  const visaTrigger = $('visaTrigger');
  visaTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = visaMenu.classList.toggle('hidden');
    visaTrigger.setAttribute('aria-expanded', open ? 'false' : 'true');
  });
  visaMenu.addEventListener('click', (e) => {
    const opt = e.target.closest('.cs-option');
    if (!opt) return;
    setVisaValue(opt.dataset.value, opt.textContent.trim());
    visaMenu.classList.add('hidden');
    visaTrigger.setAttribute('aria-expanded', 'false');
    loadJobs(false, true);
  });

  // Live Autocomplete Suggestions
  $('searchSuggestions').addEventListener('click', (e) => {
    const item = e.target.closest('.sugg-item');
    if (!item) return;
    if (item.dataset.suggTarget === 'location') $('fLocation').value = item.dataset.suggVal;
    else $('fQuery').value = item.dataset.suggVal;
    $('searchSuggestions').classList.add('hidden');
    loadJobs(false, true);
  });

  // Visa Stepper + Popover
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const stage = btn.dataset.stage;
      const alreadyOpen = !$('visaPopover').classList.contains('hidden') && state.visaStage === stage;
      if (alreadyOpen) closeVisaPopover();
      else {
        setVisaJourneyStage(stage, true, true);
        loadJobs(false);
      }
    });
  });
  $('vpClose').addEventListener('click', closeVisaPopover);
  $('vpFilterBtn').addEventListener('click', () => {
    const info = VISA_STAGE_INFO[state.visaStage];
    closeVisaPopover();
    switchTab('discover');
    info?.action();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#visaDropdown')) {
      visaMenu.classList.add('hidden');
      visaTrigger.setAttribute('aria-expanded', 'false');
    }
    if (!e.target.closest('.visa-journey-wrap')) closeVisaPopover();
    if (!e.target.closest('.hero-search-wrap')) $('searchSuggestions').classList.add('hidden');
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === '/' && !isTyping) {
      e.preventDefault();
      switchTab('discover');
      $('fQuery').focus();
    } else if (e.key === 'Escape') {
      visaMenu.classList.add('hidden');
      visaTrigger.setAttribute('aria-expanded', 'false');
      $('searchSuggestions').classList.add('hidden');
      closeVisaPopover();
      closeJobDrawer();
      $('applyModal').classList.add('hidden');
      $('importModal').classList.add('hidden');
    } else if (e.key === 'Enter' && document.activeElement?.classList.contains('job-card')) {
      openJobDrawer(document.activeElement.dataset.cardId);
    }
  });

  $('categoryCards').addEventListener('click', (e) => {
    const card = e.target.closest('button[data-section]');
    if (card) setActiveSection(card.dataset.section);
  });

  document.querySelectorAll('.vt-btn').forEach((btn) =>
    btn.addEventListener('click', () => setViewMode(btn.dataset.view))
  );

  $('ukMapPins').addEventListener('click', (e) => {
    const pin = e.target.closest('button[data-city]');
    if (!pin) return;
    state.mapCity = state.mapCity === pin.dataset.city ? '' : pin.dataset.city;
    document.querySelectorAll('.map-pin').forEach((p) =>
      p.classList.toggle('active', p.dataset.city === state.mapCity)
    );
    renderMapJobs();
  });
  $('btnClearMapCity').addEventListener('click', () => {
    state.mapCity = '';
    document.querySelectorAll('.map-pin').forEach((p) => p.classList.remove('active'));
    renderMapJobs();
  });

  $('btnShowAllSections').addEventListener('click', () => setActiveSection('all'));
  $('btnToggleMoreFilters').addEventListener('click', () => {
    $('moreFiltersPanel').classList.toggle('hidden');
  });

  $('fQuery').addEventListener('input', (e) => {
    updateSuggestions(e.target.value, 'query');
    scheduleLiveFilter();
  });
  $('fLocation').addEventListener('input', (e) => {
    updateSuggestions(e.target.value, 'location');
    scheduleLiveFilter();
  });
  $('fCategory').addEventListener('change', () => loadJobs(false, true));
  $('fWorkMode').addEventListener('change', () => loadJobs(false, true));
  $('fExclude').addEventListener('input', scheduleLiveFilter);

  $('btnApplyFilters').addEventListener('click', () => {
    $('searchSuggestions').classList.add('hidden');
    loadJobs(false, true);
  });
  $('fQuery').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { $('searchSuggestions').classList.add('hidden'); loadJobs(false, true); }
  });
  $('fLocation').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { $('searchSuggestions').classList.add('hidden'); loadJobs(false, true); }
  });

  $('btnResetFilters').addEventListener('click', resetAllFilters);
  $('btnSyncJobs').addEventListener('click', syncLiveJobs);
  $('btnGoDiscover').addEventListener('click', () => switchTab('discover'));

  $('jobsList').addEventListener('click', handleJobCardAction);
  $('internshipsContainer').addEventListener('click', handleJobCardAction);
  $('mapJobsList').addEventListener('click', handleJobCardAction);

  $('btnCloseDrawer').addEventListener('click', closeJobDrawer);
  $('drawerBackdrop').addEventListener('click', closeJobDrawer);
  $('drawerPipeline').addEventListener('click', (e) => {
    const step = e.target.closest('button[data-pipe]');
    if (!step || !state.activeDrawerJobId) return;
    updateJobPipelineStatus(state.activeDrawerJobId, step.dataset.pipe);
  });
  $('drawerApplyBtn').addEventListener('click', () => {
    if (state.activeDrawerJobId) updateJobPipelineStatus(state.activeDrawerJobId, 'Applied', { openPortal: true });
  });
  $('drawerTailorBtn').addEventListener('click', () => {
    if (state.activeDrawerJobId) openApplyStudio(state.activeDrawerJobId);
  });

  $('btnBatchApply').addEventListener('click', async () => {
    if (state.selectedIds.size > 0) await openQuickApply([...state.selectedIds], 0);
  });
  $('btnClearBatch').addEventListener('click', () => {
    state.selectedIds.clear();
    updateBatchBar();
    loadJobs(false);
  });

  $('btnRegeneratePackage').addEventListener('click', () => {
    if (state.activeStudioJobId) openApplyStudio(state.activeStudioJobId);
  });
  $('btnSaveApplication').addEventListener('click', () => saveActiveApplication());
  $('btnStudioApplyNow').addEventListener('click', async () => {
    const url = $('studioApplyLink').getAttribute('href');
    if (url && url !== '#') window.open(url, '_blank', 'noopener');
    await saveActiveApplication('Applied');
  });
  $('btnCopyCoverLetter').addEventListener('click', () => {
    navigator.clipboard?.writeText($('appCoverLetter').value);
    showToast('Cover letter copied');
  });
  $('btnPrintCv').addEventListener('click', () => {
    const win = $('cvPreviewFrame').contentWindow;
    if (win) { win.focus(); win.print(); }
  });
  $('btnDownloadCvHtml').addEventListener('click', () => downloadHtmlFile(state.activeCvHtml));

  $('screeningAnswersList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-copy-answer]');
    if (!btn) return;
    const ta = document.querySelector(`.screening-answer-input[data-idx="${btn.dataset.copyAnswer}"]`);
    if (ta) { navigator.clipboard?.writeText(ta.value); showToast('Copied answer'); }
  });

  $('btnCloseApplyModal').addEventListener('click', () => $('applyModal').classList.add('hidden'));
  $('qaPrintCv').addEventListener('click', () => printHtmlDocument(state.qaCvHtml));
  $('qaDownloadCv').addEventListener('click', () => downloadHtmlFile(state.qaCvHtml));
  $('qaOpenFullStudio').addEventListener('click', async () => {
    if (!state.qaJob) return;
    $('applyModal').classList.add('hidden');
    await openApplyStudio(state.qaJob.id);
  });
  $('qaCopyCover').addEventListener('click', () => { navigator.clipboard?.writeText($('qaCoverLetter').value); showToast('Cover letter copied'); });
  $('qaCopyAllAnswers').addEventListener('click', () => {
    const text = [...document.querySelectorAll('#qaAnswers .answer-box')]
      .map((b) => `${b.querySelector('.q span').textContent}\n${b.querySelector('textarea').value}`)
      .join('\n\n');
    navigator.clipboard?.writeText(text);
    showToast('All answers copied');
  });
  $('qaAnswers').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-qa-copy]');
    if (!btn) return;
    const ta = document.querySelector(`.qa-answer-input[data-idx="${btn.dataset.qaCopy}"]`);
    if (ta) { navigator.clipboard?.writeText(ta.value); showToast('Copied answer'); }
  });
  $('qaPrevRole').addEventListener('click', () => openQuickApply(state.batchQueue, state.batchIndex - 1));
  $('qaNextRole').addEventListener('click', () => openQuickApply(state.batchQueue, state.batchIndex + 1));
  $('qaSaveDraft').addEventListener('click', () => submitQuickApply('Ready to Apply'));
  $('qaLaunchAndApply').addEventListener('click', () => submitQuickApply('Applied'));

  $('trackerStatusFilter').addEventListener('change', () => renderTracker(state.applications));
  $('trackerTableBody').addEventListener('change', async (e) => {
    if (!e.target.classList.contains('tracker-stage')) return;
    await updateJobPipelineStatus(e.target.dataset.jobId, e.target.value);
  });
  $('trackerTableBody').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('button[data-open-studio]');
    if (openBtn) return openApplyStudio(openBtn.dataset.openStudio);
    const delBtn = e.target.closest('button[data-del-app]');
    if (delBtn) {
      await api(`/api/applications/${delBtn.dataset.delApp}`, { method: 'DELETE' });
      await loadApplications();
      await loadJobs(false);
      showToast('Removed from tracker');
    }
  });

  $('btnSaveProfile').addEventListener('click', saveProfile);
  $('btnSaveSettings').addEventListener('click', async () => {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        ai_provider: $('sAiProvider').value,
        ai_api_key: $('sAiKey').value,
        ai_base_url: $('sAiBaseUrl').value,
        ai_model: $('sAiModel').value,
        adzuna_app_id: $('sAdzunaId').value,
        adzuna_app_key: $('sAdzunaKey').value,
        reed_api_key: $('sReedKey').value
      })
    });
    $('settingsSaveMsg').classList.remove('hidden');
    $('settingsSaveMsg').textContent = 'API settings saved!';
    showToast('Settings saved');
    await loadProfileAndSettings();
  });

  $('btnAddBoard').addEventListener('click', async () => {
    await api('/api/boards', {
      method: 'POST',
      body: JSON.stringify({
        provider: $('bProvider').value,
        company_name: $('bCompany').value,
        slug: $('bSlug').value,
        sponsors_uk: $('bSponsor').value
      })
    });
    $('bCompany').value = '';
    $('bSlug').value = '';
    await loadBoards();
    showToast('Company board added');
  });

  $('boardsList').addEventListener('change', async (e) => {
    if (!e.target.classList.contains('board-toggle')) return;
    await api(`/api/boards/${e.target.dataset.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: e.target.checked })
    });
  });

  $('boardsList').addEventListener('click', async (e) => {
    const del = e.target.closest('button[data-del-board]');
    if (!del) return;
    await api(`/api/boards/${del.dataset.delBoard}`, { method: 'DELETE' });
    await loadBoards();
  });

  const closeModal = () => {
    $('importModal').classList.add('hidden');
    $('importError').classList.add('hidden');
  };
  $('btnOpenImportModal').addEventListener('click', () => {
    $('importError').classList.add('hidden');
    $('importModal').classList.remove('hidden');
  });
  $('btnCloseImportModal').addEventListener('click', closeModal);
  $('btnCancelImport').addEventListener('click', closeModal);
  $('btnSubmitImport').addEventListener('click', async () => {
    const errEl = $('importError');
    errEl.classList.add('hidden');
    try {
      await api('/api/jobs/custom', {
        method: 'POST',
        body: JSON.stringify({
          title: $('mTitle').value,
          company: $('mCompany').value,
          location: $('mLocation').value,
          apply_url: $('mUrl').value,
          closing_date: $('mDeadline').value,
          salary: $('mSalary').value,
          tags: $('mTags').value,
          description: $('mDesc').value
        })
      });
      closeModal();
      $('mTitle').value = '';
      $('mCompany').value = '';
      $('mDeadline').value = '';
      $('mDesc').value = '';
      await loadJobs(false, true);
      showToast('Job added');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  await loadApplications();
  await Promise.all([loadProfileAndSettings(), loadJobs(true)]);
});
