import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer, isUkHeroLocation } from '../server.js';
import { parseDateToIso, extractClosingDate, evaluateJobExpiration, getJobAgeDays } from '../src/matcher.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roleradar-test-'));
const dbPath = path.join(tmpDir, 'test.db');

let app;
let baseUrl;

test.before(async () => {
  app = createAppServer({ dbPath, port: 0 });
  await app.start();
  const addr = app.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(() => {
  app.close();
  app.db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('health endpoint returns seeded jobs and boards', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.counts.jobs >= 6);
  assert.ok(data.counts.boards >= 10);
});

test('jobs filtering supports role, level, visa type, location, and exclude filters', async () => {
  // Filter by level=Graduate and visaType=Skilled Worker / Work Visa
  const res1 = await fetch(`${baseUrl}/api/jobs?level=Graduate&visaType=${encodeURIComponent('Skilled Worker / Work Visa')}`);
  const data1 = await res1.json();
  assert.ok(data1.total >= 1);
  assert.ok(data1.jobs.every((j) => j.level === 'Graduate' && j.visa_signal === 'Likely Sponsors'));

  // Filter by location=London and exclude=Quant
  const res2 = await fetch(`${baseUrl}/api/jobs?location=London&exclude=Quantitative`);
  const data2 = await res2.json();
  assert.ok(data2.jobs.every((j) => !j.title.toLowerCase().includes('quantitative')));

  // Three top-level categories & internship sub-sections
  const gradRes = await fetch(`${baseUrl}/api/jobs?section=graduate`);
  const gradData = await gradRes.json();
  assert.ok(gradData.total >= 1);
  assert.ok(gradData.categoryCounts.graduate >= 1);
  assert.ok(gradData.categoryCounts.sponsored >= 1);
  assert.ok(gradData.categoryCounts.internships >= 2);

  const internRes = await fetch(`${baseUrl}/api/jobs?section=internships`);
  const internData = await internRes.json();
  assert.ok(internData.jobs.some((j) => j.internship_type === 'Summer Internship'));
  assert.ok(internData.jobs.some((j) => j.internship_type === 'Internship'));
  assert.ok(Array.isArray(internData.jobs[0].match.missingSkills));
  assert.ok('London' in internData.cityCounts && 'Glasgow' in internData.cityCounts);
});

test('custom job import, application preparation, tracker CRUD, and CSV export work end-to-end', async () => {
  const importRes = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Graduate Product Operations Analyst',
      company: 'Acme FinTech',
      location: 'Manchester, UK (Hybrid)',
      apply_url: 'https://example.com/apply/123',
      description: 'Join our Manchester team. Skilled Worker visa sponsorship available for strong graduates.',
      tags: 'Product Management, SQL, Python'
    })
  });
  assert.equal(importRes.status, 201);
  const customJob = await importRes.json();
  assert.equal(customJob.visa_signal, 'Likely Sponsors');
  assert.equal(customJob.work_mode, 'Hybrid');

  // Prepare tailored application package
  const prepRes = await fetch(`${baseUrl}/api/applications/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: customJob.id, use_ai: false })
  });
  assert.equal(prepRes.status, 200);
  const prep = await prepRes.json();
  assert.ok(prep.application.tailored_cv_html.includes('Acme FinTech') || prep.application.cover_letter.includes('Acme FinTech'));
  assert.ok(prep.application.screening_answers.length >= 3);

  // Update application status to Applied
  const saveRes = await fetch(`${baseUrl}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      job_id: customJob.id,
      status: 'Applied',
      deadline: '2026-12-20',
      notes: 'Submitted online'
    })
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.status, 'Applied');

  // Stage update without notes/deadline preserves existing notes & deadline
  const stageRes = await fetch(`${baseUrl}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: customJob.id, status: 'Interview' })
  });
  assert.equal(stageRes.status, 200);
  const stageUpdated = await stageRes.json();
  assert.equal(stageUpdated.status, 'Interview');
  assert.equal(stageUpdated.notes, 'Submitted online');
  assert.equal(stageUpdated.deadline, '2026-12-20');

  // Export CSV
  const csvRes = await fetch(`${baseUrl}/api/applications/export.csv`);
  assert.equal(csvRes.status, 200);
  const csv = await csvRes.text();
  assert.ok(csv.includes('Acme FinTech'));
  assert.ok(csv.includes('Interview'));
});

test('profile update, settings masking, and ATS board CRUD work', async () => {
  const profRes = await fetch(`${baseUrl}/api/profile`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: 'Alex Patel',
      skills: ['Python', 'C++', 'SQL', 'Machine Learning']
    })
  });
  assert.equal(profRes.status, 200);
  const prof = await profRes.json();
  assert.equal(prof.full_name, 'Alex Patel');

  const boardRes = await fetch(`${baseUrl}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: 'greenhouse',
      slug: 'openai',
      company_name: 'OpenAI',
      sponsors_uk: 'yes'
    })
  });
  assert.equal(boardRes.status, 201);
  const boards = await boardRes.json();
  assert.ok(boards.some((b) => b.slug === 'openai'));

  const setRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ai_provider: 'gemini',
      ai_api_key: 'secret-demo-key',
      coffee_url: 'https://buymeacoffee.com/dreamjobtest'
    })
  });
  const settings = await setRes.json();
  assert.equal(settings.ai_api_key_set, true);
  assert.equal(settings.ai_api_key, '');
  assert.equal(settings.coffee_url, 'https://buymeacoffee.com/dreamjobtest');

  const supRes = await fetch(`${baseUrl}/api/support-config`);
  assert.equal(supRes.status, 200);
  const supCfg = await supRes.json();
  assert.equal(supCfg.coffee_url, 'https://buymeacoffee.com/dreamjobtest');
  assert.equal(supCfg.ai_api_key, undefined);

  const badCoffeeRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coffee_url: 'javascript:alert(1)' })
  });
  assert.equal(badCoffeeRes.status, 400);
});

