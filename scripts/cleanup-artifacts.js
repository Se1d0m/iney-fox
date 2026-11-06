// Installer copies belong in the single latest-build release, not Actions storage.
const { execFileSync } = require('node:child_process');
const REPOSITORY = 'Se1d0m/iney-fox';

function cleanup({ repository = REPOSITORY, remove = false, gh = args => execFileSync('gh', args, { encoding: 'utf8' }) } = {}) {
  if (repository !== REPOSITORY) throw new Error('Cleanup is limited to Se1d0m/iney-fox');
  const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repository}/actions/artifacts?per_page=100`]));
  const artifacts = pages.flatMap(p => p.artifacts || []).filter(a => a.name === 'Iney-Setup');
  for (const a of artifacts) if (!Number.isSafeInteger(a.id) || a.id <= 0) throw new Error('Invalid artifact ID');
  const result = { repository, deleted: remove, count: artifacts.length, bytes: artifacts.reduce((n, a) => n + a.size_in_bytes, 0), ids: artifacts.map(a => a.id) };
  if (remove) {
    for (const a of artifacts) gh(['api', '--method', 'DELETE', `repos/${repository}/actions/artifacts/${a.id}`]);
    const after = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repository}/actions/artifacts?per_page=100`]));
    if (after.some(p => p.artifacts?.some(a => a.name === 'Iney-Setup'))) throw new Error('Installer artifacts remain after cleanup');
  }
  return result;
}

if (require.main === module) console.log(JSON.stringify(cleanup({ repository: process.env.GITHUB_REPOSITORY || REPOSITORY, remove: process.argv.includes('--delete') })));
module.exports = { cleanup };
