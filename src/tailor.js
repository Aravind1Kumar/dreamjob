import { scoreJob } from './matcher.js';

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function highlightKeywords(text = '', keywords = []) {
  let html = escapeHtml(text);
  for (const kw of keywords) {
    const clean = String(kw || '').trim();
    if (!clean) continue;
    const escaped = escapeHtml(clean).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(^|[^a-z0-9])(${escaped})(?=[^a-z0-9]|$)`, 'gi');
    html = html.replace(rx, '$1<mark class="kw-hit">$2</mark>');
  }
  return html;
}

function prioritizeSkills(skills = [], matchedSkills = []) {
  const matchedSet = new Set(matchedSkills.map((s) => s.toLowerCase()));
  const prioritized = skills.filter((s) => matchedSet.has(s.toLowerCase()));
  const rest = skills.filter((s) => !matchedSet.has(s.toLowerCase()));
  return [...prioritized, ...rest];
}

/**
 * Generate a clean, ATS-compatible A4 HTML CV tailored to a specific job.
 */
export function buildTailoredCvHtml(profile, job, customSummary = '') {
  const match = scoreJob(job, profile);
  const orderedSkills = prioritizeSkills(profile.skills || [], match.matchedSkills);
  const summaryText = customSummary || profile.summary || '';

  const contacts = [
    profile.location,
    profile.email,
    profile.phone,
    profile.linkedin,
    profile.github,
    profile.portfolio
  ].filter(Boolean);

  const eduHtml = (profile.education || [])
    .map(
      (ed) => `
      <div class="cv-item">
        <div class="cv-row">
          <strong>${escapeHtml(ed.institution)}</strong>
          <span>${escapeHtml(ed.graduation)}</span>
        </div>
        <div class="cv-row sub">
          <span>${escapeHtml(ed.degree)}${ed.grade ? ` — ${escapeHtml(ed.grade)}` : ''}</span>
        </div>
        ${ed.highlights ? `<p class="cv-note">${escapeHtml(ed.highlights)}</p>` : ''}
      </div>`
    )
    .join('');

  const expHtml = (profile.experience || [])
    .map(
      (ex) => `
      <div class="cv-item">
        <div class="cv-row">
          <strong>${escapeHtml(ex.role)}</strong>
          <span>${escapeHtml(ex.period)}</span>
        </div>
        <div class="cv-row sub">
          <span>${escapeHtml(ex.company)}${ex.location ? ` · ${escapeHtml(ex.location)}` : ''}</span>
        </div>
        <ul>
          ${(ex.bullets || []).map((b) => `<li>${highlightKeywords(b, match.matchedSkills)}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');

  const projHtml = (profile.projects || [])
    .map(
      (pr) => `
      <div class="cv-item">
        <div class="cv-row">
          <strong>${escapeHtml(pr.name)}</strong>
          <span>${highlightKeywords(pr.tech || '', match.matchedSkills)}</span>
        </div>
        <ul>
          ${(pr.bullets || []).map((b) => `<li>${highlightKeywords(b, match.matchedSkills)}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(profile.full_name)} - ${escapeHtml(job.title)} CV</title>
<style>
  @page { size: A4; margin: 12mm 14mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
    color: #111827;
    font-size: 10.5pt;
    line-height: 1.38;
    margin: 0 auto;
    max-width: 794px;
    padding: 20px 26px;
    background: #ffffff;
  }
  header { border-bottom: 1.5px solid #1e293b; padding-bottom: 8px; margin-bottom: 10px; }
  h1 { font-size: 18pt; margin: 0 0 3px; letter-spacing: -0.2px; }
  .headline { font-size: 10pt; color: #334155; font-weight: 600; margin-bottom: 4px; }
  .contacts { font-size: 9pt; color: #475569; }
  h2 {
    font-size: 10.5pt;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: #0f172a;
    border-bottom: 1px solid #cbd5e1;
    margin: 11px 0 6px;
    padding-bottom: 2px;
  }
  .cv-item { margin-bottom: 8px; }
  .cv-row { display: flex; justify-content: space-between; gap: 12px; }
  .cv-row.sub { color: #334155; font-size: 9.5pt; margin-bottom: 2px; }
  .cv-note { margin: 2px 0 0; font-size: 9.5pt; color: #334155; }
  ul { margin: 3px 0 0 18px; padding: 0; }
  li { margin-bottom: 2px; }
  .skills-line { font-size: 9.8pt; line-height: 1.45; }
  .summary { margin: 4px 0 6px; font-size: 9.8pt; }
  mark.kw-hit { background: #fef3c7; color: #141a33; padding: 0 3px; border-radius: 3px; font-weight: 600; }
  @media print { mark.kw-hit { background: transparent; color: inherit; padding: 0; font-weight: inherit; } }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(profile.full_name || 'Aarav Sharma')}</h1>
    <div class="headline">${escapeHtml(profile.headline || job.title)}</div>
    <div class="contacts">${contacts.map(escapeHtml).join(' · ')}</div>
  </header>

  ${summaryText ? `<section><h2>Profile</h2><p class="summary">${highlightKeywords(summaryText, match.matchedSkills)}</p></section>` : ''}

  ${eduHtml ? `<section><h2>Education</h2>${eduHtml}</section>` : ''}

  ${expHtml ? `<section><h2>Experience</h2>${expHtml}</section>` : ''}

  ${projHtml ? `<section><h2>Selected Projects</h2>${projHtml}</section>` : ''}

  ${orderedSkills.length ? `<section><h2>Technical & Core Skills</h2><div class="skills-line">${orderedSkills.map((s) => highlightKeywords(s, match.matchedSkills)).join(' · ')}</div></section>` : ''}
</body>
</html>`;
}

function buildDeterministicCoverLetter(profile, job, match) {
  const skillsHighlight = match.matchedSkills.length
    ? match.matchedSkills.slice(0, 5).join(', ')
    : (profile.skills || []).slice(0, 5).join(', ');
  const topExp = profile.experience?.[0];
  const topEdu = profile.education?.[0];

  return [
    `Dear ${job.company} Hiring Team,`,
    '',
    `I am writing to apply for the ${job.title} position (${job.location}). With a background in ${topEdu ? `${topEdu.degree} at ${topEdu.institution}` : 'quantitative and technical problem-solving'} and hands-on experience across ${skillsHighlight || 'software engineering and analytical delivery'}, I am excited by the opportunity to contribute to ${job.company}'s ${job.role_category} work.`,
    '',
    topExp
      ? `Most recently as ${topExp.role} at ${topExp.company}, I ${topExp.bullets?.[0]?.replace(/\.$/, '') || 'delivered measurable technical improvements in production'}. Beyond technical execution, I thrive in collaborative, fast-paced environments where translating ambiguous problems into reliable, user-focused solutions matters.`
      : `Through my academic and personal engineering projects, I have built end-to-end systems, evaluated trade-offs rigorously, and collaborated across cross-functional specifications.`,
    '',
    `Thank you for considering my application for the ${job.title} role at ${job.company}. I welcome the opportunity to discuss how my skills in ${skillsHighlight || 'engineering and analytics'} align with your team's goals.`,
    '',
    `Yours faithfully,`,
    `${profile.full_name || 'Candidate'}`
  ].join('\n');
}

function buildScreeningAnswers(profile, job, match) {
  const wa = profile.work_auth || {};
  const skillsStr = match.matchedSkills.length
    ? match.matchedSkills.join(', ')
    : (profile.skills || []).slice(0, 6).join(', ');

  return [
    {
      question: `Why ${job.company} and why the ${job.title} role?`,
      answer: `${job.company}'s work in ${job.role_category} aligns directly with my strengths in ${skillsStr || 'problem-solving and technical delivery'}. I am eager to bring rigorous execution, fast learning, and measurable impact to the ${job.location} team.`
    },
    {
      question: 'Will you now or in the future require visa sponsorship?',
      answer: wa.require_sponsorship_uk || profile.visa_status || 'Please refer to work authorization profile.'
    },
    {
      question: 'What is your current right-to-work / expected graduation status?',
      answer: `Right to work: ${wa.right_to_work_uk || profile.visa_status}. Expected graduation: ${wa.expected_graduation || profile.education?.[0]?.graduation || 'See CV'}.`
    },
    {
      question: 'Earliest start date / notice period?',
      answer: wa.notice_period || 'Flexible / Available per programme start date.'
    }
  ];
}

async function enhanceWithAi(settings, profile, job, baseCoverLetter, baseAnswers) {
  if (!settings.ai_api_key || settings.ai_provider === 'none') {
    return null;
  }

  const prompt = `You are a UK & global career advisor. Strictly using ONLY the candidate's real background below (do NOT invent degrees, employers, metrics, or skills), tailor:
1. "tailored_summary": A crisp 2-sentence CV profile tailored to the role.
2. "cover_letter": A concise 3-paragraph cover letter (under 240 words).
3. "why_company": A sharp 3-4 sentence answer to "Why ${job.company} and why ${job.title}?"

Candidate Profile:
Name: ${profile.full_name}
Headline: ${profile.headline}
Education: ${JSON.stringify(profile.education)}
Experience: ${JSON.stringify(profile.experience)}
Projects: ${JSON.stringify(profile.projects)}
Skills: ${(profile.skills || []).join(', ')}

Target Job:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Category: ${job.role_category}
Description: ${job.description.slice(0, 1800)}

Return valid JSON only with keys: tailored_summary, cover_letter, why_company.`;

  try {
    let rawText = '';
    if (settings.ai_provider === 'gemini') {
      const model = settings.ai_model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.ai_api_key)}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' }
        })
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const data = await res.json();
      rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else {
      const baseUrl = (settings.ai_base_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.ai_api_key}`
        },
        body: JSON.stringify({
          model: settings.ai_model || 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        })
      });
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
      const data = await res.json();
      rawText = data.choices?.[0]?.message?.content || '';
    }

    const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      tailoredSummary: parsed.tailored_summary || '',
      coverLetter: parsed.cover_letter || baseCoverLetter,
      whyCompany: parsed.why_company || baseAnswers[0].answer
    };
  } catch (err) {
    return { error: err.message };
  }
}

function buildInterviewPrepPack(profile, job, match) {
  const company = job.company || 'the employer';
  const title = job.title || 'this role';
  const category = job.role_category || 'General';
  const matched = (match?.matchedSkills || []).slice(0, 5);
  const missing = (match?.missingSkills || []).slice(0, 4);
  const topProject = (profile.projects || [])[0];
  const topExp = (profile.experience || [])[0];
  const topEdu = (profile.education || [])[0];

  const anchorStory = topProject?.name
    ? `your "${topProject.name}" project${topProject.tech ? ` (${topProject.tech})` : ''}`
    : topExp?.role
    ? `your role as ${topExp.role} at ${topExp.company || 'your previous team'}`
    : topEdu?.degree
    ? `your ${topEdu.degree} coursework`
    : 'a recent technical or analytical project from your CV';

  const anchorBullet = topProject?.bullets?.[0] || topExp?.bullets?.[0] || '';

  const categoryQuestions = {
    'Software Engineering': [
      {
        tag: 'Technical Deep Dive',
        question: `Walk us through a system or feature you built using ${matched[0] || 'your main stack'}. What architectural trade-offs did you make and how did you test reliability?`,
        starGuide: `Anchor on ${anchorStory}.${anchorBullet ? ` Highlight: "${anchorBullet}"` : ''} Explain the constraint, why you rejected alternatives, and the measurable outcome.`
      },
      {
        tag: 'Debugging & Ownership',
        question: `Tell us about a tricky production bug or performance bottleneck you diagnosed. How did you isolate the root cause?`,
        starGuide: `Cover how you reproduced the issue, which metrics/logs confirmed the root cause, and what safeguard or test you added afterwards.`
      }
    ],
    'Data / AI / ML': [
      {
        tag: 'Modelling & Evaluation',
        question: `Describe an end-to-end data or ML pipeline you built${matched[0] ? ` with ${matched[0]}` : ''}. How did you handle messy data, leakage, or evaluation metrics?`,
        starGuide: `Anchor on ${anchorStory}.${anchorBullet ? ` Highlight: "${anchorBullet}"` : ''} Connect model accuracy directly to a practical decision or business metric.`
      },
      {
        tag: 'Analytical Trade-Offs',
        question: `When would you pick a simpler interpretable baseline over a complex model for a ${company} problem?`,
        starGuide: `Discuss latency, explainability for stakeholders, maintenance cost, and how you benchmark baselines first before adding complexity.`
      }
    ],
    'Quant / FinTech': [
      {
        tag: 'Quantitative Problem Solving',
        question: `Walk through a quantitative model, simulation, or low-latency pipeline you built${matched[0] ? ` using ${matched[0]}` : ''}. How did you validate edge cases?`,
        starGuide: `Anchor on ${anchorStory}.${anchorBullet ? ` Highlight: "${anchorBullet}"` : ''} Emphasise mathematical rigour, variance/risk controls, and runtime efficiency.`
      },
      {
        tag: 'Market & Systems Thinking',
        question: `How do you test whether a promising backtest or signal is genuine rather than overfit noise?`,
        starGuide: `Cover out-of-sample splits, transaction-cost/slippage assumptions, regime shifts, and sanity checks on feature leakage.`
      }
    ],
    'Product Management': [
      {
        tag: 'Product Sense',
        question: `Pick a product or workflow ${company} offers today. What user friction would you prioritise fixing first, and how would you measure success?`,
        starGuide: `Define the target user segment, state one north-star metric + one guardrail metric, and explain the smallest experiment to validate demand.`
      },
      {
        tag: 'Cross-Functional Execution',
        question: `Tell us about a time you aligned stakeholders or engineers with conflicting priorities under a tight deadline.`,
        starGuide: `Anchor on ${anchorStory}. Show how you used user evidence or data to resolve the trade-off cleanly.`
      }
    ],
    'Cloud / Security': [
      {
        tag: 'Infrastructure & Resilience',
        question: `How would you design a secure, resilient deployment pipeline${matched[0] ? ` involving ${matched[0]}` : ''} with least-privilege access and fast rollback?`,
        starGuide: `Anchor on ${anchorStory}. Walk through secrets hygiene, automated checks, observability, and blast-radius isolation.`
      },
      {
        tag: 'Incident Response',
        question: `Describe a security risk or reliability failure you spotted early. How did you triage and remediate it?`,
        starGuide: `Use STAR: detection signal, immediate containment, root-cause fix, and long-term prevention.`
      }
    ]
  };

  const defaultCategoryQs = [
    {
      tag: 'Role Competency',
      question: `Tell us about a project that best demonstrates your readiness for ${title}${matched.length ? `—especially around ${matched.slice(0, 2).join(' and ')}` : ''}.`,
      starGuide: `Anchor on ${anchorStory}.${anchorBullet ? ` Highlight: "${anchorBullet}"` : ''} Keep Situation/Task to 20% and spend 80% on your specific Actions and Results.`
    },
    {
      tag: 'Problem Solving',
      question: `Describe a time you had to learn an unfamiliar tool or domain quickly to deliver a result.`,
      starGuide: `Show your structured learning approach, how you validated quality early, and the concrete output delivered.`
    }
  ];

  const coreQuestions = categoryQuestions[category] || defaultCategoryQs;

  const questions = [
    ...coreQuestions,
    {
      tag: 'STAR Behavioural',
      question: `Tell us about a time something didn't go to plan during ${topProject?.name ? `"${topProject.name}"` : 'a team project'}. What did you change?`,
      starGuide: `Be candid about the setback, focus on your ownership and communication, and close with what you do differently now.`
    },
    {
      tag: 'Employer Motivation',
      question: `Why ${company}, and why this ${job.level || 'UK'} ${title} programme specifically?`,
      starGuide: `Connect 1 recent ${company} initiative or product in ${category} to your strengths in ${matched.slice(0, 3).join(', ') || 'analytical and technical execution'}, plus why the ${job.location || 'UK'} team excites you.`
    }
  ];

  const talkingPoints = [
    matched.length
      ? `Lead with direct stack overlap: ${matched.join(', ')} appear directly in this ${title} spec.`
      : `Highlight transferable fundamentals from ${anchorStory} and show rapid ramp-up speed.`,
    `Tie ${anchorStory} to ${company}'s ${category} priorities using one concrete metric or user outcome.`,
    job.visa_signal === 'Likely Sponsors' || job.visa_signal === 'Visa Friendly / Student OK'
      ? `Visa confidence: ${company} shows a positive UK sponsorship signal—keep work-auth answers brief, clear, and focused on role impact.`
      : `Clarify work-authorisation early if asked (Student / Graduate Route / Skilled Worker pathway) while keeping focus on your long-term value.`
  ];

  const questionsToAsk = [
    `What does a great first 90 days look like for someone joining the ${title} team at ${company}?`,
    `Which technical or business challenge is the ${job.location || 'UK'} team most excited to solve over the next year?`,
    job.level === 'Internship' || job.level === 'Industrial Placement'
      ? `How are interns mentored and evaluated for return graduate offers at ${company}?`
      : `How do graduates or new joiners grow their ownership and progress into senior roles here?`
  ];

  const gapBridge = missing.length
    ? `This role mentions ${missing.join(', ')} which aren't listed on your CV yet. Prepare a 20-second bridge linking adjacent tools you know to how quickly you'd ramp up on ${missing[0]}.`
    : 'Strong keyword alignment — focus your prep time on concise STAR stories with measurable outcomes.';

  return {
    company,
    title,
    category,
    talkingPoints,
    questions,
    questionsToAsk,
    gapBridge
  };
}

/**
 * Generate full tailored application package (CV HTML, cover letter, screening answers, interview prep).
 */
export async function buildApplicationPackage(profile, job, settings = {}, useAi = true) {
  const match = scoreJob(job, profile);
  let coverLetter = buildDeterministicCoverLetter(profile, job, match);
  const screeningAnswers = buildScreeningAnswers(profile, job, match);
  const interviewPrep = buildInterviewPrepPack(profile, job, match);
  let tailoredSummary = profile.summary || '';
  let aiStatus = 'Template engine (add optional AI key in Settings for custom LLM prose)';

  if (useAi && settings.ai_provider && settings.ai_provider !== 'none' && settings.ai_api_key) {
    const aiResult = await enhanceWithAi(settings, profile, job, coverLetter, screeningAnswers);
    if (aiResult && !aiResult.error) {
      if (aiResult.tailoredSummary) tailoredSummary = aiResult.tailoredSummary;
      if (aiResult.coverLetter) coverLetter = aiResult.coverLetter;
      if (aiResult.whyCompany) screeningAnswers[0].answer = aiResult.whyCompany;
      aiStatus = `Enhanced via ${settings.ai_provider} (${settings.ai_model || 'default'})`;
    } else if (aiResult?.error) {
      aiStatus = `AI fallback to deterministic template (${aiResult.error})`;
    }
  }

  const cvHtml = buildTailoredCvHtml(profile, job, tailoredSummary);
  return {
    match,
    cvHtml,
    coverLetter,
    screeningAnswers,
    interviewPrep,
    aiStatus
  };
}
