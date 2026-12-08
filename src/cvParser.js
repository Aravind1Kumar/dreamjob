import zlib from 'node:zlib';

const KNOWN_SKILLS = [
  'Python', 'TypeScript', 'JavaScript', 'Java', 'C++', 'C#', 'Go', 'Rust', 'OCaml', 'R', 'SQL',
  'React', 'Next.js', 'Node.js', 'Express', 'Django', 'FastAPI', 'Flask', 'Spring Boot',
  'PyTorch', 'TensorFlow', 'scikit-learn', 'Pandas', 'NumPy', 'NLP', 'LLM', 'Machine Learning',
  'Deep Learning', 'Data Science', 'Analytics', 'Statistics', 'Probability', 'Econometrics',
  'Docker', 'Kubernetes', 'AWS', 'Azure', 'GCP', 'Terraform', 'Linux', 'Git', 'CI/CD',
  'PostgreSQL', 'MongoDB', 'Redis', 'SQLite', 'Spark', 'Kafka', 'GraphQL', 'REST APIs',
  'Microservices', 'Distributed Systems', 'Embedded', 'Figma', 'Product Management',
  'Product Strategy', 'Agile', 'Scrum', 'Jira', 'Tableau', 'Power BI', 'Excel', 'Financial Modeling'
];

/**
 * Extract plain text from a ZIP-based .docx buffer using Node's built-in zlib.
 */
function extractDocxText(buffer) {
  // Locate End of Central Directory (0x06054b50)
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

  for (let idx = 0; idx < totalEntries && pos + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    if (fileName === 'word/document.xml') {
      const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      const xmlBuf = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
      return xmlBuf
        .toString('utf8')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return '';
}

/**
 * Best-effort plain-text extraction from PDF buffers (uncompressed & FlateDecode streams).
 */
function extractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const chunks = [];
  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match;

  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], 'latin1');
    let textChunk = '';
    try {
      textChunk = zlib.inflateSync(streamBytes).toString('latin1');
    } catch {
      textChunk = match[1];
    }

    const tjMatches = textChunk.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
    for (const tj of tjMatches) {
      const inner = tj.replace(/^\(/, '').replace(/\)\s*Tj$/, '').replace(/\\([()\\])/g, '$1');
      if (/[a-zA-Z0-9@]/.test(inner)) chunks.push(inner);
    }

    const tjArrMatches = textChunk.match(/\[(.*?)\]\s*TJ/g) || [];
    for (const arr of tjArrMatches) {
      const parts = arr.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      const joined = parts
        .map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1'))
        .join('');
      if (/[a-zA-Z0-9@]/.test(joined)) chunks.push(joined);
    }
  }

  // Fallback printable ASCII lines if no BT/TJ operators matched
  if (chunks.length === 0) {
    const ascii = raw.replace(/[^\x20-\x7E\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    return ascii.slice(0, 12000);
  }
  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Parse CV file buffer or plain text and extract structured candidate details & matched skills.
 */
export function parseCvContent({ fileName = '', base64Data = '', text = '' }) {
  let extractedText = String(text || '').trim();

  if (!extractedText && base64Data) {
    const buffer = Buffer.from(base64Data, 'base64');
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.docx')) {
      extractedText = extractDocxText(buffer);
    } else if (lower.endsWith('.pdf')) {
      extractedText = extractPdfText(buffer);
    } else {
      extractedText = buffer.toString('utf8');
    }
  }

  const emailMatch = extractedText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = extractedText.match(/(?:\+44|\+\d{1,3}|0)\s?[\d\s()-]{8,14}/);
  const linkedinMatch = extractedText.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+/i);
  const githubMatch = extractedText.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_-]+/i);

  const detectedSkills = [];
  for (const skill of KNOWN_SKILLS) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (rx.test(extractedText)) detectedSkills.push(skill);
  }

  return {
    raw_cv: extractedText.slice(0, 15000),
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0].trim() : '',
    linkedin: linkedinMatch ? (linkedinMatch[0].startsWith('http') ? linkedinMatch[0] : `https://${linkedinMatch[0]}`) : '',
    github: githubMatch ? (githubMatch[0].startsWith('http') ? githubMatch[0] : `https://${githubMatch[0]}`) : '',
    skills: detectedSkills
  };
}