test('expired application dates are rejected before adding to jobs section', async () => {
  const refDate = new Date('2026-12-09T00:00:00Z');
  assert.equal(parseDateToIso('05/12/2026'), '2026-12-05');
  assert.equal(parseDateToIso('15 December 2026'), '2026-12-15');
  assert.ok(parseDateToIso('Dec 01').startsWith('202'));
  assert.equal(extractClosingDate('Application deadline: 01 Dec 2026 in London'), '2026-12-01');
  assert.ok(getJobAgeDays('2021-05-01', refDate) > 90);
  assert.equal(evaluateJobExpiration({ title: 'Stale Role', postedAt: '2021-05-01' }, refDate).is_expired, true);

  assert.equal(
    evaluateJobExpiration({ title: 'Grad SWE', description: 'Closing date: 2026-12-01' }, refDate).is_expired,
    true
  );
  assert.equal(
    evaluateJobExpiration({ title: 'Grad SWE', description: 'Applications are now closed.' }, refDate).is_expired,
    true
  );
  assert.equal(
    evaluateJobExpiration({ title: 'Grad SWE', description: 'Apply by 31 January 2027' }, refDate).is_expired,
    false
  );

  // Reject custom job with expired explicit closing_date
  const expiredExplicit = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Expired Grad Role',
      company: 'OldCorp',
      closing_date: '2025-11-01',
      description: 'Expired role'
    })
  });
  assert.equal(expiredExplicit.status, 400);

  // Reject custom job whose description states an expired deadline
  const expiredDesc = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Closed Intern Role',
      company: 'ClosedCorp',
      description: 'Application deadline: 15 November 2025.'
    })
  });
  assert.equal(expiredDesc.status, 400);

  // Confirm neither expired role exists in /api/jobs
  const listRes = await fetch(`${baseUrl}/api/jobs?section=all`);
  const listData = await listRes.json();
  assert.equal(listData.jobs.some((j) => j.company === 'OldCorp' || j.company === 'ClosedCorp'), false);

  // Future closing date succeeds and includes closing_date
  const validRes = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Active 2027 Summer Intern',
      company: 'FutureCorp',
      description: 'Apply by 2027-02-20 for our London internship.'
    })
  });
  assert.equal(validRes.status, 201);
  const validJob = await validRes.json();
  assert.equal(validJob.closing_date, '2027-02-20');
  assert.equal(validJob.is_expired, false);
});

