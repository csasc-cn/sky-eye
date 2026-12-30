import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
const repository = process.env.GITHUB_REPOSITORY
const releaseTag = process.env.RELEASE_TAG
const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com'

if (!token || !repository || !releaseTag) {
  console.error('GH_TOKEN, GITHUB_REPOSITORY and RELEASE_TAG are required')
  process.exit(1)
}

const headers = {
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${token}`,
  'X-GitHub-Api-Version': '2022-11-28',
}

async function main() {
  const releaseResponse = await fetch(
    `${apiBase}/repos/${repository}/releases/tags/${releaseTag}`,
    {
      headers,
    },
  )
  if (!releaseResponse.ok) {
    throw new Error(`GET release ${releaseTag} failed: HTTP ${releaseResponse.status}`)
  }
  const release = await releaseResponse.json()
  const assets = Array.isArray(release.assets) ? release.assets : []
  const manifestAsset = assets.find((asset) => asset.name === 'latest.json')
  if (!manifestAsset) {
    throw new Error('latest.json is missing from the release')
  }

  const manifestResponse = await fetch(manifestAsset.url, {
    headers: { ...headers, Accept: 'application/octet-stream' },
  })
  if (!manifestResponse.ok) {
    throw new Error(`Could not download latest.json: HTTP ${manifestResponse.status}`)
  }
  const manifest = await manifestResponse.json()

  const downloadUrls = new Map()
  for (const asset of assets) {
    const match = /\/releases\/assets\/(\d+)$/.exec(asset.url || '')
    if (match) {
      downloadUrls.set(match[1], asset.browser_download_url)
    }
  }

  let rewritten = 0
  for (const [platform, entry] of Object.entries(manifest.platforms || {})) {
    if (!entry || typeof entry.url !== 'string') continue
    const match = /\/releases\/assets\/(\d+)$/.exec(entry.url)
    if (!match) continue
    const directUrl = downloadUrls.get(match[1])
    if (!directUrl) {
      throw new Error(`latest.json platform ${platform} points to unknown asset ${entry.url}`)
    }
    entry.url = directUrl
    rewritten += 1
  }

  if (rewritten === 0) {
    console.log(`latest.json for ${releaseTag} already uses direct download URLs`)
    return
  }

  const directory = mkdtempSync(join(tmpdir(), 'sky-eye-manifest-'))
  const manifestPath = join(directory, 'latest.json')
  try {
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    const upload = spawnSync(
      'gh',
      ['release', 'upload', releaseTag, manifestPath, '--repo', repository, '--clobber'],
      { stdio: 'inherit', env: process.env },
    )
    if (upload.status !== 0) {
      throw new Error(`gh release upload failed with status ${upload.status}`)
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }

  console.log(`Rewrote ${rewritten} updater download URLs in latest.json for ${releaseTag}`)
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
