import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatBuildDate, readBuildNumber, setBuild } from '../.githooks/bump-build.mjs';

const pagePath = fileURLToPath(new URL('../rtttl_micro_bit.html', import.meta.url));

test('сторінка містить рівно один рядок номера й дати збірки', () => {
  const n = readBuildNumber(readFileSync(pagePath, 'utf8'));
  assert.ok(Number.isInteger(n) && n > 0);
});

test('setBuild замінює номер і дату, решту тексту не чіпає', () => {
  const src = '<p>a</p>\r\n<p class="app-build">Збірка №5 · 01.02.2026 03:04</p>\r\n<p>b</p>';
  const out = setBuild(src, 6, new Date(2026, 11, 9, 8, 7));
  assert.equal(out, '<p>a</p>\r\n<p class="app-build">Збірка №6 · 09.12.2026 08:07</p>\r\n<p>b</p>');
  assert.equal(readBuildNumber(out), 6);
});

test('без рядка збірки або з двома рядками — помилка', () => {
  assert.throws(() => readBuildNumber('<p>нічого</p>'));
  assert.throws(() => readBuildNumber('Збірка №1 · 01.01.2026 00:00 Збірка №2 · 01.01.2026 00:00'));
});

test('formatBuildDate доповнює нулями', () => {
  assert.equal(formatBuildDate(new Date(2026, 0, 2, 3, 4)), '02.01.2026 03:04');
});
