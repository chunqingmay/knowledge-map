import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { prepareDesktop } from './desktop.mjs'

const execute = promisify(execFile)
const project = fileURLToPath(new URL('.', import.meta.url))
const releaseRoot = join(project, 'release')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
const releaseName = `知野学习版-Windows-x64-${stamp}`
const release = join(releaseRoot, releaseName)
const archive = `${release}.zip`

// A new directory contains only application files, never the developer's .local profile.
await mkdir(release, { recursive: false }).catch(async (error) => {
  if (error.code !== 'ENOENT') throw error
  await mkdir(releaseRoot, { recursive: true })
  await mkdir(release)
})
const executable = await prepareDesktop(project, release)
await rename(executable, join(release, '知野学习版.exe'))

// The ZIP has its executable at the top level; keep its data inside the same folder.
const mainFile = join(release, 'resources', 'app', 'desktop', 'main.cjs')
const source = await readFile(mainFile, 'utf8')
const original = "path.resolve(path.dirname(process.execPath), '..', '.local', 'desktop')"
if (source.split(original).length !== 2) throw new Error('无法定位便携版数据目录，请检查桌面入口。')
await writeFile(mainFile, source.replace(original,
  "path.resolve(path.dirname(process.execPath), '.local', 'desktop')"), 'utf8')

await writeFile(join(release, '使用说明.txt'), '\uFEFF' + [
  '知野学习版 · Windows 便携版（64 位）',
  '',
  '1. 先将整个 ZIP 解压到普通文件夹，例如桌面或文档目录。',
  '2. 双击“知野学习版.exe”即可使用，无需安装 Node.js、Python 或 Docker。',
  '3. 请保留整个文件夹，不要单独移动 EXE，也不要直接在压缩包内运行。',
  '',
  '地图、教材、学习记录和设置会自动保存在软件文件夹中的 .local\\desktop。',
  '移动或备份时，请复制整个软件文件夹。更新前请先导出地图备份。',
  '此分发包不包含作者的地图、学习记录或 API Key。',
  '',
  'Markdown 目录转换、地图编辑、JSON 导入导出、查看学习记录、打开已导出的教材，',
  '以及已保存的自学指南均可离线阅读。',
  'AI 绘图和首次生成自学指南需要联网，并在顶部“API 设置”填写自己的 DeepSeek API Key。',
  '密钥由当前 Windows 用户凭据加密，换电脑或换用户后请重新填写。',
  '',
  '适用于支持本版本 Electron 的 64 位 Windows 10 / 11。',
  '运行环境与第三方组件的许可文件随软件提供。',
  '',
].join('\r\n'), 'utf8')

// Explicit UTF-8 filename encoding preserves Chinese names in Windows Explorer.
await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
  '[System.IO.Compression.ZipFile]::CreateFromDirectory(' +
  '$env:ZHIYE_PACKAGE_ROOT, $env:ZHIYE_PACKAGE_ZIP, ' +
  '[System.IO.Compression.CompressionLevel]::Optimal, $true, [System.Text.Encoding]::UTF8)'],
{ maxBuffer: 1024 * 1024, env: { ...process.env, ZHIYE_PACKAGE_ROOT: release, ZHIYE_PACKAGE_ZIP: archive } })
const { size } = await stat(archive)
const keepFolder = process.argv.includes('--keep-folder')
if (!keepFolder) await rm(release, { recursive: true, force: true })
console.log(JSON.stringify({ archive, ...(keepFolder ? { folder: release } : {}), bytes: size }, null, 2))
