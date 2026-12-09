import zlib from 'node:zlib';
import { extractText, extractLinks } from 'unpdf';

const KNOWN_SKILLS = [
  'Python', 'TypeScript', 'JavaScript', 'Java', 'C++', 'C#', 'C', 'Go', 'Golang', 'Rust', 'OCaml', 'R', 'SQL',
  'HTML', 'CSS', 'Tailwind CSS', 'Sass', 'Swift', 'Kotlin', 'Scala', 'Ruby', 'PHP', 'MATLAB', 'Bash', 'Shell',
  'React', 'Next.js', 'Vue.js', 'Angular', 'Svelte', 'Node.js', 'Express', 'Fastify', 'NestJS', 'Django',
  'FastAPI', 'Flask', 'Spring Boot', '.NET', 'ASP.NET', 'Ruby on Rails', 'Laravel',
  'PyTorch', 'TensorFlow', 'Keras', 'scikit-learn', 'Pandas', 'NumPy', 'SciPy', 'Hugging Face', 'LangChain',
  'NLP', 'LLM', 'Computer Vision', 'Machine Learning', 'Deep Learning', 'Reinforcement Learning',
  'Data Science', 'Data Analysis', 'Data Engineering', 'Analytics', 'Statistics', 'Probability', 'Econometrics',
  'Docker', 'Kubernetes', 'AWS', 'Azure', 'GCP', 'Google Cloud', 'Terraform', 'Ansible', 'Linux', 'Git', 'GitHub Actions', 'CI/CD',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'SQLite', 'Snowflake', 'BigQuery', 'Databricks', 'Airflow', 'dbt',
  'Spark', 'Hadoop', 'Kafka', 'RabbitMQ', 'GraphQL', 'gRPC', 'REST APIs', 'WebSockets',
  'Microservices', 'Distributed Systems', 'System Design', 'Embedded', 'FPGA', 'ASIC', 'Cybersecurity',
  'Figma', 'UI/UX', 'Product Management', 'Product Strategy', 'Product Analytics', 'A/B Testing',
  'Agile', 'Scrum', 'Jira', 'Tableau', 'Power BI', 'Looker', 'Excel', 'VBA', 'Financial Modeling',
  'Quantitative Research', 'Risk Modeling', 'Bloomberg', 'SQL Server', 'Firebase', 'Supabase', 'Prisma', 'Jest', 'Playwright', 'Cypress'
];

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

/**
 * Extract plain text from a ZIP-based .docx buffer using Node's built-in zlib.
 * Reads headers, main document, and footers while preserving paragraph line breaks.
 */
