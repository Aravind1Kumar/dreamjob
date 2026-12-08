const state = {
  section: 'graduate', // 'graduate' | 'sponsored' | 'internships' | 'all'
  viewMode: 'list', // 'list' | 'map'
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
  qaCvHtml: ''
};

const VISA_STAGE_INFO = {
  student: {
    badge: 'Stage 1 · Current Study',
    title: 'UK Student Visa',
    desc: 'Permits full-time summer internships (during official university holidays) and assessed industrial placements without separate employer sponsorship.',
    cta: 'Show Internships',
    action: () => {
      setVisaValue('Student / Intern Friendly', 'Student / Intern Friendly');
      setActiveSection('internships');
    }
  },
  graduate: {
    badge: 'Stage 2 · Post-Study Bridge',
    title: 'Graduate Route Visa',
    desc: 'Gives eligible UK graduates 2 years (3 for PhD) of unrestricted work authorization—ideal for building UK experience while transitioning to a sponsored role.',
    cta: 'Show Graduate Roles',
    action: () => {
      setVisaValue('Any', 'Any Visa');
      setActiveSection('graduate');
    }
  },
  skilled: {
    badge: 'Stage 3 · Long-Term Sponsorship',
    title: 'Skilled Worker Visa',
    desc: 'Long-term employer-sponsored visa. Recent graduates under 26 or switching from Student/Graduate visas qualify for the UK new-entrant salary floor (£33,400+ or 70% going rate).',
    cta: 'Show Sponsored Jobs',
    action: () => {
      setVisaValue('Skilled Worker / Work Visa', 'Skilled Worker / Work Visa');
      setActiveSection('sponsored');
    }
  }
};

const UK_MAP_PINS = [
  { city: 'Edinburgh', x: 52, y: 31 },
  { city: 'Glasgow', x: 42, y: 33 },
  { city: 'Belfast', x: 25, y: 44 },
  { city: 'Leeds', x: 58, y: 54 },
  { city: 'Manchester', x: 50, y: 58 },
  { city: 'Birmingham', x: 54, y: 69 },
  { city: 'Cambridge', x: 74, y: 72 },
  { city: 'Oxford', x: 59, y: 77 },
  { city: 'Bristol', x: 46, y: 80 },
  { city: 'London', x: 71, y: 80 }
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

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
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
  if (reduced) {
    el.textContent = String(end);
    return;
  }
  const start = Number(el.dataset.target || 0);
  el.dataset.target = String(end);
  const duration = 350;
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
            <div class="skel" style="width:40px;height:40px;"></div>
            <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
              <div class="skel" style="height:15px;width:72%;"></div>
              <div class="skel" style="height:12px;width:48%;"></div>
            </div>
          </div>
          <div class="skel" style="width:44px;height:44px;border-radius:50%;"></div>
        </div>
        <div class="skel" style="height:22px;width:65%;"></div>
        <div class="skel" style="height:36px;width:100%;"></div>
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
    'linear-gradient(135deg, #6366f1, #3b82f6)',
    'linear-gradient(135deg, #8b5cf6, #6366f1)',
    'linear-gradient(135deg, #0ea5e9, #6366f1)',
    'linear-gradient(135deg, #f5b84b, #6366f1)',
    'linear-gradient(135deg, #10b981, #0ea5e9)'
  ];
  let hash = 0;
  for (let i = 0; i < company.length; i++) hash = (hash * 31 + company.charCodeAt(i)) | 0;
  return gradients[Math.abs(hash) % gradients.length];
}

function renderScoreRing(score = 50) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.max(0, Math.min(100, score)) / 100) * c;
  const color = score >= 70 ? '#F5B84B' : score >= 50 ? '#818cf8' : '#f87171';
  return `
    <div class="score-ring" title="Profile Match Score: ${score}%">
      <svg viewBox="0 0 46 46">
        <circle class="ring-bg" cx="23" cy="23" r="${r}"></circle>
        <circle class="ring-fg" cx="23" cy="23" r="${r}" stroke="${color}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
      </svg>
      <div class="ring-val">${score}%</div>
    </div>`;
}

function visaBadgeClass(signal) {
  if (signal === 'Likely Sponsors' || signal === 'Visa Friendly / Student OK') return 'visa-ok';
  if (signal === 'No Sponsorship') return 'visa-no';
  return 'visa-check';
}

