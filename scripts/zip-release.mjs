import { spawnSync } from 'node:child_process'
import { readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const release = resolve(root, process.argv[2] ?? 'release-final')
const source = join(release, 'win-unpacked')
const output = join(release, `Codex-Quota-${version}-win-x64.zip`)
const temporary = `${output}.${process.pid}.tmp`

// Pass UTF-8 explicitly so ZIP readers preserve the Chinese executable name.
const zipCommand = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.IO.Compression',
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
  '$source = (Get-Item -LiteralPath $env:QUOTA_ZIP_SOURCE).FullName.TrimEnd([char]92)',
  '$zip = [IO.Compression.ZipFile]::Open($env:QUOTA_ZIP_OUTPUT, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)',
  'try {',
  '  Get-ChildItem -LiteralPath $source -Recurse -Force -File | ForEach-Object {',
  '    $name = $_.FullName.Substring($source.Length + 1).Replace([char]92, [char]47)',
  '    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null',
  '  }',
  '} finally { $zip.Dispose() }',
].join('\n')

try {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', zipCommand], {
    env: { ...process.env, QUOTA_ZIP_SOURCE: source, QUOTA_ZIP_OUTPUT: temporary },
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`ZIP creation exited with code ${result.status}`)
  renameSync(temporary, output)
  console.log(`已生成 ${output}`)
} finally {
  rmSync(temporary, { force: true })
}
