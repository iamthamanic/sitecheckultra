/**
 * Parses uploaded redirect lists (CSV, TXT, XLS, XLSX, PDF) into
 * newline-separated "oldUrl;expectedUrl" rows for the redirect checker.
 */
import path from 'node:path';
import * as XLSX from 'xlsx';
import { extractLinks, extractText, getDocumentProxy } from 'unpdf';

export const REDIRECT_IMPORT_MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_EXT = new Set(['.csv', '.txt', '.xlsx', '.xls', '.pdf']);
const HEADER_RE = /^(old[_\s-]?url|alte[_\s-]?url|source|quelle|from)$/i;
const URLISH_RE = /https?:\/\/[^\s<>"'`]+|\/[^\s<>"'`;,]+/gi;

export function redirectImportExtension(filename = '') {
  return path.extname(String(filename)).toLowerCase();
}

export function isAllowedRedirectImport(filename = '') {
  return ALLOWED_EXT.has(redirectImportExtension(filename));
}

function looksLikeHeaderCell(value) {
  return HEADER_RE.test(String(value || '').trim());
}

function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return '';
  return String(value).trim().replace(/^"|"$/g, '');
}

function rowsToRedirectText(rows) {
  const lines = [];
  for (const row of rows) {
    const cells = Array.isArray(row) ? row.map(cellText) : [];
    if (!cells.length) continue;
    if (looksLikeHeaderCell(cells[0])) continue;
    const oldUrl = cells[0];
    if (!oldUrl) continue;
    const expectedUrl = cells[1] || '';
    lines.push(expectedUrl ? `${oldUrl};${expectedUrl}` : oldUrl);
  }
  return lines.join('\n');
}

function parseSpreadsheet(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, raw: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return '';
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
  return rowsToRedirectText(rows);
}

function parsePlainText(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return rowsToRedirectText(
    text.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return [];
      const sep = trimmed.includes(';') ? ';' : (trimmed.includes('\t') ? '\t' : (trimmed.includes(',') ? ',' : null));
      if (!sep) return [trimmed];
      return trimmed.split(sep).map((part) => part.trim().replace(/^"|"$/g, ''));
    })
  );
}

function tokenizePdfLine(line) {
  const matches = String(line || '').match(URLISH_RE) || [];
  return matches.map((token) => token.replace(/[),.;]+$/g, '')).filter(Boolean);
}

function parsePdfText(text) {
  const lines = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const tokens = tokenizePdfLine(raw.trim());
    if (tokens.length >= 2) {
      lines.push(`${tokens[0]};${tokens[1]}`);
    } else if (tokens.length === 1) {
      lines.push(tokens[0]);
    }
  }
  return lines.join('\n');
}

async function parsePdf(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const extracted = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [extracted.text];
  let text = parsePdfText(pages.join('\n'));
  if (text.trim()) return text;
  const linked = await extractLinks(pdf);
  const urls = (linked.links || []).flat().filter(Boolean);
  return urls.join('\n');
}

export async function parseRedirectImportFile({ filename, buffer }) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw Object.assign(new Error('Datei konnte nicht gelesen werden.'), { status: 400 });
  }
  const bytes = Buffer.from(buffer);
  if (!bytes.length) {
    throw Object.assign(new Error('Die Datei ist leer.'), { status: 400 });
  }
  if (bytes.length > REDIRECT_IMPORT_MAX_BYTES) {
    throw Object.assign(new Error('Datei ist zu groß (max. 8 MB).'), { status: 400 });
  }
  if (!isAllowedRedirectImport(filename)) {
    throw Object.assign(new Error('Bitte CSV, TXT, XLS, XLSX oder PDF hochladen.'), { status: 400 });
  }

  const ext = redirectImportExtension(filename);
  let text = '';
  if (ext === '.pdf') {
    text = await parsePdf(bytes);
  } else if (ext === '.txt') {
    text = parsePlainText(bytes);
  } else {
    text = parseSpreadsheet(bytes);
  }

  if (!text.trim()) {
    throw Object.assign(new Error('In der Datei wurden keine URLs gefunden.'), { status: 400 });
  }
  return text;
}
