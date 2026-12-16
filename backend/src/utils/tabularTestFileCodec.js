import zlib from 'zlib';

/**
 * Normalizes column headers into canonical CustomTestCase field keys.
 */
const HEADER_ALIASES = {
  name: 'name',
  'test case name': 'name',
  'test_case_name': 'name',
  title: 'name',
  description: 'description',
  'test case description': 'description',
  feature: 'targetFeature',
  'target feature': 'targetFeature',
  'target_feature': 'targetFeature',
  module: 'targetFeature',
  category: 'category',
  'test case category': 'category',
  targettype: 'targetType',
  'target type': 'targetType',
  endpoint: 'endpoint',
  'api endpoint': 'endpoint',
  url: 'endpoint',
  path: 'endpoint',
  function: 'endpoint',
  method: 'httpMethod',
  'http method': 'httpMethod',
  'http_method': 'httpMethod',
  preconditions: 'preconditions',
  precondition: 'preconditions',
  steps: 'executionSteps',
  'execution steps': 'executionSteps',
  'test execution steps': 'executionSteps',
  'test_steps': 'executionSteps',
  input: 'inputData',
  inputdata: 'inputData',
  'input data': 'inputData',
  payload: 'inputData',
  expectedoutput: 'expectedOutput',
  'expected output': 'expectedOutput',
  'expected_output': 'expectedOutput',
  expected: 'expectedOutput',
  priority: 'priority',
  executionmode: 'executionMode',
  'execution mode': 'executionMode',
  testframework: 'testFramework',
  'test framework': 'testFramework',
  framework: 'testFramework',
  testscript: 'testScript',
  'test script': 'testScript',
  script: 'testScript',
};

function normalizeHeader(rawHeader) {
  const cleaned = String(rawHeader || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return HEADER_ALIASES[cleaned] || HEADER_ALIASES[cleaned.replace(/[\s_-]+/g, '')] || cleaned;
}

function splitListField(val) {
  if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean);
  if (val === null || val === undefined) return [];
  const str = String(val).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.map(v => String(v || '').trim()).filter(Boolean);
    } catch { /* fall through */ }
  }
  return str.split(/\s*(?:\n|;|->|\|)\s*/).map(s => s.trim()).filter(Boolean);
}

function parseInputDataCell(val) {
  if (val === null || val === undefined) return {};
  if (typeof val === 'object') return val;
  const trimmed = String(val).trim();
  if (!trimmed) return {};
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function normalizeImportedRecord(raw = {}) {
  const mapped = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const canonical = normalizeHeader(k);
    if (canonical && mapped[canonical] === undefined) {
      mapped[canonical] = v;
    }
  }
  return {
    name: String(mapped.name || raw.name || raw.title || '').trim(),
    description: String(mapped.description || raw.description || '').trim(),
    targetFeature: String(mapped.targetFeature || raw.targetFeature || '').trim(),
    category: String(mapped.category || raw.category || 'normal').trim() || 'normal',
    targetType: ['api', 'function', 'ui_element', 'script'].includes(String(mapped.targetType || '').toLowerCase())
      ? String(mapped.targetType).toLowerCase()
      : (mapped.testScript ? 'script' : 'api'),
    endpoint: String(mapped.endpoint || raw.endpoint || '').trim(),
    httpMethod: String(mapped.httpMethod || raw.httpMethod || '').trim().toUpperCase(),
    preconditions: splitListField(mapped.preconditions ?? raw.preconditions),
    executionSteps: splitListField(mapped.executionSteps ?? raw.executionSteps),
    inputData: parseInputDataCell(mapped.inputData ?? raw.inputData ?? raw.input),
    expectedOutput: String(mapped.expectedOutput ?? raw.expectedOutput ?? '').trim(),
    priority: normalizePriority(mapped.priority ?? raw.priority),
    executionMode: mapped.testScript || raw.testScript ? 'script' : (String(mapped.executionMode || 'scenario').toLowerCase() === 'script' ? 'script' : 'scenario'),
    testFramework: String(mapped.testFramework || raw.testFramework || '').trim(),
    testScript: String(mapped.testScript || raw.testScript || '').trim(),
  };
}

export function normalizePriority(val) {
  const p = String(val || 'Medium').trim().toLowerCase();
  if (p === 'low') return 'Low';
  if (p === 'high') return 'High';
  if (p === 'critical') return 'Critical';
  return 'Medium';
}

/**
 * RFC-4180 compliant CSV parser (supports quoted multiline cells, escaped quotes, UTF-8 BOM).
 */
export function parseCsvRecords(csvText = '') {
  const input = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmptyRows = rows.filter(r => r.some(cell => String(cell || '').trim() !== ''));
  if (nonEmptyRows.length < 2) return [];

  const headers = nonEmptyRows[0].map(h => String(h || '').trim());
  const records = [];
  for (let i = 1; i < nonEmptyRows.length; i++) {
    const cells = nonEmptyRows[i];
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cells[idx] !== undefined ? cells[idx] : '';
    });
    records.push(normalizeImportedRecord(obj));
  }
  return records;
}

