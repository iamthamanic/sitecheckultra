import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { de as deExtra, tr as trExtra } from './i18n-de-tr.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const enExtra = JSON.parse(fs.readFileSync(path.join(root, '../public/i18n-extra-en.json'), 'utf8'));
const i18nPath = path.join(root, '../public/i18n.js');
let src = fs.readFileSync(i18nPath, 'utf8');

function appendKeys(localeName, additions) {
  const anchor = `'toast.trackingRulesSaved':`;
  const idx = src.indexOf(`const ${localeName} = {`);
  if (idx < 0) throw new Error('locale ' + localeName);
  const nextLocale = localeName === 'en' ? 'const tr' : localeName === 'tr' ? 'const de' : 'export const LOCALES';
  const blockEnd = src.indexOf(nextLocale, idx);
  const localeBlock = src.slice(idx, blockEnd);
  const sampleKey = Object.keys(additions)[0];
  if (localeBlock.includes(`'${sampleKey}':`)) {
    console.log('skip', localeName, '(already present)');
    return;
  }
  const from = src.indexOf(anchor, idx);
  const lineEnd = src.indexOf('\n', from);
  const insertPos = lineEnd + 1;
  const block = Object.entries(additions)
    .map(([k, v]) => `  '${k}': ${JSON.stringify(v)},`)
    .join('\n');
  src = src.slice(0, insertPos) + block + '\n' + src.slice(insertPos);
  console.log('merged', Object.keys(additions).length, 'keys into', localeName);
}

appendKeys('en', enExtra);
appendKeys('tr', trExtra);
appendKeys('de', deExtra);
fs.writeFileSync(i18nPath, src);