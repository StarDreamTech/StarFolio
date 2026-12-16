import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
for (const asset of ['index.html', 'logo.png', 'app.css']) {
  await copyFile('ui/' + asset, 'dist/' + asset)
}
await build({
  entryPoints: ['ui/app.jsx'],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  target: ['safari15', 'chrome100', 'firefox100'],
  outfile: 'dist/app.js'
})
