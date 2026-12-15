'use strict'
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const forbidden = /(?:SMART_AUTOMATION_API_KEY|APIFY_TOKEN|SERPER_API_KEY|WA_TOKEN|META_TOKEN|GOOGLE_KEY)\s*=\s*[^\s<][^\s]*/i
const ignored = new Set(['.git', 'node_modules'])
let found = []
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(ent.name)) continue
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(full)
    else if (/\.(js|mjs|cjs|json|md|yml|yaml|env)$/i.test(ent.name)) {
      const text = fs.readFileSync(full, 'utf8')
      if (forbidden.test(text)) found.push(path.relative(root, full))
    }
  }
}
walk(root)
if (found.length) {
  console.error('Possível segredo encontrado em:', found.join(', '))
  process.exit(1)
}
console.log('Secret scan passed.')