function extractDocxText(buffer) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return '';

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  const headerParts = [];
  let bodyText = '';
  const footerParts = [];

  const xmlToText = (xmlStr) =>
    decodeXmlEntities(
      xmlStr
        .replace(/<w:tab\b[^>]*\/>/g, '  ')
        .replace(/<w:br\b[^>]*\/>/g, '\n')
        .replace(/<\/w:tc>/g, ' | ')
        .replace(/<\/w:p>|<\/w:tr>/g, '\n')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\|\s*(?=\n|$)/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  for (let idx = 0; idx < totalEntries && pos + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    const isDoc = fileName === 'word/document.xml';
    const isHeader = /^word\/header\d*\.xml$/i.test(fileName);
    const isFooter = /^word\/footer\d*\.xml$/i.test(fileName);

    if ((isDoc || isHeader || isFooter) && localHeaderOffset + 30 <= buffer.length) {
      try {
        const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
        const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        const slice = buffer.subarray(dataStart, dataStart + compressedSize);
        const xmlBuf = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
        const parsed = xmlToText(xmlBuf.toString('utf8'));
        if (parsed) {
          if (isHeader) headerParts.push(parsed);
          else if (isDoc) bodyText = parsed;
          else if (isFooter) footerParts.push(parsed);
        }
      } catch {
        // Ignore corrupted sub-entry
      }
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return [...headerParts, bodyText, ...footerParts].filter(Boolean).join('\n').trim();
}

/**
 * Fallback native PDF stream extractor in case a malformed PDF cannot be opened by PDF.js.
 */
function extractPdfTextFallback(buffer) {
  const raw = buffer.toString('latin1');
  const chunks = [];
  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match;

  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1].replace(/\r?\n$/, ''), 'latin1');
    let textChunk = '';
    try {
      textChunk = zlib.inflateSync(streamBytes).toString('latin1');
    } catch {
      try {
        textChunk = zlib.inflateRawSync(streamBytes).toString('latin1');
      } catch {
        textChunk = match[1];
      }
    }

    const tjMatches = textChunk.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
    for (const tj of tjMatches) {
      const inner = tj.replace(/^\(/, '').replace(/\)\s*Tj$/, '').replace(/\\([()\\])/g, '$1');
      if (/[a-zA-Z0-9@]/.test(inner)) chunks.push(inner);
    }

    const tjArrMatches = textChunk.match(/\[([\s\S]*?)\]\s*TJ/g) || [];
    for (const arr of tjArrMatches) {
      const parts = arr.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      const joined = parts
        .map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1'))
        .join('');
      if (/[a-zA-Z0-9@]/.test(joined)) chunks.push(joined);
    }
  }

  return chunks.join('\n').replace(/[ \t]+/g, ' ').trim();
}

/**
 * Extract plain text and embedded links from a PDF buffer using unpdf (serverless PDF.js),
 * with a native stream fallback if needed.
 */
async function extractPdfContent(buffer) {
  let text = '';
  let links = [];

  try {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const [textRes, linkRes] = await Promise.allSettled([
      extractText(uint8.slice(), { mergePages: true }),
      extractLinks(uint8.slice())
    ]);
    if (textRes.status === 'fulfilled' && textRes.value?.text) {
      text = Array.isArray(textRes.value.text) ? textRes.value.text.join('\n') : String(textRes.value.text);
    }
    if (linkRes.status === 'fulfilled' && Array.isArray(linkRes.value?.links)) {
      links = linkRes.value.links.filter((l) => typeof l === 'string' && l.trim());
    }
  } catch {
    // Fall through to native fallback
  }

  if (!text || text.trim().length < 20) {
    const fallback = extractPdfTextFallback(buffer);
    if (fallback.length > text.trim().length) {
      text = fallback;
    }
  }

  // Normalize excessive spacing while preserving line structure
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, links };
}

function dedupeStrings(list = []) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const SECTION_HEADINGS = {
  summary: /^(?:professional\s+summary|executive\s+summary|career\s+summary|summary|profile|about\s+me|objective)$/i,
  education: /^(?:education|academic\s+background|qualifications|education\s*&\s*qualifications)$/i,
  experience: /^(?:experience|work\s+experience|professional\s+experience|employment(?:\s+history)?|internships?|relevant\s+experience)$/i,
  projects: /^(?:projects|selected\s+projects|personal\s+projects|academic\s+projects|key\s+projects)$/i,
  skills: /^(?:skills|technical\s+skills|core\s+skills|skills\s*&\s*technologies|technologies|competencies|tools\s*&\s*technologies)$/i,
  other: /^(?:certifications?|awards?|honours?|honors?|publications?|languages?|interests?|activities|leadership|volunteering|extracurriculars?|references?)$/i
};

function detectSectionHeading(line) {
  const clean = line.replace(/^[^a-zA-Z0-9]+|[:|\-–—\s]+$/g, '').trim();
  if (!clean || clean.length > 48) return null;
  for (const [key, rx] of Object.entries(SECTION_HEADINGS)) {
    if (rx.test(clean)) return key;
  }
  return null;
}

function splitResumeSections(lines) {
  const sections = { header: [], summary: [], education: [], experience: [], projects: [], skills: [], other: [] };
  let current = 'header';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = detectSectionHeading(line);
    if (heading) {
      current = heading;
      continue;
    }
    sections[current].push(line);
  }
  return sections;
}

