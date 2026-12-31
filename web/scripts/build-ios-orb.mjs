/**
 * The iPhone app's copy of the agent's orb: ios/App/Resources/AgentOrb.html,
 * built from src/components/agent-orb/ni-orb.ts so the drawing has one source.
 * Run it from web/ after changing the drawing: `node scripts/build-ios-orb.mjs`.
 * agent-orb.test.tsx fails while the two disagree.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(web, 'src/components/agent-orb/ni-orb.ts')
const page = join(web, '../ios/App/Resources/AgentOrb.html')

const { outputFiles } = await build({
  stdin: {
    // The canvas fills the page: the orb plus the light around it (PAD).
    contents: `
      import { Orb, PAD, saver } from ${JSON.stringify(source)}
      const canvas = document.querySelector('canvas')
      const fit = () => Math.max(8, Math.min(innerWidth, innerHeight) / PAD)
      let orb = null
      window.setOrb = ({ state, dark, paused, reduceMotion, eyes, look, saver: saving }) => {
        saver(!!saving)
        if (!orb) orb = new Orb(canvas, { size: fit(), state, dark, still: !!reduceMotion, watched: !paused, eyes: eyes ?? null, look })
        else {
          if (orb.still !== !!reduceMotion) { orb.still = !!reduceMotion; orb.wake() }
          orb.state = state
          if (orb.dark !== !!dark) orb.dark = dark
          orb.eyes = eyes ?? null
          orb.look = look
          if (orb.watched !== !paused) orb.watched = !paused
        }
        if (paused) orb.pose()
      }
      addEventListener('resize', () => { if (orb) { orb.size = fit(); if (!orb.watched) orb.pose() } })
    `,
    resolveDir: web,
    loader: 'js',
  },
  alias: { '@': join(web, 'src') },
  bundle: true,
  minifyWhitespace: true,
  format: 'iife',
  target: 'safari16',
  write: false,
})

const hash = createHash('sha256').update(readFileSync(source)).digest('hex')
writeFileSync(
  page,
  `<!doctype html>
<!-- Built by web/scripts/build-ios-orb.mjs, never edited by hand. ni-orb.ts ${hash} -->
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}body{display:grid;place-items:center}canvas{margin:0!important}</style></head>
<body><canvas></canvas><script>${outputFiles[0].text.replaceAll('</script', '<\\/script')}</script></body></html>
`,
)
console.log(`wrote ${page}`)