test('CV upload parser extracts email, links, and skills, and prepare highlights matched keywords', async () => {
  const sampleCv = [
    'Priya Patel',
    'priya.patel@cam.ac.uk | +44 7700 900999',
    'https://github.com/priya-patel',
    'Skills: Python, TypeScript, React, SQL, Docker, PyTorch'
  ].join('\n');

  const parseRes = await fetch(`${baseUrl}/api/profile/parse-cv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: 'cv.txt',
      base64Data: Buffer.from(sampleCv, 'utf8').toString('base64')
    })
  });
  assert.equal(parseRes.status, 200);
  const parsed = await parseRes.json();
  assert.equal(parsed.email, 'priya.patel@cam.ac.uk');
  assert.ok(parsed.skills.includes('Python'));
  assert.ok(parsed.skills.includes('TypeScript'));

  const jobsRes = await fetch(`${baseUrl}/api/jobs?section=all`);
  const jobsData = await jobsRes.json();
  const targetJob = jobsData.jobs.find((j) => (j.match?.matchedSkills || []).length > 0) || jobsData.jobs[0];
  assert.ok(targetJob);

  const prepRes = await fetch(`${baseUrl}/api/applications/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: targetJob.id, use_ai: false })
  });
  assert.equal(prepRes.status, 200);
  const pkg = await prepRes.json();
  assert.ok(pkg.application.tailored_cv_html.includes('<mark class="kw-hit">'));
});