const DATE_RANGE_RE = /(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\b(?:19|20)\d{2}\b)\s*(?:[-–—to]+\s*(?:Present|Current|Now|Expected|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\b(?:19|20)\d{2}\b))?/i;

function extractNameFromLines(headerLines, email = '') {
  const skipRe = /(@|https?:\/\/|linkedin\.com|github\.com|\+?\d[\d\s()-]{7,}|curriculum vitae|resume|\bcv\b|street|road|avenue|london|manchester|birmingham|edinburgh|united kingdom|\buk\b)/i;
  for (const line of headerLines.slice(0, 6)) {
    const candidate = line.split(/[|•·]/)[0].trim();
    if (!candidate || candidate.length < 3 || candidate.length > 52) continue;
    if (skipRe.test(candidate)) continue;
    const words = candidate.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Za-z][A-Za-z'’.-]*$/.test(w))) {
      return words.map((w) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
    }
  }
  if (email) {
    const local = email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, '').trim();
    const parts = local.split(/\s+/).filter((p) => p.length > 1);
    if (parts.length >= 2 && parts.length <= 3) {
      return parts.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(' ');
    }
  }
  return '';
}

function extractLocationFromText(text) {
  const ukCities = [
    'London', 'Manchester', 'Birmingham', 'Edinburgh', 'Glasgow', 'Bristol', 'Cambridge', 'Oxford',
    'Leeds', 'Brighton', 'Belfast', 'Sheffield', 'Nottingham', 'Newcastle', 'Liverpool', 'Cardiff',
    'Southampton', 'Reading', 'Bath', 'York', 'Coventry', 'Leicester', 'Exeter', 'Warwick', 'Aberdeen'
  ];
  const headerSlice = text.slice(0, 800);
  for (const city of ukCities) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(headerSlice)) {
      return `${city}, UK`;
    }
  }
  if (/\b(United Kingdom|UK)\b/i.test(headerSlice)) return 'United Kingdom';
  return '';
}

function parseEducationSection(lines) {
  if (!lines.length) return [];
  const items = [];
  const uniRe = /(university|college|institute|school|academy|polytechnic|imperial|ucl|lse|oxbridge|mit|stanford)/i;
  const degreeRe = /\b(BSc|BA|BEng|MEng|MSc|MA|MBA|PhD|DPhil|MPhil|Bachelor|Master|Doctor|Diploma|GCSE|A-Level|Hons|Honours)\b/i;

  let current = null;
  for (const line of lines) {
    const isBullet = /^[•●▪◦\-*]\s+/.test(line);
    const clean = line.replace(/^[•●▪◦\-*]\s+/, '').trim();
    if (!clean) continue;

    if (!isBullet && (uniRe.test(clean) || (!current && degreeRe.test(clean)))) {
      if (current) items.push(current);
      const dateMatch = clean.match(DATE_RANGE_RE);
      const withoutDate = dateMatch ? clean.replace(dateMatch[0], '').replace(/[|,\-–—\s]+$/, '').trim() : clean;
      current = {
        institution: uniRe.test(withoutDate) ? withoutDate : '',
        degree: !uniRe.test(withoutDate) ? withoutDate : '',
        grade: '',
        graduation: dateMatch ? dateMatch[0].trim() : '',
        highlights: ''
      };
    } else if (current) {
      const dateMatch = clean.match(DATE_RANGE_RE);
      if (dateMatch && !current.graduation) current.graduation = dateMatch[0].trim();
      const withoutDate = dateMatch ? clean.replace(dateMatch[0], '').replace(/[|,\-–—\s]+$/, '').trim() : clean;
      if (!current.degree && degreeRe.test(withoutDate)) {
        current.degree = withoutDate;
      } else if (!current.grade && /\b(first|2:1|2:2|distinction|merit|gpa|grade|honours|honors|\d\.\d\/\d|\d{2}%)\b/i.test(withoutDate)) {
        current.grade = withoutDate;
      } else if (withoutDate) {
        current.highlights = current.highlights ? `${current.highlights}; ${withoutDate}` : withoutDate;
      }
    }
  }
  if (current && (current.institution || current.degree)) items.push(current);
  return items.slice(0, 4);
}

