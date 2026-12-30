import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Copy PWA assets, ONNX models, and ONNX Runtime WASM into dist/
for (const file of ['manifest.json', 'favicon.png', 'anpr-worker.mjs']) {
  const src = path.join(publicDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, file));
  }
}
copyDirRecursive(path.join(publicDir, 'models'), path.join(distDir, 'models'));
copyDirRecursive(path.join(publicDir, 'ort'), path.join(distDir, 'ort'));

// Vercel ignores/strips directories named "node_modules" inside the deploy root.
// Rename dist/assets/node_modules -> dist/assets/vendor_modules and rewrite bundle references.
const assetsNodeModules = path.join(distDir, 'assets', 'node_modules');
const assetsVendorModules = path.join(distDir, 'assets', 'vendor_modules');
if (fs.existsSync(assetsNodeModules)) {
  if (fs.existsSync(assetsVendorModules)) {
    fs.rmSync(assetsVendorModules, { recursive: true, force: true });
  }
  fs.renameSync(assetsNodeModules, assetsVendorModules);

  const webJsDir = path.join(distDir, '_expo', 'static', 'js', 'web');
  let replacedFiles = 0;
  let replacedCount = 0;
  if (fs.existsSync(webJsDir)) {
    for (const file of fs.readdirSync(webJsDir)) {
      if (!file.endsWith('.js')) continue;
      const fullPath = path.join(webJsDir, file);
      const src = fs.readFileSync(fullPath, 'utf8');
      const matches = src.match(/\/assets\/node_modules\//g);
      if (matches && matches.length > 0) {
        fs.writeFileSync(
          fullPath,
          src.replace(/\/assets\/node_modules\//g, '/assets/vendor_modules/'),
          'utf8'
        );
        replacedFiles += 1;
        replacedCount += matches.length;
      }
    }
  }
  console.log(
    `Renamed dist/assets/node_modules -> vendor_modules (${replacedCount} refs in ${replacedFiles} JS files)`
  );
}

// Write Vercel headers & SPA rewrites excluding static binary assets
fs.writeFileSync(
  path.join(distDir, 'vercel.json'),
  JSON.stringify(
    {
      headers: [
        {
          source: '/models/(.*)',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
            },
          ],
        },
        {
          source: '/ort/(.*)',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
            },
          ],
        },
        {
          source: '/ort/(.*)\\.wasm',
          headers: [{ key: 'Content-Type', value: 'application/wasm' }],
        },
        {
          source: '/ort/(.*)\\.mjs',
          headers: [
            {
              key: 'Content-Type',
              value: 'text/javascript; charset=utf-8',
            },
          ],
        },
        {
          source: '/anpr-worker\\.mjs',
          headers: [
            {
              key: 'Content-Type',
              value: 'text/javascript; charset=utf-8',
            },
            {
              key: 'Cache-Control',
              value: 'no-cache, must-revalidate',
            },
          ],
        },
      ],
      rewrites: [
        {
          source:
            '/((?!api/|models/|ort/|_expo/|assets/|anpr-worker\\.mjs|manifest\\.json|favicon\\.ico|favicon\\.png).*)',
          destination: '/index.html',
        },
      ],
    },
    null,
    2
  )
);

// Write Vercel Serverless Function /api/diag (CommonJS) to capture live browser telemetry
const apiDir = path.join(distDir, 'api');
fs.mkdirSync(apiDir, { recursive: true });
fs.writeFileSync(
  path.join(apiDir, 'diag.js'),
  `module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, service: 'anpr-diag' }));
    return;
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  let bodyObj = null;
  try {
    if (req.body && typeof req.body === 'object') {
      bodyObj = req.body;
    } else if (typeof req.body === 'string' && req.body.length > 0) {
      bodyObj = JSON.parse(req.body.slice(0, 32768));
    } else {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 32768) break;
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      bodyObj = raw ? JSON.parse(raw) : {};
    }
  } catch (err) {
    console.warn('[ANPR-DIAG] parse-error', String(err));
    bodyObj = {};
  }

  const sid = String((bodyObj && bodyObj.sid) || 'unknown');
  const level = String((bodyObj && bodyObj.level) || 'info');
  const event = String((bodyObj && bodyObj.event) || 'event');
  const data = (bodyObj && bodyObj.data) || {};
  const ua = String((bodyObj && bodyObj.ua) || req.headers['user-agent'] || '');
  const line = '[ANPR-DIAG] ' + sid + ' ' + event + ' ' + JSON.stringify({ data, ua });
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ ok: true }));
};
`,
  'utf8'
);

// Inject Swedish PWA metadata and dark background into dist/index.html
const indexPath = path.join(distDir, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');

html = html.replace('<html lang="en">', '<html lang="sv">');
html = html.replace(
  /<meta name="viewport"[^>]*>/,
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />'
);

const pwaTags = `
    <meta name="theme-color" content="#090D12" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="ANPR Sverige" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="apple-touch-icon" href="/favicon.png" />`;

if (!html.includes('rel="manifest"')) {
  html = html.replace('</title>', `</title>${pwaTags}`);
}

html = html.replace(
  'height: 100%;\n      }',
  'height: 100%;\n        background-color: #090D12;\n        color: #F1F5F9;\n        overscroll-behavior: none;\n        -webkit-tap-highlight-color: transparent;\n      }'
);
html = html.replace(
  'flex: 1;\n      }',
  'flex: 1;\n        background-color: #090D12;\n      }'
);

fs.writeFileSync(indexPath, html, 'utf8');
console.log(
  'Finalized dist/ with Swedish PWA tags, ONNX models, ORT WASM, and vercel.json'
);
