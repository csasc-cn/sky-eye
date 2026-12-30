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

async function request(path, init = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  })
  if (!response.ok) {
    throw new Error(`${init.method || 'GET'} ${path} failed: HTTP ${response.status}`)
  }
  return response
}

async function main() {
  const releasesResponse = await request(`/repos/${repository}/releases?per_page=100`)
  const releases = await releasesResponse.json()
  const release = releases.find((entry) => entry.tag_name === releaseTag)
  if (!release) {
    throw new Error(`Release ${releaseTag} was not found`)
  }

  const problems = []
  const assets = Array.isArray(release.assets) ? release.assets : []
  if (assets.length === 0) {
    problems.push('release has no uploaded assets')
  }

  for (const asset of assets) {
    if (asset.state !== 'uploaded') {
      problems.push(`${asset.name} is not fully uploaded (state: ${asset.state})`)
    }
    if (!Number.isFinite(asset.size) || asset.size <= 0) {
      problems.push(`${asset.name} is empty`)
    }
  }

  const requireAssets = (label, predicate, minimum = 1) => {
    const matched = assets.filter((asset) => predicate(asset.name)).length
    if (matched < minimum) {
      problems.push(`${label}: expected at least ${minimum}, found ${matched}`)
    }
  }

  requireAssets('Linux deb package', (name) => name.endsWith('.deb'))
  requireAssets('Linux rpm package', (name) => name.endsWith('.rpm'))
  requireAssets('Linux AppImage', (name) => name.endsWith('.AppImage'))
  requireAssets('Windows NSIS installer', (name) => name.endsWith('-setup.exe'))
  requireAssets('Windows MSI installer', (name) => name.endsWith('.msi'))
  requireAssets('macOS disk image', (name) => name.endsWith('.dmg'), 2)

  let manifest = null
  const manifestAsset = assets.find((asset) => asset.name === 'latest.json')
  if (!manifestAsset) {
    problems.push('latest.json is missing')
  } else {
    const manifestResponse = await fetch(manifestAsset.url, {
      headers: { ...headers, Accept: 'application/octet-stream' },
    })
    if (!manifestResponse.ok) {
      throw new Error(`Could not download latest.json: HTTP ${manifestResponse.status}`)
    }
    manifest = await manifestResponse.json()
    const expectedVersion = releaseTag.replace(/^v/, '')
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      problems.push('latest.json is not a JSON object')
      manifest = null
    } else {
      if (manifest.version !== expectedVersion) {
        problems.push(`latest.json version is ${manifest.version}, expected ${expectedVersion}`)
      }
      if (!manifest.platforms || typeof manifest.platforms !== 'object') {
        problems.push('latest.json has no platforms map')
      } else {
        const requiredPlatforms = [
          'linux-x86_64',
          'windows-x86_64',
          'darwin-aarch64',
          'darwin-x86_64',
        ]
        for (const platform of requiredPlatforms) {
          if (!manifest.platforms[platform]) {
            problems.push(`latest.json is missing platform ${platform}`)
          }
        }

        for (const [platform, entry] of Object.entries(manifest.platforms)) {
          if (!entry || typeof entry.signature !== 'string' || !entry.signature.trim()) {
            problems.push(`latest.json platform ${platform} has no signature`)
          }
          if (!entry || typeof entry.url !== 'string' || !entry.url.trim()) {
            problems.push(`latest.json platform ${platform} has no asset URL`)
            continue
          }
          const referencedAsset = assets.find(
            (asset) => asset.url === entry.url || asset.browser_download_url === entry.url,
          )
          if (!referencedAsset) {
            problems.push(`latest.json platform ${platform} points to an unknown asset`)
          } else if (entry.url !== referencedAsset.browser_download_url) {
            problems.push(
              `latest.json platform ${platform} must use the direct download URL ${referencedAsset.browser_download_url}`,
            )
          }
        }
      }
    }
  }

  if (problems.length > 0) {
    console.error(`Release ${releaseTag} is not ready to publish:`)
    for (const problem of problems) {
      console.error(`- ${problem}`)
    }
    process.exit(1)
  }

  const platformCount = Object.keys(manifest?.platforms || {}).length
  console.log(
    `Release ${releaseTag} is ready: ${assets.length} assets, ${platformCount} updater platforms`,
  )
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