function parseExperienceSection(lines) {
  if (!lines.length) return [];
  const items = [];
  let current = null;

  for (const line of lines) {
    const isBullet = /^[•●▪◦\-*]\s+/.test(line);
    const clean = line.replace(/^[•●▪◦\-*]\s+/, '').trim();
    if (!clean) continue;

    const dateMatch = !isBullet ? clean.match(DATE_RANGE_RE) : null;
    if (!isBullet && (dateMatch || (!current && clean.length <= 100))) {
      if (current) items.push(current);
      const period = dateMatch ? dateMatch[0].trim() : '';
      const headingText = period ? clean.replace(period, '').replace(/[|,\-–—\s]+$/, '').trim() : clean;
      const parts = headingText.split(/\s*(?:\||—|–| - | @ | at )\s*/i).filter(Boolean);
      current = {
        role: parts[0] || headingText,
        company: parts[1] || '',
        period,
        location: parts[2] || '',
        bullets: []
      };
    } else if (current) {
      if (!isBullet && !current.company && clean.length <= 80 && current.bullets.length === 0) {
        const parts = clean.split(/\s*[|·•,]\s*/).filter(Boolean);
        current.company = parts[0] || clean;
        if (parts[1] && !current.location) current.location = parts[1];
      } else if (clean.length > 10) {
        current.bullets.push(clean);
      }
    }
  }
  if (current && (current.role || current.company)) items.push(current);
  return items.slice(0, 6);
}

function parseProjectsSection(lines) {
  if (!lines.length) return [];
  const items = [];
  let current = null;

  for (const line of lines) {
    const isBullet = /^[•●▪◦\-*]\s+/.test(line);
    const clean = line.replace(/^[•●▪◦\-*]\s+/, '').trim();
    if (!clean) continue;

    const looksLikeTitle =
      !isBullet &&
      clean.length <= 110 &&
      (clean.includes('|') || clean.includes('—') || clean.includes(' - ') || !current || current.bullets.length >= 2);

    if (looksLikeTitle) {
      if (current) items.push(current);
      const parts = clean.split(/\s*(?:\||—|–| - )\s*/).filter(Boolean);
      current = {
        name: parts[0] || clean,
        tech: parts.slice(1).join(', '),
        bullets: []
      };
    } else if (current && clean.length > 8) {
      current.bullets.push(clean);
    }
  }
  if (current && current.name) items.push(current);
  return items.slice(0, 5);
}

function extractSkillsFromSection(skillLines) {
  const out = [];
  for (const line of skillLines) {
    const withoutLabel = line.includes(':') ? line.split(':').slice(1).join(':') : line;
    const parts = withoutLabel.split(/[,|•·;/]+/).map((s) => s.trim()).filter(Boolean);
    for (const p of parts) {
      const clean = p.replace(/^[•●▪◦\-*]\s*/, '').trim();
      if (clean.length >= 2 && clean.length <= 32 && !/\d{4}/.test(clean)) {
        out.push(clean);
      }
    }
  }
  return out;
}

/**
 * Parse CV file buffer (PDF, DOCX, TXT, MD) or plain text and extract structured candidate details.
 */