// --- BROWSE JOBS ---
function setActiveSection(section) {
  state.section = section;
  document.querySelectorAll('.cat-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.section === section);
  });
  $('btnShowAllSections').textContent = section === 'all' ? 'Viewing All' : 'Show All';
  loadJobs();
}

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll('.vt-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === mode));
  $('listViewContainer').classList.toggle('hidden', mode !== 'list');
  $('mapViewContainer').classList.toggle('hidden', mode !== 'map');
  if (mode === 'map') renderMapJobs();
}

async function loadJobs(showSkeleton = true) {
  if (showSkeleton && state.viewMode === 'list') {
    if (state.section === 'internships') {
      renderSkeletons('summerInternshipsList', 3);
      renderSkeletons('otherInternshipsList', 3);
    } else {
      renderSkeletons('jobsList', 6);
    }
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
  state.jobs = data.jobs;

  const counts = data.categoryCounts || {};
  $('countGraduate').textContent = counts.graduate ?? 0;
  $('countSponsored').textContent = counts.sponsored ?? 0;
  $('countInternships').textContent = counts.internships ?? 0;

  const stats = data.stats || {};
  animateCountUp($('statCountTotal'), stats.totalRoles ?? data.total);
  animateCountUp($('statCountSponsored'), stats.sponsoredRoles ?? counts.sponsored ?? 0);
  animateCountUp($('statCountCompanies'), stats.companies ?? 0);

  const sectionLabel = {
    graduate: 'Graduate Roles',
    sponsored: 'Sponsored Jobs',
    internships: 'Internships',
    all: 'All Categories'
  }[state.section] || 'Roles';
  $('resultsCount').textContent = `${data.total} ${sectionLabel.toLowerCase()}`;

  if (state.section === 'internships') {
    $('jobsList').classList.add('hidden');
    $('internshipsContainer').classList.remove('hidden');

    const summerJobs = data.jobs.filter((j) => j.internship_type === 'Summer Internship');
    const otherJobs = data.jobs.filter((j) => j.internship_type !== 'Summer Internship');

    $('countSummerInternships').textContent = `${summerJobs.length} role(s)`;
    $('countOtherInternships').textContent = `${otherJobs.length} role(s)`;

    $('summerInternshipsList').innerHTML = renderJobCardsHtml(summerJobs, 'No summer internships match your current filters.');
    $('otherInternshipsList').innerHTML = renderJobCardsHtml(otherJobs, 'No placements or off-cycle internships match your current filters.');
  } else {
    $('internshipsContainer').classList.add('hidden');
    $('jobsList').classList.remove('hidden');
    $('jobsList').innerHTML = renderJobCardsHtml(data.jobs, 'No roles match your current filters. Try clearing filters or clicking Sync Live Jobs.');
  }

  renderUkMapPins(data.cityCounts || {});
  if (state.viewMode === 'map') renderMapJobs();
}

function renderJobCardsHtml(jobs, emptyMessage) {
  if (!jobs.length) {
    return `<div class="card empty-state"><p class="muted">${escapeHtml(emptyMessage)}</p></div>`;
  }

  return jobs
    .map((j) => {
      const checked = state.selectedIds.has(j.id) ? 'checked' : '';
      const isSaved = Boolean(j.application_status);
      const isApplied = j.application_status === 'Applied';
      const typeLabel = j.internship_type || j.level;
      const salaryText = j.salary ? escapeHtml(j.salary) : 'Salary unlisted';
      const postedText = j.posted_at ? `Posted ${escapeHtml(j.posted_at)}` : 'Recently added';

      return `
      <article class="job-card" data-card-id="${escapeHtml(j.id)}" tabindex="0">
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
            <span class="badge has-tooltip ${visaBadgeClass(j.visa_signal)}" tabindex="0" data-tooltip="${escapeHtml(j.visa_notes || 'Check visa policy on portal')}">${escapeHtml(j.visa_signal)}</span>
            <span class="badge">${escapeHtml(typeLabel)}</span>
            <span class="badge">${escapeHtml(j.work_mode)}</span>
            ${j.closing_date ? `<span class="badge">Closes ${escapeHtml(j.closing_date)}</span>` : ''}
          </div>

          <div class="job-meta-row">
            <span>${salaryText}</span>
            <span>·</span>
            <span>${postedText}</span>
            ${j.application_status ? `<span>· <strong style="color:#F5B84B;">${isApplied ? 'Applied ✓' : escapeHtml(j.application_status)}</strong></span>` : ''}
          </div>
        </div>

        <div class="job-footer">
          <button class="btn primary small" data-action="apply" data-id="${escapeHtml(j.id)}">${isApplied ? 'Applied ↗' : 'Apply'}</button>
          <div class="hover-icon-actions">
            <button class="icon-btn ${isSaved ? 'saved' : ''}" data-action="save" data-id="${escapeHtml(j.id)}" title="Save role" aria-label="Save role">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
              </svg>
            </button>
            <button class="icon-btn" data-action="prepare" data-id="${escapeHtml(j.id)}" title="Tailor CV" aria-label="Tailor CV">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
            </button>
          </div>
        </div>
      </article>`;
    })
    .join('');
}

function renderUkMapPins(cityCounts) {
  const layer = $('ukMapPins');
  if (!layer) return;
  layer.innerHTML = UK_MAP_PINS.map((pin) => {
    const count = cityCounts[pin.city] ?? 0;
    const active = state.mapCity.toLowerCase() === pin.city.toLowerCase() ? 'active' : '';
    return `
      <button type="button" class="map-pin ${active}" data-city="${escapeHtml(pin.city)}" style="left:${pin.x}%;top:${pin.y}%;">
        <span class="map-pin-dot"></span>
        <span>${escapeHtml(pin.city)} (${count})</span>
      </button>`;
  }).join('');
}

function renderMapJobs() {
  const filtered = state.mapCity
    ? state.jobs.filter((j) => `${j.location} ${j.country}`.toLowerCase().includes(state.mapCity.toLowerCase()))
    : state.jobs;
  $('mapCityHeading').textContent = state.mapCity ? `Roles in ${state.mapCity}` : 'All UK & Remote Roles';
  $('mapCityCount').textContent = `${filtered.length} role(s)`;
  $('mapJobsList').innerHTML = renderJobCardsHtml(
    filtered,
    state.mapCity ? `No open roles found in ${state.mapCity} for this category.` : 'No roles match current filters.'
  );
}

// --- VISA JOURNEY STEPPER & POPOVER ---
function setVisaJourneyStage(stage, openPopover = false) {
  state.visaStage = stage;
  const order = ['student', 'graduate', 'skilled'];
  const idx = order.indexOf(stage);
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn, i) => {
    btn.classList.toggle('completed', i < idx);
    btn.classList.toggle('active', i === idx);
    btn.setAttribute('aria-expanded', openPopover && i === idx ? 'true' : 'false');
  });

  if (openPopover) {
    const info = VISA_STAGE_INFO[stage];
    if (!info) return;
    $('vpBadge').textContent = info.badge;
    $('vpTitle').textContent = info.title;
    $('vpDesc').textContent = info.desc;
    $('vpFilterBtn').textContent = info.cta;
    $('visaPopover').classList.remove('hidden');
  }
}

