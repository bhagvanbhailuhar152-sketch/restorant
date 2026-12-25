const fs = require('node:fs');
const path = require('node:path');

function buildReviewRedirectHtml(fallbackPrefix = './') {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Gusto · Google Review</title>
    <script>
      (function () {
        var p = window.location.pathname.replace(/\\/review(?:\\.html|\\/index\\.html|\\/)?$/i, '');
        var target = (p || '') + '/' + (window.location.search || '') + '#/review';
        window.location.replace(target);
      })();
    </script>
    <noscript>
      <meta http-equiv="refresh" content="0;url=${fallbackPrefix}#/review" />
    </noscript>
  </head>
  <body>
    <p>Opening Google Review page... <a href="${fallbackPrefix}#/review">Continue</a></p>
  </body>
</html>
`;
}

function buildSpa404Html() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Gusto · Smart QR Restaurant</title>
    <script>
      (function () {
        var hit = window.location.pathname.match(/^(.*?)(\\/(?:review(?:\\/[^/]+)?|table\\/[^/]+|kitchen|owner))\\/?$/i);
        if (hit) {
          var base = hit[1] || '';
          var route = hit[2];
          window.location.replace(base + '/' + (window.location.search || '') + '#' + route);
        }
      })();
    </script>
  </head>
  <body>
    <p>Redirecting... <a href="./">Return to Gusto Smart QR</a></p>
  </body>
</html>
`;
}

function writeSpaFallbacks(targetDir) {
  const absDir = path.resolve(targetDir);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Target directory does not exist: ${absDir}`);
  }
  const reviewDir = path.join(absDir, 'review');
  fs.mkdirSync(reviewDir, { recursive: true });
  fs.writeFileSync(path.join(reviewDir, 'index.html'), buildReviewRedirectHtml('../'), 'utf8');
  fs.writeFileSync(path.join(absDir, 'review.html'), buildReviewRedirectHtml('./'), 'utf8');
  fs.writeFileSync(path.join(absDir, '404.html'), buildSpa404Html(), 'utf8');
}

if (require.main === module) {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('Usage: node scripts/write-spa-fallbacks.js <dir> [dir2...]');
    process.exit(1);
  }
  for (const d of dirs) {
    writeSpaFallbacks(d);
    console.log(`Wrote GitHub Pages SPA fallbacks (review/index.html, review.html, 404.html) in ${d}`);
  }
}

module.exports = { writeSpaFallbacks };
