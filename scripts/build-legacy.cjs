/**
 * SYSTEM PRO â€” GÃ©nÃ¨re les pages "legacy" compatibles anciens WebView Android
 * (terminaux POS Android 8.x, "V2", etc.).
 *
 * Usage : cd scripts && npm install && node build-legacy.cjs
 * Sorties : index-legacy.html, client-legacy.html, admin-legacy.html, legacy/*.js
 * Les pages d'origine ne sont jamais modifiÃ©es.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'legacy');
const TARGET = ['chrome55'];
const SUPABASE_NEEDLE = 'const createClient = await loadSupabaseCreateClient();';

fs.mkdirSync(outDir, { recursive: true });

// Génère aussi le bundle local ESM du SDK Supabase pour éviter toute dépendance au CDN esm.sh
esbuild.buildSync({
  stdin: {
    contents: 'export { createClient } from "@supabase/supabase-js";',
    resolveDir: __dirname,
    loader: 'js'
  },
  bundle: true,
  format: 'esm',
  minify: true,
  target: ['chrome65'],
  outfile: path.join(root, 'js', 'supabase-sdk.mjs')
});
console.log('OK js/supabase-sdk.mjs (SDK Supabase local)');

const legacySupabasePlugin = {
  name: 'legacy-supabase',
  setup(build) {
    build.onLoad({ filter: /supabase-client\.js$/ }, (args) => {
      let src = fs.readFileSync(args.path, 'utf8');
      if (!src.includes(SUPABASE_NEEDLE)) {
        throw new Error('supabase-client.js: import dynamique esm.sh introuvable (build legacy Ã  adapter).');
      }
      src = 'import { createClient as __legacyCreateClient } from "@supabase/supabase-js";\n' +
        src.replace(SUPABASE_NEEDLE, 'const createClient = __legacyCreateClient;');
      return { contents: src, loader: 'js', resolveDir: path.dirname(args.path) };
    });
  }
};

function assertLegacySyntax(label, code) {
  if (/\?\.[^\d]|[^?]\?\?[^?=]/.test(code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""'))) {
    throw new Error(label + ' contient encore ?. ou ??');
  }
  new vm.Script(code, { filename: label });
}

function transformClassic(label, code) {
  const out = esbuild.transformSync(code, { target: TARGET, loader: 'js', charset: 'utf8' }).code;
  assertLegacySyntax(label, out);
  return out;
}

// Scripts classiques externes
const polyfills = fs.readFileSync(path.join(__dirname, 'legacy-polyfills.js'), 'utf8');
fs.writeFileSync(path.join(outDir, 'polyfills.js'), polyfills);
['offline-db', 'pwa-actions'].forEach((name) => {
  const code = fs.readFileSync(path.join(root, 'js', name + '.js'), 'utf8');
  fs.writeFileSync(path.join(outDir, name + '.js'), transformClassic('legacy/' + name + '.js', code));
});

async function buildPage(name) {
  let html = fs.readFileSync(path.join(root, name + '.html'), 'utf8');
  const nl = html.includes('\r\n') ? '\r\n' : '\n';

  if (!html.includes('<!--SP-COMPAT-->')) throw new Error(name + '.html : marqueur <!--SP-COMPAT--> absent');
  html = html.replace('<!--SP-COMPAT-->', '<script src="./legacy/polyfills.js"></script>' + nl + '<!--SP-COMPAT-->');
  html = html.replace(/<script src="\.\/js\/(offline-db|pwa-actions)\.js"><\/script>/g, '<script src="./legacy/$1.js"></script>');

  const pieces = [];
  const re = /<script(\s+type="module")?>([\s\S]*?)<\/script>/g;
  let m;
  let last = 0;
  let out = '';
  let moduleCount = 0;
  while ((m = re.exec(html)) !== null) {
    out += html.slice(last, m.index);
    last = m.index + m[0].length;
    const isModule = Boolean(m[1]);
    const body = m[2];
    if (!body.trim()) { out += m[0]; continue; }
    if (isModule) {
      moduleCount += 1;
      const entry = path.join(root, '.legacy-entry-' + name + '.js');
      fs.writeFileSync(entry, body);
      try {
        const res = await esbuild.build({
          entryPoints: [entry],
          bundle: true,
          format: 'iife',
          target: TARGET,
          minify: true,
          charset: 'utf8',
          write: false,
          nodePaths: [path.join(__dirname, 'node_modules')],
          plugins: [legacySupabasePlugin],
          logLevel: 'warning'
        });
        const code = res.outputFiles[0].text;
        assertLegacySyntax('legacy/' + name + '.module.js', code);
        fs.writeFileSync(path.join(outDir, name + '.module.js'), code);
      } finally {
        if (fs.existsSync(entry)) fs.unlinkSync(entry);
      }
      out += '<script src="./legacy/' + name + '.module.js"></script>';
    } else {
      out += '<script>' + transformClassic(name + '.html inline', body) + '</script>';
    }
  }
  out += html.slice(last);
  fs.writeFileSync(path.join(root, name + '-legacy.html'), out);
  console.log('OK ' + name + '-legacy.html (' + moduleCount + ' module regroupé)');
}

(async () => {
  for (const name of ['index', 'client', 'admin']) {
    await buildPage(name);
  }
  console.log('Build legacy terminé.');
})().catch((err) => {
  console.error('ECHEC build legacy :', err.message || err);
  process.exit(1);
});