function closeVisaPopover() {
  $('visaPopover').classList.add('hidden');
  document.querySelectorAll('#visaJourney .vj-step').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

// --- RIGHT-SIDE PREVIEW DRAWER ---
function openJobDrawer(jobId) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job) return;
  state.activeDrawerJobId = jobId;

  $('drawerAvatar').textContent = getInitials(job.company);
  $('drawerAvatar').style.background = getAvatarGradient(job.company);
  $('drawerTitle').textContent = job.title;
  $('drawerMeta').textContent = `${job.company} · ${job.location}`;
  $('drawerScoreRing').innerHTML = renderScoreRing(job.match?.score || 50);

  const reasons = job.match?.reasons || [];
  const warnings = job.match?.warnings || [];
  $('drawerReasons').innerHTML = reasons.length ? reasons.map((r) => `✓ ${escapeHtml(r)}`).join('<br>') : 'General profile alignment';
  $('drawerWarnings').innerHTML = warnings.length ? warnings.map((w) => `⚠ ${escapeHtml(w)}`).join('<br>') : '';

  $('drawerBadges').innerHTML = `
    <span class="badge ${visaBadgeClass(job.visa_signal)}">${escapeHtml(job.visa_signal)}</span>
    <span class="badge">${escapeHtml(job.internship_type || job.level)}</span>
    <span class="badge">${escapeHtml(job.work_mode)}</span>
    ${job.salary ? `<span class="badge">${escapeHtml(job.salary)}</span>` : ''}
    ${job.closing_date ? `<span class="badge">Closes ${escapeHtml(job.closing_date)}</span>` : ''}
  `;

  const skills = job.match?.matchedSkills || [];
  $('drawerSkills').innerHTML = skills.length
    ? skills.map((s) => `<span class="badge visa-ok">${escapeHtml(s)}</span>`).join('')
    : '<span class="muted small">No direct keyword overlap — check full description below.</span>';

  $('drawerDesc').textContent = job.description || 'No description provided.';
  $('drawerBackdrop').classList.remove('hidden');
  $('jobDrawer').classList.remove('hidden');
}

