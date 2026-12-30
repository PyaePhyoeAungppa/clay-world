import * as esbuild from 'esbuild';
import fs from 'fs';

const r = await esbuild.build({
  entryPoints: ['src/main.jsx'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' },
  logLevel: 'warning',
});

const html = fs.readFileSync('src/page.html', 'utf8') + '<script>' + r.outputFiles[0].text.replace(/<\/script/g, '<\\/script') + '</script>\n';
fs.writeFileSync('clay-skate.html', html);

// Also build static deployment folder `public/` (for Vercel & static hosts)
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/index.html', html);
if (fs.existsSync('assets')) {
  fs.cpSync('assets', 'public/assets', { recursive: true, force: true });
}