test('60-day expiry, closing_soon flag, dynamic heroJobs selection, dead 404 link removal, and Closed history', async () => {
  const ref = new Date('2026-12-09T00:00:00Z');
  // 61 days old without deadline -> expired
  assert.equal(evaluateJobExpiration({ title: 'No Deadline Old', postedAt: '2026-10-08' }, ref).is_expired, true);
  // 61 days old WITH future deadline -> still open
  assert.equal(evaluateJobExpiration({ title: 'Future Closing', postedAt: '2026-10-08', closingDate: '2026-12-20' }, ref).is_expired, false);
  // Deadline within 7 days -> closing_soon true
  const soon = evaluateJobExpiration({ title: 'Ending Soon', postedAt: '2026-12-01', closingDate: '2026-12-14' }, ref);
  assert.equal(soon.is_expired, false);
  assert.equal(soon.closing_soon, true);

  // Spin up an isolated server with mocked linkFetcher returning 404 for a specific closed employer link
  const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamjob-hero-'));
  const isoDb = path.join(isoDir, 'hero.db');
  const closedUrl = 'https://example.com/jobs/expired-404';
  const mockServer = createAppServer({
    dbPath: isoDb,
    port: 0,
    linkFetcher: async (u) => ({
      status: String(u) === closedUrl ? 404 : 200,
      ok: String(u) !== closedUrl
    })
  });
  await mockServer.start();
  const mockUrl = `http://127.0.0.1:${mockServer.address().port}`;

  try {
    // Add custom job with mocked 404 URL + save it into My Applications
    const createRes = await fetch(`${mockUrl}/api/jobs/custom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Graduate Platform Engineer 2027',
        company: 'MockDeadCorp',
        location: 'London, UK',
        apply_url: closedUrl,
        closing_date: '2027-03-01',
        description: 'Python TypeScript Kubernetes Skilled Worker visa sponsorship provided'
      })
    });
    assert.equal(createRes.status, 201);
    const createdJob = await createRes.json();

    await fetch(`${mockUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: createdJob.id, status: 'Applied' })
    });

    const beforeRes = await fetch(`${mockUrl}/api/jobs?section=all`);
    const beforeData = await beforeRes.json();
    assert.ok(Array.isArray(beforeData.heroJobs) && beforeData.heroJobs.length === 3);
    assert.ok(beforeData.heroJobs.every((h) => /^https?:\/\//.test(h.apply_url) && !h.is_expired && isUkHeroLocation(h.location)));
    // Confirm non-UK / ambiguous remote locations never pass UK hero filter
    assert.equal(isUkHeroLocation('Home Based - Americas; Home based - EMEA'), false);
    assert.equal(isUkHeroLocation('Remote - US'), false);
    assert.equal(isUkHeroLocation('Remote'), false);
    assert.equal(isUkHeroLocation('London, UK'), true);
    // Distinct companies in hero when >=3 companies exist
    const heroCos = new Set(beforeData.heroJobs.map((h) => h.company.toLowerCase()));
    assert.equal(heroCos.size, beforeData.heroJobs.length);

    // Run check-url on the 404 link (same mechanism used by hero click / 6h scheduler)
    const checkRes = await fetch(`${mockUrl}/api/jobs/check-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: createdJob.id })
    });
    const checkData = await checkRes.json();
    assert.equal(checkData.expired, true);
    assert.equal(checkData.status, 404);

    // Verify expired job disappeared from Browse Jobs, heroJobs, and stats counts immediately
    const afterRes = await fetch(`${mockUrl}/api/jobs?section=all`);
    const afterData = await afterRes.json();
    assert.equal(afterData.jobs.some((j) => j.id === createdJob.id), false);
    assert.equal(afterData.heroJobs.some((j) => j.id === createdJob.id), false);
    assert.equal(afterData.stats.totalRoles, beforeData.stats.totalRoles - 1);

    // Verify user's saved/applied record remains in My Applications labelled Closed
    const appsRes = await fetch(`${mockUrl}/api/applications`);
    const appsData = await appsRes.json();
    const trackedClosed = appsData.find((a) => a.job_id === createdJob.id);
    assert.ok(trackedClosed);
    assert.equal(trackedClosed.status, 'Applied');
    assert.equal(trackedClosed.job_is_expired, true);
  } finally {
    mockServer.close();
    mockServer.db.close();
    fs.rmSync(isoDir, { recursive: true, force: true });
  }
});

test('Vercel serverless handler boots on VERCEL=1 using /tmp SQLite and handles pre-parsed JSON bodies', async () => {
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const mod = await import(`../api/index.js?vercelTest=${Date.now()}`);
    const serverlessHandler = mod.default;

    const invoke = (method, url, body = null) =>
      new Promise((resolve) => {
        const headers = {};
        let statusCode = 200;
        const chunks = [];
        const req = {
          method,
          url,
          headers: { host: 'dreamjob-two.vercel.app' },
          body,
          async *[Symbol.asyncIterator]() {}
        };
        const res = {
          writeHead(code, hdrs) {
            statusCode = code;
            Object.assign(headers, hdrs || {});
          },
          end(data) {
            if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
            resolve({ statusCode, headers, body: Buffer.concat(chunks).toString('utf8') });
          }
        };
        serverlessHandler(req, res);
      });

    const health = await invoke('GET', '/api/health');
    assert.equal(health.statusCode, 200);
    const healthJson = JSON.parse(health.body);
    assert.equal(healthJson.ok, true);
    assert.ok(healthJson.counts.jobs >= 6);

    // Simulate Vercel's actual rewrite behavior: /api/(.*) -> /api/index.js?__path=$1
    const rewrittenHealth = await invoke('GET', '/api/index.js?__path=health');
    assert.equal(rewrittenHealth.statusCode, 200);
    assert.equal(JSON.parse(rewrittenHealth.body).ok, true);

    const rewrittenJobs = await invoke('GET', '/api/index.js?__path=jobs&section=graduate');
    assert.equal(rewrittenJobs.statusCode, 200);
    const rewrittenJobsJson = JSON.parse(rewrittenJobs.body);
    assert.ok(Array.isArray(rewrittenJobsJson.jobs) && rewrittenJobsJson.jobs.length >= 1);

    const parsed = await invoke('POST', '/api/index.js?__path=profile/parse-cv', {
      fileName: 'cv.txt',
      text: 'alex@ox.ac.uk Skills: Python, TypeScript'
    });
    assert.equal(parsed.statusCode, 200);
    assert.equal(JSON.parse(parsed.body).email, 'alex@ox.ac.uk');
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test('deduplication removes duplicate roles while preserving location-specific search, and CV parser extracts full profile fields', async () => {
  // Insert duplicate postings with same company + title across different cities and identical URL
  const r1 = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Graduate Cloud Engineer 2027',
      company: 'DedupTestCorp',
      location: 'London, UK',
      apply_url: 'https://deduptest.example.com/jobs/101?utm_source=linkedin',
      description: 'Python Docker Kubernetes Skilled Worker visa sponsorship provided'
    })
  });
  assert.equal(r1.status, 201);

  const r2 = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Graduate Cloud Engineer 2027',
      company: 'DedupTestCorp',
      location: 'London, UK',
      apply_url: 'https://deduptest.example.com/jobs/101?utm_source=indeed',
      description: 'Python Docker Kubernetes Skilled Worker visa sponsorship provided'
    })
  });
  assert.equal(r2.status, 201);

  const r3 = await fetch(`${baseUrl}/api/jobs/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Graduate Cloud Engineer 2027',
      company: 'DedupTestCorp',
      location: 'Manchester, UK',
      apply_url: 'https://deduptest.example.com/jobs/102',
      description: 'Python Docker Kubernetes Skilled Worker visa sponsorship provided'
    })
  });
  assert.equal(r3.status, 201);

  // Unfiltered query should show only 1 card for DedupTestCorp | Graduate Cloud Engineer 2027
  const allRes = await fetch(`${baseUrl}/api/jobs?section=all&q=DedupTestCorp`);
  const allData = await allRes.json();
  assert.equal(allData.total, 1);

  // Filtering specifically for Manchester still finds the Manchester posting
  const mcrRes = await fetch(`${baseUrl}/api/jobs?section=all&q=DedupTestCorp&location=Manchester`);
  const mcrData = await mcrRes.json();
  assert.equal(mcrData.total, 1);
  assert.ok(mcrData.jobs[0].location.includes('Manchester'));

  // Structured CV parsing extracts name, email, phone, location, education, experience, and skills
  const fullResume = `
Arvind Kumar
London, UK | arvind.kumar@imperial.ac.uk | +44 7700 900456
https://linkedin.com/in/arvind-kumar | https://github.com/arvind-kumar

Summary
Final-year MSc Computer Science student specializing in distributed systems and machine learning.

Education
Imperial College London | 2025 - 2027
MSc Computer Science
Expected Graduation: June 2027

Experience
Software Engineering Intern | Monzo | Jun 2026 - Sep 2026
- Built high-throughput Go and Python microservices for real-time fraud scoring.
- Reduced p99 API latency by 40% using Redis caching and PostgreSQL indexing.

Projects
DreamJob Platform | Node.js, TypeScript, SQLite
- Built an ATS CV tailoring engine and visa-aware UK job matcher.

Skills
Python, TypeScript, Go, Docker, Kubernetes, PostgreSQL, Redis, PyTorch
  `;
  const parseRes = await fetch(`${baseUrl}/api/profile/parse-cv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: 'resume.txt', text: fullResume })
  });
  assert.equal(parseRes.status, 200);
  const parsed = await parseRes.json();
  assert.equal(parsed.full_name, 'Arvind Kumar');
  assert.equal(parsed.email, 'arvind.kumar@imperial.ac.uk');
  assert.equal(parsed.location, 'London, UK');
  assert.ok(parsed.linkedin.includes('linkedin.com/in/arvind-kumar'));
  assert.ok(parsed.github.includes('github.com/arvind-kumar'));
  assert.equal(parsed.expected_graduation, 'June 2027');
  assert.ok(parsed.education.length >= 1);
  assert.ok(parsed.experience.length >= 1);
  assert.ok(parsed.projects.length >= 1);
  assert.ok(parsed.skills.includes('Python') && parsed.skills.includes('Kubernetes'));
});

test('Firebase web config, guest job isolation, and stateless CV tailoring work without mutating shared SQLite', async () => {
  const cfgRes = await fetch(`${baseUrl}/firebase-applet-config.json`);
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.ok(cfg.projectId && cfg.apiKey && cfg.firestoreDatabaseId);

  const guestJobsRes = await fetch(`${baseUrl}/api/jobs?guest=1&profileSkills=Python,Docker&section=all`);
  assert.equal(guestJobsRes.status, 200);
  const guestJobs = await guestJobsRes.json();
  assert.ok(guestJobs.jobs.length >= 1);
  assert.ok(guestJobs.jobs.every((j) => j.application_status === null));

  const appsBefore = await (await fetch(`${baseUrl}/api/applications`)).json();
  const statelessRes = await fetch(`${baseUrl}/api/applications/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stateless: true,
      use_ai: false,
      profile: {
        full_name: 'Private Cloud User',
        email: 'private@example.ac.uk',
        skills: ['Python', 'Kubernetes'],
        visa_status: 'UK Graduate Route Visa'
      },
      job: {
        id: 'custom:private_test_1',
        title: 'Graduate Platform Engineer',
        company: 'PrivateTestCo',
        location: 'London, UK',
        description: 'Python Kubernetes Skilled Worker visa sponsorship provided'
      }
    })
  });
  assert.equal(statelessRes.status, 200);
  const statelessPkg = await statelessRes.json();
  assert.ok(statelessPkg.application.tailored_cv_html.includes('Private Cloud User'));
  assert.ok(statelessPkg.application.cover_letter.includes('PrivateTestCo'));

  const appsAfter = await (await fetch(`${baseUrl}/api/applications`)).json();
  assert.equal(appsAfter.length, appsBefore.length);
});

