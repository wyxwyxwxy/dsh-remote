/** 把唯一手写源 src/*.js 复制到 lib/；--check 模式只校验一致性。 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const check = process.argv.includes('--check')
const files = ['index.js', 'client.js']

let ok = true
for (const f of files) {
  const src = path.join(root, 'src', f)
  const dst = path.join(root, 'lib', f)
  const content = fs.readFileSync(src, 'utf8')
  if (check) {
    const current = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null
    if (current !== content) {
      console.error(`[build:check] ${f} 与 lib 不一致，请先运行 npm run build`)
      ok = false
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.writeFileSync(dst, content, 'utf8')
    console.log(`[build] ${f} → lib/${f}`)
  }
}
process.exit(ok ? 0 : 1)
