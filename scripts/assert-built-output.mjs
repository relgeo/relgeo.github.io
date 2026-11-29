import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const dist = join(process.cwd(), 'dist');
const expectedBase = process.env.RELGEO_DOCS_BASE ?? '/';

async function inferBuiltSite() {
  try {
    const landing = await readFile(join(dist, 'id/index.html'), 'utf8');
    const canonical = landing.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
    if (canonical) return new URL(canonical).origin;
  } catch {
    // The regular page-read assertion below reports a clearer missing-build error.
  }
  return 'http://localhost:4321';
}

// Local checks validate the built artifact that is already present. CI/Pages
// passes RELGEO_DOCS_SITE_URL explicitly for a deployment-aware assertion.
const expectedSite = process.env.RELGEO_DOCS_SITE_URL ?? await inferBuiltSite();

function withBasePath(path) {
  const normalizedBase = expectedBase === '/'
    ? ''
    : `/${expectedBase.replace(/^\/+|\/+$/g, '')}`;
  const normalizedPath = path === '/' ? '/' : `/${path.replace(/^\/+/, '')}`;
  if (!normalizedBase) return normalizedPath;
  return normalizedPath === '/' ? `${normalizedBase}/` : `${normalizedBase}${normalizedPath}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function readPage(path) {
  try {
    return await readFile(join(dist, path), 'utf8');
  } catch (error) {
    throw new Error(
      `Missing built page ${path}. Run the docs-site build before running this test.`,
      { cause: error }
    );
  }
}

function count(source, fragment) {
  return source.split(fragment).length - 1;
}

const compatibilityPath = process.env.RELGEO_COMPATIBILITY_MATRIX
  ?? join(process.cwd(), '..', 'docs', 'compatibility-matrix.json');
const compatibility = JSON.parse(await readFile(compatibilityPath, 'utf8'));
const expectedDslVersion = compatibility.compatibilityLine;
const expectedPackageLine = compatibility.policy.publicPackageVersion;

function assertCommonMetadata(html, path, lang) {
  const routePath = `/${path.replace(/\\/g, '/').replace(/index\.html$/, '')}`;
  const localizedPath = routePath.replace(new RegExp(`^/${lang}(?=/|$)`), '') || '/';
  const canonical = new URL(withBasePath(routePath), expectedSite).toString();
  const alternateId = new URL(withBasePath(`/id${localizedPath}`), expectedSite).toString();
  const alternateEn = new URL(withBasePath(`/en${localizedPath}`), expectedSite).toString();
  assert.match(html, /<meta name="description" content="[^"]+"/i, `${path}: description`);
  assert.doesNotMatch(html, /https:\/\/example\.com\/?/, `${path}: placeholder site URL`);
  assert.match(html, new RegExp(`<link rel="canonical" href="${escapeRegExp(canonical)}">`), `${path}: canonical URL`);
  assert.match(html, new RegExp(`<link rel="alternate" hreflang="id" href="${escapeRegExp(alternateId)}">`), `${path}: Indonesian alternate`);
  assert.match(html, new RegExp(`<link rel="alternate" hreflang="en" href="${escapeRegExp(alternateEn)}">`), `${path}: English alternate`);
  assert.match(html, new RegExp(`<link rel="alternate" hreflang="x-default" href="${escapeRegExp(new URL(withBasePath('/'), expectedSite).toString())}">`), `${path}: x-default alternate`);
  assert.match(html, /<meta property="og:type" content="website"/i, `${path}: og:type`);
  assert.match(html, /<meta name="twitter:card" content="summary"/i, `${path}: twitter card`);
  assert.match(html, new RegExp(`<meta property="og:locale" content="${lang === 'id' ? 'id_ID' : 'en_US'}"`), `${path}: locale`);
  assert.match(html, new RegExp(`<link rel="icon" href="${escapeRegExp(withBasePath('/favicon.svg'))}" type="image/svg\\+xml">`), `${path}: favicon`);
  assert.match(html, new RegExp(`<link rel="apple-touch-icon" sizes="180x180" href="${escapeRegExp(withBasePath('/apple-touch-icon.png'))}">`), `${path}: touch icon`);
}

function assertAccessibleShell(html, path, lang) {
  assert.match(html, /<a class="skip-link" href="#main-content">/, `${path}: skip link`);
  assert.match(html, /<main id="main-content"/, `${path}: main landmark`);
  assert.match(html, /<nav[^>]+aria-label="[^"]+"/, `${path}: labelled navigation landmark`);
  assert.match(html, /<footer class="site-footer">/, `${path}: footer landmark`);
  assert.match(
    html,
    new RegExp(`<nav class="lang-switcher"[^>]*>[\\s\\S]*<a href="${escapeRegExp(withBasePath(`/${lang}/`))}[^\"]*" aria-current="page">\\s*${lang === 'id' ? 'ID' : 'EN'}\\s*<\\/a>`),
    `${path}: active page language`
  );
}

function assertMarkdownSurface(html, path) {
  assert.equal(count(html, 'data-relgeo-kind="highlight"'), 1, `${path}: one rg surface`);
  assert.equal(count(html, 'data-relgeo-fence="rg"'), 1, `${path}: rg fence marker`);
  assert.match(html, /class="language-rg relgeo-hl__code"/, `${path}: rg code element`);
  assert.match(html, /relgeo-hl__token--/, `${path}: semantic tokens`);
  assert.match(html, new RegExp(`data-relgeo-dsl-version="${expectedDslVersion}"`), `${path}: DSL provenance`);
  assert.match(html, new RegExp(`data-relgeo-package-line="${expectedPackageLine}"`), `${path}: package-line provenance`);
  assert.match(html, /data-relgeo-plugin="remark-relgeo-hl"/, `${path}: highlighter provenance`);
  assert.doesNotMatch(html, /<pre>\s*<pre[^>]+data-relgeo-kind="highlight"/, `${path}: highlight must not be nested under pre`);
  assert.match(html, /<pre[^>]+data-relgeo-kind="highlight"[^>]+tabindex="0"[^>]+role="region"[^>]+aria-label="Scrollable code example"/, `${path}: highlight keyboard scroll semantics`);

  assert.equal(count(html, 'data-relgeo-kind="preview"'), 1, `${path}: one relgeo surface`);
  assert.equal(count(html, 'data-relgeo-fence="relgeo"'), 1, `${path}: relgeo fence marker`);
  assert.match(html, /class="relgeo-preview__canvas"/, `${path}: preview canvas`);
  assert.match(html, /class="relgeo-preview__image"/, `${path}: preview image`);
  assert.match(html, /<(?:div|figure)[^>]+class="relgeo-preview__canvas"/, `${path}: preview wrapper`);
  assert.match(html, /alt="Rendered RelGeo preview"/, `${path}: preview image alternative`);
  assert.match(html, /data-relgeo-plugin="remark-relgeo"/, `${path}: preview provenance`);
  assert.doesNotMatch(html, /<pre[^>]*>\s*<(?:div|figure) class="relgeo-preview__canvas"/, `${path}: preview wrapper must not be nested under pre`);
  assert.doesNotMatch(html, /language-relgeo|relgeo-preview__code/, `${path}: preview must not expose source code`);
}

function assertGettingStarted(html, path, lang) {
  assertCommonMetadata(html, path, lang);
  assert.match(html, /pnpm --dir \.\.\/playground dev/, `${path}: Playground launch command`);
  assert.match(html, /status.*READY|READY.*status/i, `${path}: ready-state onboarding`);
  assert.match(html, /Inspector/, `${path}: inspection onboarding`);
  assert.match(html, /data-relgeo-kind="highlight"/, `${path}: rg onboarding surface`);
  assert.match(html, /data-relgeo-kind="preview"/, `${path}: relgeo onboarding surface`);
  assert.match(html, /playground/i, `${path}: Playground route`);
}

function assertDocsSearch(html, path, lang) {
  assert.match(html, /data-docs-search/, `${path}: deterministic search surface`);
  assert.match(html, /role="search"/, `${path}: search landmark`);
  assert.match(html, new RegExp(`<label for="docs-search-input-${lang}">`), `${path}: search input label`);
  assert.match(html, new RegExp(`<input[^>]+id="docs-search-input-${lang}"[^>]+data-docs-search-input`), `${path}: search input`);
  assert.match(html, /<p class="docs-search-status"[^>]*aria-live="polite"/, `${path}: live search status`);
  assert.match(html, /data-docs-search-empty/, `${path}: no-result affordance`);
  assert.match(html, /data-search-item/, `${path}: indexed topics`);
  assert.match(html, /No topics match this search|Tidak ada topik yang cocok/, `${path}: localized no-result copy`);
  assert.match(html, /addEventListener\('input', update\)/, `${path}: live filtering handler`);
  assert.match(html, /toggleAttribute\('hidden', !matches\)/, `${path}: filtered item state`);
  assert.match(html, /toggleAttribute\('hidden', visible !== 0\)/, `${path}: no-result state update`);
}

function assertEnglishMirrorDisclosure(html, path) {
  assert.match(html, /data-language-spec-status="english-mirror"/, `${path}: English mirror disclosure`);
  assert.match(html, /data-language-spec-translation="not-available"/, `${path}: English translation status`);
  assert.match(html, /English presentation status/, `${path}: English status heading`);
  assert.match(html, /Indonesian language spec/, `${path}: normative-language link`);
  assert.match(html, /full English normative parity is not claimed/i, `${path}: no full English parity claim`);
}

function assertActiveNav(html, path, href) {
  const basedHref = withBasePath(href);
  assert.ok(html.includes(`<a href="${basedHref}" aria-current="page">`), `${path}: active navigation for ${basedHref}`);
}

function assertLocalizedTitle(html, path, title) {
  assert.ok(html.includes(title), `${path}: localized title "${title}"`);
}

async function listFiles(directory, extension) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(entryPath, extension)));
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      files.push(entryPath);
    }
  }

  return files;
}

for (const lang of ['id', 'en']) {
  const landingPath = `${lang}/index.html`;
  const landing = await readPage(landingPath);
  assertCommonMetadata(landing, landingPath, lang);
  assertAccessibleShell(landing, landingPath, lang);
  assert.match(landing, /<source srcset="\/images\/relgeo-hero-v2\.webp" type="image\/webp">/, `${landingPath}: optimized hero artwork`);
  assert.match(landing, /src="\/images\/relgeo-hero-v2\.png"/, `${landingPath}: static hero artwork`);
  assert.doesNotMatch(landing, /data-landing-story-viewer|data-steps=|landing-source-code/, `${landingPath}: landing must not embed interactive demo`);

  const markdownPath = `${lang}/docs/markdown-surfaces/index.html`;
  const markdown = await readPage(markdownPath);
  assertCommonMetadata(markdown, markdownPath, lang);
  assertMarkdownSurface(markdown, markdownPath);

  const gettingStartedPath = `${lang}/docs/getting-started/index.html`;
  const gettingStarted = await readPage(gettingStartedPath);
  assertGettingStarted(gettingStarted, gettingStartedPath, lang);

  const docsIndexPath = `${lang}/docs/index.html`;
  assertDocsSearch(await readPage(docsIndexPath), docsIndexPath, lang);

  for (const absolutePath of await listFiles(join(dist, lang), '.html')) {
    const outputPath = relative(dist, absolutePath).replace(/\\/g, '/');
    assertCommonMetadata(await readFile(absolutePath, 'utf8'), outputPath, lang);
  }
}

for (const lang of ['id', 'en']) {
  for (const slug of [
    'getting-started',
    'current-capabilities',
    'markdown-surfaces',
    'cli',
    'playground',
    'desktop-app',
    'language-status',
  ]) {
    await readPage(`${lang}/docs/${slug}/index.html`);
  }
}

assertEnglishMirrorDisclosure(await readPage('en/docs/language-spec/index.html'), 'en/docs/language-spec/index.html');
assertEnglishMirrorDisclosure(
  await readPage('en/docs/language-spec/core/01-overview/index.html'),
  'en/docs/language-spec/core/01-overview/index.html'
);
for (const pagePath of await listFiles(join(dist, 'en/docs/language-spec'), '.html')) {
  assertEnglishMirrorDisclosure(await readFile(pagePath, 'utf8'), pagePath);
}

const navigationChecks = [
  ['en/why-relgeo/index.html', '/en/why-relgeo/'],
  ['id/why-relgeo/index.html', '/id/why-relgeo/'],
  ['en/docs/index.html', '/en/docs/'],
  ['id/docs/index.html', '/id/docs/'],
  ['en/docs/language-spec/index.html', '/en/docs/language-spec/'],
  ['id/docs/language-spec/index.html', '/id/docs/language-spec/'],
  ['en/current-capabilities/index.html', '/en/current-capabilities/'],
  ['id/current-capabilities/index.html', '/id/current-capabilities/'],
];

for (const [path, href] of navigationChecks) {
  const html = await readPage(path);
  assertAccessibleShell(html, path, path.startsWith('id/') ? 'id' : 'en');
  assertActiveNav(html, path, href);
}

const IndonesianTitleChecks = [
  ['id/current-capabilities/index.html', 'Kapabilitas Saat Ini'],
  ['id/ecosystem-status/index.html', 'Status Ekosistem'],
  ['id/use-cases/index.html', 'Contoh Penggunaan'],
  ['id/why-relgeo/index.html', 'Mengapa RelGeo'],
  ['id/docs/current-capabilities/index.html', 'Kapabilitas Saat Ini'],
  ['id/docs/desktop-app/index.html', 'Aplikasi Desktop'],
  ['id/docs/getting-started/index.html', 'Mulai'],
  ['id/docs/language-status/index.html', 'Status Bahasa'],
  ['id/docs/markdown-surfaces/index.html', 'Surface Markdown'],
];

for (const [path, title] of IndonesianTitleChecks) {
  assertLocalizedTitle(await readPage(path), path, title);
}

for (const path of [
  'en/index.html',
  'id/index.html',
  'en/docs/index.html',
  'id/docs/index.html',
  'en/docs/language-spec/index.html',
  'id/docs/language-spec/index.html',
  'en/why-relgeo/index.html',
  'id/why-relgeo/index.html',
]) {
  await readPage(path);
}

const gateway = await readPage('index.html');
assert.match(gateway, /<meta name="robots" content="noindex,follow"/, 'root gateway: noindex');

const sitemap = await readPage('sitemap.xml');
assert.doesNotMatch(sitemap, /https:\/\/example\.com\/?/, 'sitemap: placeholder site URL');
assert.match(sitemap, new RegExp(escapeRegExp(new URL(withBasePath('/en/'), expectedSite).toString())), 'sitemap: English URLs');
assert.match(sitemap, new RegExp(escapeRegExp(new URL(withBasePath('/id/'), expectedSite).toString())), 'sitemap: Indonesian URLs');

const stylesheetPaths = await listFiles(join(dist, '_astro'), '.css');
assert.ok(stylesheetPaths.length > 0, 'built output: stylesheet assets');
const stylesheets = await Promise.all(stylesheetPaths.map((path) => readFile(path, 'utf8')));
const styles = stylesheets.join('\n');
assert.match(styles, /:focus-visible/, 'built styles: visible focus treatment');
assert.match(styles, /prefers-reduced-motion:\s*reduce/, 'built styles: reduced-motion treatment');
assert.match(styles, /@media\s*\(max-width:\s*640px\)/, 'built styles: narrow viewport breakpoint');
assert.match(styles, /@media\s*\(max-width:\s*899px\)/, 'built styles: tablet viewport breakpoint');
assert.match(styles, /@media\s*\(min-width:\s*900px\)/, 'built styles: wide viewport breakpoint');
assert.match(styles, /\.nav[^{}]*\{[\s\S]*?overflow-x:\s*auto/, 'built styles: narrow navigation remains scrollable');
assert.match(styles, /\.article[^{}]*\{[\s\S]*?min-width:\s*0/, 'built styles: article column can shrink without page overflow');

for (const htmlPath of await listFiles(dist, '.html')) {
  const html = await readFile(htmlPath, 'utf8');
  assert.doesNotMatch(html, /data-relgeo-kind="preview-error"/, `${htmlPath}: preview error`);
  assert.doesNotMatch(html, /Preview unavailable\./, `${htmlPath}: unavailable preview`);
}

console.log('Docs-site built-output assertions passed.');