test('contact lookup endpoints validate inputs, handle unconfigured keys, enrich via Hunter/Apollo, sanitize URLs, and cache results', async () => {
  const { clearContactLookupCache } = await import('../src/contacts.js');
  clearContactLookupCache();

  // 1. Unconfigured provider status & graceful fallback
  const statusRes = await fetch(`${baseUrl}/api/contacts/status`);
  assert.equal(statusRes.status, 200);
  const statusData = await statusRes.json();
  assert.equal(typeof statusData.configured, 'boolean');

  const invalidRes = await fetch(`${baseUrl}/api/contacts/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company: 'Monzo', domain: 'http://127.0.0.1:8080/evil' })
  });
  assert.equal(invalidRes.status, 400);

  // 2. Mocked Hunter.io + Apollo.io server
  let hunterCalls = 0;
  let apolloCalls = 0;
  const mockContactFetcher = async (url) => {
    const u = String(url);
    if (u.startsWith('https://api.hunter.io/v2/domain-search')) {
      hunterCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            domain: 'monzo.com',
            pattern: '{first}.{last}',
            emails: [
              {
                value: 'sarah.jenkins@monzo.com',
                first_name: 'Sarah',
                last_name: 'Jenkins',
                position: 'Early Careers Recruiter',
                confidence: 96,
                verification: { status: 'valid' },
                linkedin: 'https://www.linkedin.com/in/sarah-jenkins'
              },
              {
                value: 'unsafe.link@monzo.com',
                first_name: 'Alex',
                last_name: 'Test',
                position: 'Talent Partner',
                confidence: 90,
                verification: { status: 'valid' },
                linkedin: 'javascript:alert(1)'
              }
            ]
          }
        })
      };
    }
    if (u === 'https://api.apollo.io/api/v1/mixed_people/search') {
      apolloCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          people: [
            {
              name: 'Priya Shah',
              title: 'Engineering Manager',
              email: 'priya.shah@monzo.com',
              email_status: 'verified',
              linkedin_url: 'https://www.linkedin.com/in/priya-shah'
            }
          ]
        })
      };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamjob-contacts-'));
  const mockServer = createAppServer({
    dbPath: path.join(isoDir, 'contacts.db'),
    port: 0,
    host: '127.0.0.1',
    contactFetcher: mockContactFetcher,
    contactEnv: { HUNTER_API_KEY: 'test-hunter', APOLLO_API_KEY: 'test-apollo' }
  });
  await mockServer.start();
  const mockUrl = `http://127.0.0.1:${mockServer.address().port}`;

  try {
    const sRes = await fetch(`${mockUrl}/api/contacts/status`);
    const sJson = await sRes.json();
    assert.equal(sJson.configured, true);
    assert.equal(sJson.providers.hunter, true);
    assert.equal(sJson.providers.apollo, true);

    const lookup1 = await (await fetch(`${mockUrl}/api/contacts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company: 'Monzo', domain: 'monzo.com', role_title: 'Graduate Software Engineer', role_category: 'Software Engineering' })
    })).json();

    assert.equal(lookup1.configured, true);
    assert.equal(lookup1.cached, false);
    assert.equal(lookup1.pattern, '{first}.{last}');
    assert.ok(lookup1.contacts.length >= 3);
    assert.equal(lookup1.contacts[0].email, 'sarah.jenkins@monzo.com');
    const unsafeContact = lookup1.contacts.find((c) => c.email === 'unsafe.link@monzo.com');
    assert.equal(unsafeContact.linkedin, '');
    assert.ok(lookup1.contacts.some((c) => c.email === 'priya.shah@monzo.com' && c.provider === 'Apollo.io'));
    assert.equal(hunterCalls, 1);
    assert.equal(apolloCalls, 1);

    // Repeat identical lookup hits 24h cache without extra upstream calls
    const lookup2 = await (await fetch(`${mockUrl}/api/contacts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company: 'Monzo', domain: 'monzo.com', role_title: 'Graduate Software Engineer', role_category: 'Software Engineering' })
    })).json();
    assert.equal(lookup2.cached, true);
    assert.equal(hunterCalls, 1);
    assert.equal(apolloCalls, 1);
  } finally {
    mockServer.close();
    mockServer.db.close();
    fs.rmSync(isoDir, { recursive: true, force: true });
    clearContactLookupCache();
  }
});