export function parseJsonRecords(jsonInput) {
  let parsed = jsonInput;
  if (typeof jsonInput === 'string') {
    parsed = JSON.parse(jsonInput.replace(/^\uFEFF/, '').trim());
  }
  let list = [];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && Array.isArray(parsed.testCases)) {
    list = parsed.testCases;
  } else if (parsed && Array.isArray(parsed.scenarios)) {
    list = parsed.scenarios;
  } else if (parsed && Array.isArray(parsed.customTests)) {
    list = parsed.customTests;
  } else if (parsed && typeof parsed === 'object') {
    list = [parsed];
  }
  return list.map(item => normalizeImportedRecord(item));
}

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colRefToIndex(ref = 'A1') {
  const letters = (ref.match(/^[A-Z]+/i)?.[0] || 'A').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function indexToColLetters(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Pure-Node ZIP archive entry extractor supporting Store (0) and Deflate (8).
 */
function readZipEntries(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid XLSX archive: missing ZIP end-of-central-directory record.');
  }

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map();
  let ptr = cdOffset;

  for (let i = 0; i < cdCount && ptr + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compression = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compressedSlice = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (compression === 0) {
      data = compressedSlice;
    } else if (compression === 8) {
      data = zlib.inflateRawSync(compressedSlice);
    } else {
      continue;
    }
    entries.set(name, data);
  }
  return entries;
}

/**
 * Pure-Node XLSX workbook parser (first worksheet).
 */
export function parseXlsxRecords(buffer) {
  const entries = readZipEntries(buffer);
  const sharedStringsXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const sharedStrings = [];
  if (sharedStringsXml) {
    const siMatches = sharedStringsXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const parts = [];
      const tMatches = si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g);
      for (const m of tMatches) parts.push(decodeXmlEntities(m[1]));
      sharedStrings.push(parts.join(''));
    }
  }

  const sheetEntryName =
    ['xl/worksheets/sheet1.xml', ...Array.from(entries.keys()).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort()]
      .find(k => entries.has(k));

  if (!sheetEntryName) {
    throw new Error('Invalid XLSX file: no worksheet XML found.');
  }

  const sheetXml = entries.get(sheetEntryName).toString('utf8');
  const rows = [];
  const rowMatches = sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);

  for (const rm of rowMatches) {
    const cells = [];
    const cellMatches = rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g);
    for (const cm of cellMatches) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/i)?.[1] || '';
      const colIdx = ref ? colRefToIndex(ref) : cells.length;

      let value = '';
      if (type === 'inlineStr') {
        const tParts = Array.from(body.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map(m => decodeXmlEntities(m[1]));
        value = tParts.join('');
      } else {
        const rawV = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
        if (rawV !== undefined) {
          if (type === 's') {
            value = sharedStrings[parseInt(rawV, 10)] ?? '';
          } else if (type === 'b') {
            value = rawV === '1' ? 'true' : 'false';
          } else {
            value = decodeXmlEntities(rawV);
          }
        }
      }
      while (cells.length <= colIdx) cells.push('');
      cells[colIdx] = value;
    }
    if (cells.some(c => String(c || '').trim() !== '')) {
      rows.push(cells);
    }
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h || '').trim());
  const records = [];
  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = rows[i][idx] !== undefined ? rows[i][idx] : '';
    });
    records.push(normalizeImportedRecord(obj));
  }
  return records;
}

const EXPORT_COLUMNS = [
  'customTestId',
  'name',
  'description',
  'targetFeature',
  'category',
  'targetType',
  'endpoint',
  'httpMethod',
  'preconditions',
  'executionSteps',
  'inputData',
  'expectedOutput',
  'priority',
  'source',
  'status',
  'executionMode',
  'testFramework',
  'testScript',
];

function formatExportRow(tc) {
  return [
    tc.customTestId || '',
    tc.name || '',
    tc.description || '',
    tc.targetFeature || '',
    tc.category || 'normal',
    tc.targetType || 'api',
    tc.endpoint || '',
    tc.httpMethod || '',
    Array.isArray(tc.preconditions) ? tc.preconditions.join('; ') : String(tc.preconditions || ''),
    Array.isArray(tc.executionSteps) ? tc.executionSteps.join('; ') : String(tc.executionSteps || ''),
    typeof tc.inputData === 'string' ? tc.inputData : JSON.stringify(tc.inputData ?? {}),
    tc.expectedOutput || '',
    tc.priority || 'Medium',
    tc.source || 'User Created',
    tc.status || 'Ready',
    tc.executionMode || 'scenario',
    tc.testFramework || '',
    tc.testScript || '',
  ];
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeCsv(testCases = []) {
  const lines = [EXPORT_COLUMNS.map(escapeCsvCell).join(',')];
  for (const tc of testCases) {
    lines.push(formatExportRow(tc).map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);

    localParts.push(lh, compBuf);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    centralParts.push(cd);
    offset += lh.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

export function serializeXlsxBuffer(testCases = []) {
  const matrix = [EXPORT_COLUMNS, ...testCases.map(formatExportRow)];
  const rowsXml = matrix.map((cells, rIdx) => {
    const rNum = rIdx + 1;
    const cellXml = cells
      .map((val, cIdx) => {
        const ref = `${indexToColLetters(cIdx)}${rNum}`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
      })
      .join('');
    return `<row r="${rNum}">${cellXml}</row>`;
  }).join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="CustomTestCases" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `</Relationships>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRelsXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]);
}
