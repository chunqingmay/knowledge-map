import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareDesktop } from './desktop.mjs'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))
const browserMode = process.argv.includes('--browser')
const dataDirectory = fileURLToPath(new URL(browserMode ? '.local/browser/' : '.local/desktop/', import.meta.url))

if (browserMode && process.platform === 'win32') {
  // A Windows named pipe is released by the OS if the owning process exits unexpectedly.
  const profile = createHash('sha256').update(dataDirectory.toLowerCase()).digest('hex').slice(0, 24)
  const lease = createServer((connection) => connection.destroy())
  lease.listen(`\\\\.\\pipe\\zhiye-learning-${profile}`)
  try {
    await once(lease, 'listening')
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    throw new Error('知野学习浏览器版已在运行，请使用已启动版本的地址。')
  }
  lease.unref()
}

await mkdir(dataDirectory, { recursive: true })

if (browserMode) {
  const require = createRequire(join(projectRoot, 'package.json'))
  const { createApplication } = require('./server/application.cjs')
  const { server } = createApplication({ dataFile: join(dataDirectory, 'data.json') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  console.log(`知野学习版：http://127.0.0.1:${server.address().port}`)
} else {
  const executable = await prepareDesktop(projectRoot, fileURLToPath(new URL('.desktop/', import.meta.url)))
  const child = spawn(executable, [`--test-data-dir=${dataDirectory}`], { stdio: 'inherit' })
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
}