function closeJobDrawer() {
  $('drawerBackdrop').classList.add('hidden');
  $('jobDrawer').classList.add('hidden');
  state.activeDrawerJobId = null;
}

async function syncLiveJobs() {
  const btn = $('btnSyncJobs');
  const banner = $('syncStatusBanner');
  const sources = [...document.querySelectorAll('.sync-src:checked')].map((el) => el.value);
  btn.disabled = true;
  btn.textContent = 'Syncing...';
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
  } catch (err) {
    banner.textContent = `Sync error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sync Live Jobs';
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
    <span class="badge ${visaBadgeClass(j.visa_signal)}">${escapeHtml(j.visa_signal)}</span>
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
}

// --- APPLICATION TRACKER ---
async function loadApplications() {
  const apps = await api('/api/applications');
  state.applications = apps;
  renderTracker(apps);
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
        <td><span class="badge ${visaBadgeClass(a.visa_signal)}">${escapeHtml(a.visa_signal)}</span></td>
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
  setVisaJourneyStage(initialStage, false);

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

    await api('/api/profile', {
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
    let nextStage = 'student';
    if (/graduate route/i.test($('pVisaStatus').value)) nextStage = 'graduate';
    else if (/skilled worker|h-?1b|right to work/i.test($('pVisaStatus').value)) nextStage = 'skilled';
    setVisaJourneyStage(nextStage, false);
    msg.classList.remove('hidden');
    msg.textContent = 'Profile saved!';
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
    const jobId = btn.dataset.id;
    if (btn.dataset.action === 'apply') {
      openQuickApply([jobId], 0);
    } else if (btn.dataset.action === 'prepare') {
      openApplyStudio(jobId);
    } else if (btn.dataset.action === 'save') {
      api('/api/applications', {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId, status: 'Saved' })
      }).then(async () => {
        await loadJobs(false);
        await loadApplications();
      });
    }
    return;
  }
  if (e.target.closest('.has-tooltip')) return;
  const card = e.target.closest('.job-card[data-card-id]');
  if (card) openJobDrawer(card.dataset.cardId);
}

document.addEventListener('DOMContentLoaded', async () => {
  document.querySelectorAll('.tab').forEach((btn) =>
    btn.addEventListener('click', () => switchTab(btn.dataset.tab))
  );

  // Hero video fallback + category hover videos
  const hv = $('heroVideo');
  hv?.addEventListener('error', () => { hv.style.display = 'none'; });

  document.querySelectorAll('.cat-card').forEach((card) => {
    const vid = card.querySelector('.cat-hover-video');
    if (vid) {
      vid.addEventListener('loadeddata', () => vid.classList.add('has-video'));
      vid.addEventListener('error', () => vid.remove());
      card.addEventListener('mouseenter', () => {
        if (vid.classList.contains('has-video')) vid.play().catch(() => {});
      });
      card.addEventListener('mouseleave', () => {
        vid.pause();
        vid.currentTime = 0;
      });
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
    loadJobs();
  });

  // Visa Journey Stepper + Popover
  document.querySelectorAll('#visaJourney .vj-step').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const stage = btn.dataset.stage;
      const alreadyOpen = !$('visaPopover').classList.contains('hidden') && state.visaStage === stage;
      if (alreadyOpen) closeVisaPopover();
      else setVisaJourneyStage(stage, true);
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
    if (!e.target.closest('.visa-journey-wrap')) {
      closeVisaPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      visaMenu.classList.add('hidden');
      visaTrigger.setAttribute('aria-expanded', 'false');
      closeVisaPopover();
      closeJobDrawer();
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

  $('btnApplyFilters').addEventListener('click', () => loadJobs());
  $('fQuery').addEventListener('keydown', (e) => e.key === 'Enter' && loadJobs());
  $('fLocation').addEventListener('keydown', (e) => e.key === 'Enter' && loadJobs());

  $('btnResetFilters').addEventListener('click', () => {
    $('fQuery').value = '';
    $('fCategory').value = 'All';
    $('fLevel').value = 'All';
    setVisaValue('Any', 'Any Visa');
    $('fLocation').value = '';
    $('fWorkMode').value = 'All';
    $('fExclude').value = '';
    state.mapCity = '';
    loadJobs();
  });

  $('btnSyncJobs').addEventListener('click', syncLiveJobs);
  $('btnGoDiscover').addEventListener('click', () => switchTab('discover'));

  $('jobsList').addEventListener('click', handleJobCardAction);
  $('internshipsContainer').addEventListener('click', handleJobCardAction);
  $('mapJobsList').addEventListener('click', handleJobCardAction);

  $('btnCloseDrawer').addEventListener('click', closeJobDrawer);
  $('drawerBackdrop').addEventListener('click', closeJobDrawer);
  $('drawerApplyBtn').addEventListener('click', () => {
    if (state.activeDrawerJobId) openQuickApply([state.activeDrawerJobId], 0);
  });
  $('drawerTailorBtn').addEventListener('click', () => {
    if (state.activeDrawerJobId) openApplyStudio(state.activeDrawerJobId);
  });
  $('drawerSaveBtn').addEventListener('click', async () => {
    if (!state.activeDrawerJobId) return;
    await api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({ job_id: state.activeDrawerJobId, status: 'Saved' })
    });
    await loadJobs(false);
    await loadApplications();
    closeJobDrawer();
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
  $('btnSaveApplication').addEventListener('click', async () => {
    await saveActiveApplication();
    alert('Application saved!');
  });
  $('btnStudioApplyNow').addEventListener('click', async () => {
    const url = $('studioApplyLink').getAttribute('href');
    if (url && url !== '#') window.open(url, '_blank', 'noopener');
    await saveActiveApplication('Applied');
  });
  $('btnCopyCoverLetter').addEventListener('click', () => {
    navigator.clipboard?.writeText($('appCoverLetter').value);
    alert('Cover letter copied!');
  });
  $('btnPrintCv').addEventListener('click', () => {
    const win = $('cvPreviewFrame').contentWindow;
    if (win) {
      win.focus();
      win.print();
    }
  });
  $('btnDownloadCvHtml').addEventListener('click', () => downloadHtmlFile(state.activeCvHtml));

  $('screeningAnswersList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-copy-answer]');
    if (!btn) return;
    const ta = document.querySelector(`.screening-answer-input[data-idx="${btn.dataset.copyAnswer}"]`);
    if (ta) navigator.clipboard?.writeText(ta.value);
  });

  $('btnCloseApplyModal').addEventListener('click', () => $('applyModal').classList.add('hidden'));
  $('qaPrintCv').addEventListener('click', () => printHtmlDocument(state.qaCvHtml));
  $('qaDownloadCv').addEventListener('click', () => downloadHtmlFile(state.qaCvHtml));
  $('qaOpenFullStudio').addEventListener('click', async () => {
    if (!state.qaJob) return;
    $('applyModal').classList.add('hidden');
    await openApplyStudio(state.qaJob.id);
  });
  $('qaCopyCover').addEventListener('click', () => navigator.clipboard?.writeText($('qaCoverLetter').value));
  $('qaCopyAllAnswers').addEventListener('click', () => {
    const text = [...document.querySelectorAll('#qaAnswers .answer-box')]
      .map((b) => `${b.querySelector('.q span').textContent}\n${b.querySelector('textarea').value}`)
      .join('\n\n');
    navigator.clipboard?.writeText(text);
  });
  $('qaAnswers').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-qa-copy]');
    if (!btn) return;
    const ta = document.querySelector(`.qa-answer-input[data-idx="${btn.dataset.qaCopy}"]`);
    if (ta) navigator.clipboard?.writeText(ta.value);
  });
  $('qaPrevRole').addEventListener('click', () => openQuickApply(state.batchQueue, state.batchIndex - 1));
  $('qaNextRole').addEventListener('click', () => openQuickApply(state.batchQueue, state.batchIndex + 1));
  $('qaSaveDraft').addEventListener('click', () => submitQuickApply('Ready to Apply'));
  $('qaLaunchAndApply').addEventListener('click', () => submitQuickApply('Applied'));

  $('trackerStatusFilter').addEventListener('change', () => renderTracker(state.applications));
  $('trackerTableBody').addEventListener('change', async (e) => {
    if (!e.target.classList.contains('tracker-stage')) return;
    await api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({ job_id: e.target.dataset.jobId, status: e.target.value })
    });
    await loadApplications();
    await loadJobs(false);
  });
  $('trackerTableBody').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('button[data-open-studio]');
    if (openBtn) return openApplyStudio(openBtn.dataset.openStudio);
    const delBtn = e.target.closest('button[data-del-app]');
    if (delBtn) {
      await api(`/api/applications/${delBtn.dataset.delApp}`, { method: 'DELETE' });
      await loadApplications();
      await loadJobs(false);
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
      await loadJobs();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  await loadApplications();
  await Promise.all([loadProfileAndSettings(), loadJobs()]);
});