export async function parseCvContent({ fileName = '', base64Data = '', text = '' }) {
  let extractedText = String(text || '').trim();
  let embeddedLinks = [];
  const lower = String(fileName || '').toLowerCase();

  if (!extractedText && base64Data) {
    const buffer = Buffer.from(base64Data, 'base64');
    if (lower.endsWith('.docx')) {
      extractedText = extractDocxText(buffer);
    } else if (lower.endsWith('.pdf')) {
      const pdfData = await extractPdfContent(buffer);
      extractedText = pdfData.text;
      embeddedLinks = pdfData.links;
    } else if (lower.endsWith('.doc')) {
      throw new Error('Legacy .doc files are not supported. Please save your CV as PDF or DOCX and upload again.');
    } else {
      extractedText = buffer.toString('utf8');
    }
  }

  const combinedForLinks = `${extractedText}\n${embeddedLinks.join('\n')}`;

  if (!extractedText || extractedText.replace(/\s+/g, '').length < 15) {
    throw new Error(
      lower.endsWith('.pdf')
        ? 'No readable text found in this PDF (it may be a scanned image). Please upload a text-based PDF, DOCX, or TXT resume.'
        : 'Could not extract readable text from this file. Please try uploading a PDF, DOCX, or TXT file.'
    );
  }

  const emailMatch = combinedForLinks.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = extractedText.match(/(?:\+44\s?(?:\(0\)\s?)?|\+\d{1,3}\s?|\b0)[\d\s()-]{8,15}\d/);
  const linkedinMatch = combinedForLinks.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+/i);
  const githubMatch = combinedForLinks.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i);

  const lines = extractedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sections = splitResumeSections(lines);

  const fullName = extractNameFromLines(sections.header.length ? sections.header : lines, emailMatch?.[0] || '');
  const location = extractLocationFromText(extractedText);

  // Detect known skills across entire CV + explicit skills section entries
  const detectedSkills = [];
  for (const skill of KNOWN_SKILLS) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // For single-letter skills like 'C' or 'R', require strict token boundaries
    if (skill.length === 1) {
      const strictRx = new RegExp(`(?:^|[,|/•·:\\s])${escaped}(?=$|[,|/•·;\\s])`);
      if (strictRx.test(extractedText)) detectedSkills.push(skill);
      continue;
    }
    const rx = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (rx.test(extractedText)) detectedSkills.push(skill);
  }
  const sectionSkills = extractSkillsFromSection(sections.skills);
  const skills = dedupeStrings([...detectedSkills, ...sectionSkills]).slice(0, 40);

  const education = parseEducationSection(sections.education);
  const experience = parseExperienceSection(sections.experience);
  const projects = parseProjectsSection(sections.projects);
  const summary = sections.summary.join(' ').slice(0, 600);

  // Infer expected graduation from Education section or CV text
  let expectedGraduation = '';
  const gradMatch = extractedText.match(/(?:expected(?:\s+graduation)?|graduating|graduation)\s*:?\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2}|20\d{2})/i);
  if (gradMatch) {
    expectedGraduation = gradMatch[1].trim();
  } else if (education[0]?.graduation) {
    const endYear = education[0].graduation.match(/((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2}|20\d{2})(?!.*20\d{2})/i);
    if (endYear) expectedGraduation = endYear[1].trim();
  }

  let headline = '';
  if (education[0]?.degree) {
    headline = `${education[0].degree}${skills.length ? ` | ${skills.slice(0, 4).join(', ')}` : ''}`;
  } else if (experience[0]?.role) {
    headline = `${experience[0].role}${skills.length ? ` | ${skills.slice(0, 4).join(', ')}` : ''}`;
  }

  const normalizeUrl = (m) => {
    if (!m) return '';
    const cleaned = m.replace(/[.,;)]+$/, '');
    return cleaned.startsWith('http') ? cleaned : `https://${cleaned}`;
  };

  return {
    raw_cv: extractedText.slice(0, 15000),
    full_name: fullName,
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0].trim() : '',
    location,
    linkedin: normalizeUrl(linkedinMatch?.[0]),
    github: normalizeUrl(githubMatch?.[0]),
    headline: headline.slice(0, 140),
    summary,
    expected_graduation: expectedGraduation,
    skills,
    education,
    experience,
    projects
  };
}
