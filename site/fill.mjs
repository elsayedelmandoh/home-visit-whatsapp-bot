#!/usr/bin/env node
/**
 * Fills site/index.html with one provider's real details.
 *
 *   node site/fill.mjs path/to/provider.json
 *   -> writes site/out/index.html
 *
 * The template in git carries placeholders only: the client's name, photo,
 * qualification and number never go into the repository. The filled page is
 * generated where it is deployed, and site/out is gitignored.
 */

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const REQUIRED = [
  'providerName',
  'role',
  'qualification',
  'experienceYears',
  'photoUrl',
  'services',
  'areas',
  'paymentMethods',
  'pricePolicy',
  'whatsappNumber',
];

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const listItems = (items) => items.map((item) => `<li>${escapeHtml(item)}</li>`).join('');
const chips = (items) => items.map((item) => `<span class="chip">${escapeHtml(item)}</span>`).join('');

function fail(message) {
  console.error(`fill: ${message}`);
  process.exit(1);
}

const configPath = process.argv[2];
if (!configPath) fail('usage: node site/fill.mjs path/to/provider.json');

let data;
try {
  data = JSON.parse(await readFile(resolve(configPath), 'utf8'));
} catch (error) {
  fail(`cannot read ${configPath}: ${error.message}`);
}

for (const key of REQUIRED) {
  const value = data[key];
  const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
  if (empty) fail(`missing "${key}"`);
}

const whatsapp = String(data.whatsappNumber).replace(/[^\d]/g, '');
if (whatsapp.length < 8) fail('whatsappNumber must be digits with the country code, e.g. 201234567890');

const photo = String(data.photoUrl);
if (!/^(https?:\/\/|\/|\.\/)/.test(photo)) fail('photoUrl must be an https URL or a relative path');

const replacements = {
  PROVIDER_NAME: escapeHtml(data.providerName),
  ROLE: escapeHtml(data.role),
  QUALIFICATION: escapeHtml(data.qualification),
  EXPERIENCE_YEARS: escapeHtml(data.experienceYears),
  PHOTO_URL: escapeHtml(photo),
  SERVICES: listItems(data.services),
  SERVICES_TEXT: escapeHtml(data.services.join('، ')),
  AREAS: chips(data.areas),
  AREAS_TEXT: escapeHtml(data.areas.join('، ')),
  PAYMENT_METHODS: chips(data.paymentMethods),
  PRICE_POLICY: escapeHtml(data.pricePolicy),
  EMERGENCY_NUMBER: escapeHtml(data.emergencyNumber ?? '123'),
  WHATSAPP_NUMBER: whatsapp,
};

const template = await readFile(resolve(here, 'index.html'), 'utf8');
let page = template;
for (const [key, value] of Object.entries(replacements)) {
  page = page.replaceAll(`{{${key}}}`, value);
}

const leftover = page.match(/\{\{[A-Z_]+\}\}/g);
if (leftover) fail(`template placeholders left unfilled: ${[...new Set(leftover)].join(', ')}`);

const out = resolve(here, 'out');
await mkdir(out, { recursive: true });
await writeFile(resolve(out, 'index.html'), page, 'utf8');

// A relative photo lives next to the template; carry it into the deploy folder.
if (!/^https?:\/\//.test(photo)) {
  const asset = resolve(here, photo.replace(/^\.\//, ''));
  const name = asset.split('/').pop();
  await copyFile(asset, resolve(out, name));
}

console.log(`fill: wrote ${resolve(out, 'index.html')}`);
console.log('fill: this file holds personal data. Deploy it, do not commit it.');
