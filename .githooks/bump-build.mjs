// Збільшує номер збірки й ставить поточну дату в rtttl_micro_bit.html під час коміту.
// Викликається з .githooks/pre-commit. Змінює лише рядок «Збірка №N · ДД.ММ.РРРР ГГ:ХХ»
// і в індексі (тільки якщо сторінка вже додана до коміту), і в робочій копії,
// тому інші незакомічені правки сторінки в коміт не потрапляють.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PAGE = 'rtttl_micro_bit.html';
export const BUILD_RE = /Збірка №(\d+) · \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/g;

export function formatBuildDate(date) {
  const p = n => String(n).padStart(2, '0');
  return `${p(date.getDate())}.${p(date.getMonth() + 1)}.${date.getFullYear()} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function readBuildNumber(text) {
  const matches = [...text.matchAll(BUILD_RE)];
  if (matches.length !== 1) {
    throw new Error(`У ${PAGE} має бути рівно один рядок «Збірка №N · ДД.ММ.РРРР ГГ:ХХ», знайдено: ${matches.length}`);
  }
  return Number(matches[0][1]);
}

export function setBuild(text, number, date) {
  readBuildNumber(text);
  return text.replace(BUILD_RE, `Збірка №${number} · ${formatBuildDate(date)}`);
}

function git(args, input) {
  return execFileSync('git', args, { encoding: 'utf8', input });
}

function main() {
  const staged = git(['diff', '--cached', '--name-only', '--', PAGE]).trim();
  if (!staged) return;

  const indexText = git(['show', `:${PAGE}`]);
  const number = readBuildNumber(indexText) + 1;
  const now = new Date();

  const blob = git(['hash-object', '-w', '--stdin', '--no-filters'], setBuild(indexText, number, now)).trim();
  git(['update-index', '--cacheinfo', `100644,${blob},${PAGE}`]);

  const workText = readFileSync(PAGE, 'utf8');
  writeFileSync(PAGE, setBuild(workText, number, now), 'utf8');
  console.log(`${PAGE}: Збірка №${number} · ${formatBuildDate(now)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    main();
  } catch (err) {
    console.error(`pre-commit: ${err.message}`);
    process.exit(1);
  }
}
