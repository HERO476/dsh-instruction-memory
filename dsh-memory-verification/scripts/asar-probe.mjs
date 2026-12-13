/**
 * One-off probe: list files inside the desktop app.asar whose path matches a
 * needle, and optionally print one of them. Built on the same minimal asar
 * reader section-order-test.mjs uses (16-byte pickle framing + JSON directory).
 *
 *   node asar-probe.mjs <needle> [print <relativePath>]
 */
import { readFileSync, existsSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const CANDIDATES = []
const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
const programs = join(local, 'Programs')
for (const name of ['DeepSeek Harness', 'DeepSeek Harness Uncensored']) {
  CANDIDATES.push(join(programs, name, 'resources', 'app.asar'))
}

function readHeader(archivePath) {
  const archive = readFileSync(archivePath)
  const headerPickleSize = archive.readUInt32LE(4)
  const stringLength = archive.readUInt32LE(12)
  const directory = JSON.parse(archive.subarray(16, 16 + stringLength).toString('utf8'))
  return { archive, headerPickleSize, directory }
}

function readFromAsar(archivePath, relativePath) {
  const { archive, headerPickleSize, directory } = readHeader(archivePath)
  const parts = relativePath.split('/').filter((part) => part !== '')
  let node = directory
  for (const part of parts) {
    node = node.files?.[part]
    if (node === undefined) return null
  }
  if (node.files !== undefined) return null
  const offset = Number(node.offset)
  const size = Number(node.size)
  const start = 8 + headerPickleSize + offset
  return archive.subarray(start, start + size).toString('utf8')
}

function walk(directory, prefix, needle, out) {
  for (const [name, node] of Object.entries(directory.files ?? {})) {
    const path = prefix === '' ? name : prefix + '/' + name
    if (node.files !== undefined) walk(node, path, needle, out)
    else if (path.includes(needle)) out.push(path)
  }
}

const archive = CANDIDATES.find((path) => existsSync(path))
if (archive === undefined) {
  console.log('no asar found')
  process.exit(1)
}
console.log('archive: ' + archive)
const needle = process.argv[2] ?? 'dsh-host-webserver'
const listing = []
const { directory } = readHeader(archive)
walk(directory, '', needle, listing)
for (const path of listing.slice(0, 60)) console.log(path)
console.log('total matches: ' + listing.length)

if (process.argv[3] === 'print') {
  const target = process.argv[4]
  const text = readFromAsar(archive, target)
  if (text === null) {
    console.log('NOT FOUND: ' + target)
  } else {
    console.log('--- ' + target + ' (' + text.length + ' chars) ---')
    console.log(text)
  }
}
