import fs from 'node:fs/promises'
import path from 'node:path'

for (const dir of ['src', 'test', 'scripts', 'examples', '.github']) {
  for (const file of await fs.readdir(dir, { recursive: true })) {
    if (/\.(?:js|cjs|mjs|sh)$/.test(file)) throw Error('Expected TypeScript source: ' + file)
    if (!/\.(?:ts|js|html|css|json|ya?ml)$/.test(file)) continue
    const text = await fs.readFile(path.join(dir, file), 'utf8')
    if (/\p{Script=Han}/u.test(text)) throw Error('Use English in ' + file)
  }
}
for (const file of [
  'README.md',
  'README.zh-CN.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
]) {
  const text = await fs.readFile(file, 'utf8')
  for (const [, link] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    if (!link.includes('://')) await fs.access(link)
  }
}
