import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDefaultDbPath() {
  if (process.env.VERCEL === '1' || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const tmpDir = path.join(os.tmpdir(), 'dreamjob-data');
    fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, 'roleradar.db');
  }
  const localDir = path.resolve(__dirname, '..', 'data');
  try {
    fs.mkdirSync(localDir, { recursive: true });
    fs.accessSync(localDir, fs.constants.W_OK);
    return path.join(localDir, 'roleradar.db');
  } catch {
    const tmpDir = path.join(os.tmpdir(), 'dreamjob-data');
    fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, 'roleradar.db');
  }
}

/**
 * Initialize SQLite database using Node's built-in node:sqlite module.
 * Creates schema and seeds default profile, settings, and ATS boards on first run.
 */
export function initDb(dbPath = resolveDefaultDbPath()) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
  } catch {
    // Fallback cleanly if filesystem restricts WAL mode
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      full_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT 'London, UK',
      linkedin TEXT NOT NULL DEFAULT '',
      github TEXT NOT NULL DEFAULT '',
      portfolio TEXT NOT NULL DEFAULT '',
      headline TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      education_json TEXT NOT NULL DEFAULT '[]',
      experience_json TEXT NOT NULL DEFAULT '[]',
      projects_json TEXT NOT NULL DEFAULT '[]',
      skills_json TEXT NOT NULL DEFAULT '[]',
      visa_status TEXT NOT NULL DEFAULT 'Need Skilled Worker Visa Sponsorship',
      work_auth_json TEXT NOT NULL DEFAULT '{}',
      preferences_json TEXT NOT NULL DEFAULT '{}',
      raw_cv TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ats_boards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL, -- 'greenhouse' | 'lever'
      slug TEXT NOT NULL,
      company_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      sponsors_uk TEXT NOT NULL DEFAULT 'unknown', -- 'yes' | 'no' | 'unknown'
      enabled INTEGER NOT NULL DEFAULT 1,
      UNIQUE(provider, slug)
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      external_id TEXT,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'UK',
      work_mode TEXT NOT NULL DEFAULT 'On-site',
      role_category TEXT NOT NULL DEFAULT 'General',
      level TEXT NOT NULL DEFAULT 'Graduate',
      visa_signal TEXT NOT NULL DEFAULT 'Check Policy',
      visa_notes TEXT NOT NULL DEFAULT '',
      salary TEXT NOT NULL DEFAULT '',
      apply_url TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      posted_at TEXT NOT NULL DEFAULT '',
      closing_date TEXT NOT NULL DEFAULT '',
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_custom INTEGER NOT NULL DEFAULT 0,
      is_expired INTEGER NOT NULL DEFAULT 0,
      expiration_reason TEXT NOT NULL DEFAULT '',
      url_checked_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'Saved',
      tailored_cv_html TEXT NOT NULL DEFAULT '',
      cover_letter TEXT NOT NULL DEFAULT '',
      screening_answers_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      deadline TEXT NOT NULL DEFAULT '',
      applied_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );
  `);

  const jobColumns = db.prepare('PRAGMA table_info(jobs)').all();
  if (!jobColumns.some((c) => c.name === 'closing_date')) {
    db.exec("ALTER TABLE jobs ADD COLUMN closing_date TEXT NOT NULL DEFAULT '';");
  }
  if (!jobColumns.some((c) => c.name === 'is_expired')) {
    db.exec('ALTER TABLE jobs ADD COLUMN is_expired INTEGER NOT NULL DEFAULT 0;');
  }
  if (!jobColumns.some((c) => c.name === 'expiration_reason')) {
    db.exec("ALTER TABLE jobs ADD COLUMN expiration_reason TEXT NOT NULL DEFAULT '';");
  }
  if (!jobColumns.some((c) => c.name === 'url_checked_at')) {
    db.exec("ALTER TABLE jobs ADD COLUMN url_checked_at TEXT NOT NULL DEFAULT '';");
  }

  seedDefaults(db);
  return db;
}

function seedDefaults(db) {
  const existingProfile = db.prepare('SELECT id FROM profile WHERE id = 1').get();
  if (!existingProfile) {
    const defaultEducation = [
      {
        institution: 'University Example',
        degree: 'BSc / MSc Computer Science & Mathematics',
        grade: 'First Class Honours (Expected)',
        graduation: 'June 2027',
        highlights: 'Relevant coursework: Algorithms, Machine Learning, Distributed Systems, Probability'
      }
    ];
    const defaultExperience = [
      {
        role: 'Software Engineering Intern / Research Assistant',
        company: 'Tech Lab',
        period: 'Jun 2026 - Sep 2026',
        location: 'London, UK',
        bullets: [
          'Built REST APIs and data pipelines in Python and TypeScript, reducing query latency by 35%.',
          'Automated CI/CD test suites and monitoring dashboards used by a 12-person engineering team.'
        ]
      }
    ];
    const defaultProjects = [
      {
        name: 'Real-Time Analytics Engine',
        tech: 'Python, TypeScript, SQLite, Docker',
        bullets: [
          'Designed an event-processing pipeline handling 50k+ messages/min with deterministic replay.',
          'Implemented automated anomaly alerts and interactive web visualizations.'
        ]
      }
    ];
    const defaultSkills = [
      'Python', 'TypeScript', 'JavaScript', 'C++', 'SQL', 'React', 'Node.js',
      'PyTorch', 'scikit-learn', 'Docker', 'Git', 'REST APIs', 'Product Strategy'
    ];
    const defaultWorkAuth = {
      require_sponsorship_uk: 'Yes — require Skilled Worker visa sponsorship for full-time; eligible for Summer Internship under Student Visa / sponsorship.',
      require_sponsorship_general: 'Yes',
      right_to_work_uk: 'Requires sponsorship upon graduation',
      expected_graduation: 'June 2027',
      notice_period: 'Immediate / Summer 2027',
      cv_format: 'UK 1-Page ATS'
    };
    const defaultPreferences = {
      target_roles: ['Software Engineer', 'Data Scientist', 'Quant Developer', 'Product Manager', 'Tech Consultant'],
      preferred_locations: ['London', 'UK', 'Remote'],
      preferred_levels: ['Internship', 'Graduate', 'Junior'],
      visa_types: ['Skilled Worker Sponsorship', 'Student Visa / Vacation Intern'],
      excluded_keywords: ['Senior', 'Director', 'Principal', 'Security Clearance Required', 'US Citizens Only']
    };

    db.prepare(`
      INSERT INTO profile (
        id, full_name, email, phone, location, headline, summary,
        education_json, experience_json, projects_json, skills_json,
        visa_status, work_auth_json, preferences_json
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Aarav Sharma',
      'aarav.sharma@university.ac.uk',
      '+44 7700 900123',
      'London, UK',
      'Final-Year STEM Candidate | Software, Data/ML, Quant & Product',
      'Analytical problem solver building production software, data pipelines, and user-focused products.',
      JSON.stringify(defaultEducation),
      JSON.stringify(defaultExperience),
      JSON.stringify(defaultProjects),
      JSON.stringify(defaultSkills),
      'Need Skilled Worker Visa Sponsorship',
      JSON.stringify(defaultWorkAuth),
      JSON.stringify(defaultPreferences)
    );
  }

  // Diverse starter set of verified public Greenhouse/Lever boards across Tech, Quant, Fintech, Product & AI
  const starterBoards = [
    ['greenhouse', 'monzo', 'Monzo', 'FinTech / Software', 'yes'],
    ['greenhouse', 'deliveroo', 'Deliveroo', 'Tech / Product', 'yes'],
    ['greenhouse', 'databricks', 'Databricks', 'Data / AI / Software', 'yes'],
    ['greenhouse', 'cloudflare', 'Cloudflare', 'Cloud / Security / SWE', 'yes'],
    ['greenhouse', 'stripe', 'Stripe', 'FinTech / Engineering', 'yes'],
    ['greenhouse', 'janestreet', 'Jane Street', 'Quant / Trading / SWE', 'yes'],
    ['greenhouse', 'canonical', 'Canonical', 'Software / Product / Ops', 'yes'],
    ['greenhouse', 'wise', 'Wise', 'FinTech / Product / Data', 'yes'],
    ['greenhouse', 'imc', 'IMC Trading', 'Quant / Trading / SWE', 'yes'],
    ['greenhouse', 'drweng', 'DRW', 'Quant / Systems / SWE', 'yes'],
    ['greenhouse', 'gocardless', 'GoCardless', 'FinTech / Software', 'yes'],
    ['greenhouse', 'adyen', 'Adyen', 'FinTech / Engineering', 'yes'],
    ['greenhouse', 'intercom', 'Intercom', 'Tech / Product / AI', 'yes'],
    ['greenhouse', 'anthropic', 'Anthropic', 'AI / Research / SWE', 'yes'],
    ['greenhouse', 'figma', 'Figma', 'Product / Design / SWE', 'yes'],
    ['lever', 'palantir', 'Palantir', 'Software / Forward Deployed / PM', 'yes']
  ];

  // Clean up previously dead 404 slugs if migrating an existing DB
  db.prepare(`
    DELETE FROM ats_boards
    WHERE (provider = 'greenhouse' AND slug IN ('g-research', 'starlingbank'))
       OR (provider = 'lever' AND slug IN ('revolut'))
  `).run();

  const boardCount = db.prepare('SELECT COUNT(*) as c FROM ats_boards').get().c;
  const insertBoard = db.prepare(`
    INSERT OR IGNORE INTO ats_boards (provider, slug, company_name, category, sponsors_uk)
    VALUES (?, ?, ?, ?, ?)
  `);
  if (boardCount === 0) {
    for (const row of starterBoards) {
      insertBoard.run(...row);
    }
  } else {
    // Ensure newly verified replacement boards are available alongside user-added boards
    for (const row of starterBoards.slice(8, 15)) {
      insertBoard.run(...row);
    }
  }

  const DEFAULT_COFFEE_URL = 'https://monzo.me/aravindarigela?h=7LFI3_&account_type=personal';
  const defaultSettings = {
    ai_provider: 'none', // 'none' | 'gemini' | 'openai_compatible'
    ai_api_key: '',
    ai_base_url: 'https://api.openai.com/v1',
    ai_model: 'gpt-4o-mini',
    adzuna_app_id: '',
    adzuna_app_key: '',
    reed_api_key: '',
    coffee_url: DEFAULT_COFFEE_URL
  };
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }
  db.prepare("UPDATE settings SET value = ? WHERE key = 'coffee_url' AND (value IS NULL OR value = '')").run(DEFAULT_COFFEE_URL);
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function updateSettings(db, patch) {
  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === 'string') {
      upsert.run(k, v.trim());
    }
  }
  return getSettings(db);
}

function dedupeStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function getProfile(db) {
  const row = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  const workAuth = safeJson(row.work_auth_json, {});
  return {
    ...row,
    education: safeJson(row.education_json, []),
    experience: safeJson(row.experience_json, []),
    projects: safeJson(row.projects_json, []),
    skills: dedupeStringArray(safeJson(row.skills_json, [])),
    work_auth: workAuth,
    expected_graduation: workAuth.expected_graduation || '',
    preferences: safeJson(row.preferences_json, {})
  };
}

export function updateProfile(db, body) {
  const current = getProfile(db);
  const incomingWorkAuth = body.work_auth && typeof body.work_auth === 'object' ? body.work_auth : {};
  const mergedWorkAuth = {
    ...current.work_auth,
    ...incomingWorkAuth
  };
  if (incomingWorkAuth.require_sponsorship !== undefined && incomingWorkAuth.require_sponsorship_uk === undefined) {
    mergedWorkAuth.require_sponsorship_uk = incomingWorkAuth.require_sponsorship;
  }
  if (incomingWorkAuth.right_to_work !== undefined && incomingWorkAuth.right_to_work_uk === undefined) {
    mergedWorkAuth.right_to_work_uk = incomingWorkAuth.right_to_work;
  }
  if (body.expected_graduation !== undefined) {
    mergedWorkAuth.expected_graduation = String(body.expected_graduation || '').trim();
  }

  const next = {
    full_name: body.full_name ?? current.full_name,
    email: body.email ?? current.email,
    phone: body.phone ?? current.phone,
    location: body.location ?? current.location,
    linkedin: body.linkedin ?? current.linkedin,
    github: body.github ?? current.github,
    portfolio: body.portfolio ?? current.portfolio,
    headline: body.headline ?? current.headline,
    summary: body.summary ?? current.summary,
    education_json: JSON.stringify(body.education ?? current.education),
    experience_json: JSON.stringify(body.experience ?? current.experience),
    projects_json: JSON.stringify(body.projects ?? current.projects),
    skills_json: JSON.stringify(dedupeStringArray(body.skills ?? current.skills)),
    visa_status: body.visa_status ?? current.visa_status,
    work_auth_json: JSON.stringify(mergedWorkAuth),
    preferences_json: JSON.stringify(body.preferences ?? current.preferences),
    raw_cv: body.raw_cv ?? current.raw_cv
  };

  db.prepare(`
    UPDATE profile SET
      full_name = ?, email = ?, phone = ?, location = ?,
      linkedin = ?, github = ?, portfolio = ?, headline = ?, summary = ?,
      education_json = ?, experience_json = ?, projects_json = ?, skills_json = ?,
      visa_status = ?, work_auth_json = ?, preferences_json = ?, raw_cv = ?,
      updated_at = datetime('now')
    WHERE id = 1
  `).run(
    next.full_name, next.email, next.phone, next.location,
    next.linkedin, next.github, next.portfolio, next.headline, next.summary,
    next.education_json, next.experience_json, next.projects_json, next.skills_json,
    next.visa_status, next.work_auth_json, next.preferences_json, next.raw_cv
  );

  return getProfile(db);
}

function safeJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
