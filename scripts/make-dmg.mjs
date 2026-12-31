// Creates dist/Agent-Cockpit-<version>.dmg: the app to download, which needs neither Node nor this
// repository. It is universal, so the same file is for Apple silicon and Intel. Run it with
// `npm run dist`, which builds `out` first. It works only on macOS.
import { execFileSync } from 'node:child_process'
import console from 'node:console'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import process from 'node:process'
import { packager } from '@electron/packager'

const NAME = 'Agent Cockpit'
const root = resolve(import.meta.dirname, '..')
const dist = join(root, 'dist')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/**
 * electron-vite bundles into `out` the packages in `devDependencies`; those in `dependencies` are
 * loaded when the app runs, so it needs their folders, and those of the packages they depend on.
 */
const dependencies = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((path) => path.startsWith(join(root, 'node_modules')))
  .map((path) => `/${relative(root, path)}`)
const INCLUDED = ['/out', '/package.json', '/LICENSE', ...dependencies]
/** Also the folders that lead to an entry: without them the packager would not look inside. */
const isIncluded = (path) =>
  path === '' || INCLUDED.some((entry) => path === entry || path.startsWith(`${entry}/`) || entry.startsWith(`${path}/`))

const run = (command, args) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'] })

if (process.platform !== 'darwin') throw new Error('The .dmg can be created only on macOS.')

const [folder] = await packager({
  dir: root,
  out: dist,
  overwrite: true,
  name: NAME,
  platform: 'darwin',
  arch: 'universal',
  appBundleId: 'io.github.andreazerbinati.agent-cockpit',
  appCategoryType: 'public.app-category.developer-tools',
  icon: join(root, 'build', 'icon.icns'),
  asar: true,
  prune: false,
  ignore: (path) => !isIncluded(path)
})
const app = join(folder, `${NAME}.app`)

// Ad hoc: Apple silicon starts only signed code. This is not a Developer ID signature, so macOS asks
// the user to allow the app at the first launch.
run('codesign', ['--force', '--deep', '--sign', '-', app])
run('codesign', ['--verify', '--deep', '--strict', app])

const staging = mkdtempSync(join(tmpdir(), 'agent-cockpit-dmg-'))
const dmg = join(dist, `Agent-Cockpit-${version}.dmg`)
try {
  cpSync(app, join(staging, `${NAME}.app`), { recursive: true, verbatimSymlinks: true })
  symlinkSync('/Applications', join(staging, 'Applications'))
  run('hdiutil', ['create', '-volname', NAME, '-srcfolder', staging, '-format', 'ULFO', '-ov', dmg])
} finally {
  rmSync(staging, { recursive: true, force: true })
}
console.log(`Created ${dmg}`)
