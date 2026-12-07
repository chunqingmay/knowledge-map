import { execFile } from 'node:child_process'
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const projectRoot = fileURLToPath(new URL('.', import.meta.url))
const appEntries = ['desktop', 'public', 'server', 'server.cjs', 'package.json']
const targetExecutableName = '知野.exe'

async function findExecutable(directory) {
  for (const name of [targetExecutableName, 'electron.exe']) {
    const candidate = join(directory, name)
    try {
      const info = await stat(candidate)
      if (info.isFile()) return { directory, executableName: name }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return null
}

/** Resolve Electron runtime from env override, local node_modules, or bundled runtime/. */
export async function resolveElectronRuntime(root = projectRoot) {
  const candidates = [
    process.env.ZHIYE_ELECTRON_RUNTIME ? resolve(process.env.ZHIYE_ELECTRON_RUNTIME) : null,
    join(root, 'node_modules', 'electron', 'dist'),
    join(root, 'runtime'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    const found = await findExecutable(candidate)
    if (found) return found
  }
  throw new Error(
    '找不到独立的桌面 Electron 运行时。请执行 npm install 安装 electron、将运行库放入 runtime/，' +
    '或设置环境变量 ZHIYE_ELECTRON_RUNTIME；也可运行 node start.mjs --browser 启动浏览器版。',
  )
}

/** Assemble a standalone Electron desktop bundle from this project's own runtime and source files. */
export async function prepareDesktop(application = projectRoot, directory) {
  const { directory: bundledRuntime, executableName: sourceExecutableName } = await resolveElectronRuntime(projectRoot)
  const executable = join(directory, targetExecutableName)
  await mkdir(directory, { recursive: true })
  // Match release packaging so child files inherit ordinary integrity even in a Low workspace.
  await execute('icacls.exe', [directory, '/setintegritylevel', '(OI)(CI)Medium'])

  for (const name of await readdir(bundledRuntime)) {
    const isExecutable = name === sourceExecutableName
    if (!isExecutable && name !== 'locales' && !name.startsWith('LICENSE') &&
      !/\.(dll|bin|pak|dat)$/.test(name) && name !== 'vk_swiftshader_icd.json') continue
    const source = join(bundledRuntime, name)
    const target = join(directory, isExecutable ? targetExecutableName : name)
    const sourceInfo = await stat(source)
    const targetInfo = await stat(target).catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!targetInfo || sourceInfo.isDirectory() || sourceInfo.size !== targetInfo.size ||
      Math.abs(sourceInfo.mtimeMs - targetInfo.mtimeMs) > 1) {
      await cp(source, target, { recursive: true, preserveTimestamps: true })
    }
  }

  const appDirectory = join(directory, 'resources', 'app')
  await rm(appDirectory, { recursive: true, force: true })
  await mkdir(appDirectory, { recursive: true })
  await Promise.all(appEntries.map((item) =>
    cp(join(application, item), join(appDirectory, item), { recursive: true }),
  ))

  // Explicit labels also cover executables copied before the directory label was established.
  await execute('icacls.exe', [executable, '/setintegritylevel', 'Medium'])
  await execute('icacls.exe', [join(appDirectory, 'desktop', 'FolderPicker.exe'), '/setintegritylevel', 'Medium'])
  return executable
}
