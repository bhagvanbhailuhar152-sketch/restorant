const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { writeSpaFallbacks } = require('./write-spa-fallbacks');

const rootDir = path.join(__dirname, '..');
const docsDir = path.join(rootDir, 'docs');

execSync('npx vite build --base=./ --outDir ../docs', {
  cwd: rootDir,
  stdio: 'inherit',
});

const docsHtmlPath = path.join(docsDir, 'index.html');
const docsHtml = fs.readFileSync(docsHtmlPath, 'utf8');

// Also write root index.html referencing ./docs/assets/ so GitHub Pages on main/(root) works immediately
const rootHtml = docsHtml.replace(/(\.\/assets\/)/g, './docs/assets/');
fs.writeFileSync(path.join(rootDir, 'index.html'), rootHtml, 'utf8');

// Copy PWA assets (manifest, service worker, icons, logo) to root for root GitHub Pages compatibility
for (const file of ['manifest.webmanifest', 'sw.js', 'logo.jpg']) {
  const srcFile = path.join(docsDir, file);
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(rootDir, file));
  }
}
const docsIconsDir = path.join(docsDir, 'icons');
if (fs.existsSync(docsIconsDir)) {
  fs.cpSync(docsIconsDir, path.join(rootDir, 'icons'), { recursive: true, force: true });
}

// Ensure /review, /review.html, and deep links like /review/T05 work permanently on GitHub Pages
writeSpaFallbacks(docsDir);
writeSpaFallbacks(rootDir);
console.log('Synced root index.html & SPA review fallbacks for GitHub Pages compatibility.');
