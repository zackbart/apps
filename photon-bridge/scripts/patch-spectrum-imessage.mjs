import { readFile, writeFile } from 'node:fs/promises'

const packageFile = new URL('../node_modules/@spectrum-ts/imessage/dist/index.js', import.meta.url)
const original = '\t\ttitle: input.title,\n'
const patched = '\t\ttitle: input.title.trim() || "Poll",\n'
const source = await readFile(packageFile, 'utf8')

if (source.includes(patched)) process.exit(0)

const matches = source.split(original).length - 1
if (matches !== 1) {
  throw new Error(`Expected one Spectrum poll title assignment, found ${matches}`)
}

await writeFile(packageFile, source.replace(original, patched))
console.log('Patched Spectrum to accept empty iMessage poll titles.')
