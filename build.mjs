import * as esbuild from 'esbuild';
import fs from 'fs';
const r = await esbuild.build({ entryPoints: ['src/main.jsx'], bundle: true, minify: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' }, logLevel: 'warning' });
fs.writeFileSync('clay-skate.html', fs.readFileSync('src/page.html', 'utf8') + '<script>' + r.outputFiles[0].text.replace(/<\/script/g, '<\\/script') + '</script>\n');