test('analytics tracking enforces admin-only summary auth, records sources/events, and validates GA4 ID', async () => {
  const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamjob-analytics-'));
  const srv = createAppServer({
    dbPath: path.join(isoDir, 'analytics.db'),
    port: 0,
    host: '127.0.0.1',
    verifyAdminToken: async (token) => {
      if (token === 'admin-valid') {
        return { sub: 'uid_admin', email: 'arvindarigela1@gmail.com', email_verified: true };
      }
      if (token === 'user-nonadmin') {
        return { sub: 'uid_user', email: 'student@example.ac.uk', email_verified: true };
      }
      if (token === 'admin-unverified') {
        return { sub: 'uid_spoof', email: 'arvindarigela1@gmail.com', email_verified: false };
      }
      return null;
    }
  });
  await srv.start();
  const url = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 1. Unauthenticated / non-admin / unverified summary requests must be rejected
    assert.equal((await fetch(`${url}/api/analytics/summary`)).status, 401);
    assert.equal(
      (await fetch(`${url}/api/analytics/summary`, { headers: { Authorization: 'Bearer user-nonadmin' } })).status,
      403
    );
    assert.equal(
      (await fetch(`${url}/api/analytics/summary`, { headers: { Authorization: 'Bearer admin-unverified' } })).status,
      403
    );

    // 2. Public visitors record visit, apply_click, and coffee_click events; invalid events return 400
    assert.equal(
      (
        await fetch(`${url}/api/analytics/event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'visit', is_unique: true, source: 'whatsapp' })
        })
      ).status,
      202
    );
    assert.equal(
      (
        await fetch(`${url}/api/analytics/event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'visit', is_unique: false, source: 'linkedin' })
        })
      ).status,
      202
    );
    assert.equal(
      (
        await fetch(`${url}/api/analytics/event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'apply_click' })
        })
      ).status,
      202
    );
    assert.equal(
      (
        await fetch(`${url}/api/analytics/event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'coffee_click' })
        })
      ).status,
      202
    );
    assert.equal(
      (
        await fetch(`${url}/api/analytics/event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'drop_table' })
        })
      ).status,
      400
    );

    // 3. Verified admin reads summary
    const sumRes = await fetch(`${url}/api/analytics/summary`, {
      headers: { Authorization: 'Bearer admin-valid' }
    });
    assert.equal(sumRes.status, 200);
    const summary = await sumRes.json();
    assert.equal(summary.totals.visits, 2);
    assert.equal(summary.totals.uniqueVisitors, 1);
    assert.equal(summary.totals.applyClicks, 1);
    assert.equal(summary.totals.coffeeClicks, 1);
    assert.equal(summary.sources.whatsapp, 1);
    assert.equal(summary.sources.linkedin, 1);
    assert.ok(Array.isArray(summary.daily) && summary.daily.length === 1);

    // 4. GA4 Measurement ID validation & public exposure without leaking secrets
    assert.equal(
      (
        await fetch(`${url}/api/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ga_measurement_id: '<script>bad</script>' })
        })
      ).status,
      400
    );
    const gaSave = await fetch(`${url}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ga_measurement_id: 'g-abc12345' })
    });
    assert.equal(gaSave.status, 200);
    assert.equal((await gaSave.json()).ga_measurement_id, 'G-ABC12345');

    const supCfg = await (await fetch(`${url}/api/support-config`)).json();
    assert.equal(supCfg.ga_measurement_id, 'G-ABC12345');
    assert.equal(supCfg.analytics_boot_id, undefined);
  } finally {
    srv.close();
    srv.db.close();
    fs.rmSync(isoDir, { recursive: true, force: true });
  }
});


