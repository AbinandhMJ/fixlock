'use strict';
// What happens when `fixlock check` itself can't run (a broken registry, a missing base branch…).
// Default: the check fails (exit 2), so a broken setup never lets a change through unseen.
// `"onError": "allow"` in .fixlock/config.json lets the PR pass with a warning instead.
const g = require('./git');
const gitlab = require('./gitlab');
const bitbucket = require('./bitbucket');

/**
 * Does the team let a check that crashed pass? Read from the base branch only, so a pull request can't turn
 * it on and then break the check on purpose. Anything unreadable means no (fail closed).
 */
function onErrorAllows(args = {}) {
  try {
    const host = gitlab.context() ? gitlab : bitbucket.context() ? bitbucket : null;
    const base = args.base || process.env.FIXLOCK_BASE || (host && process.env[host.baseVar] ? `origin/${process.env[host.baseVar]}` : 'origin/main');
    const raw = g.fileAtRef(base, '.fixlock/config.json');
    return !!raw && JSON.parse(raw).onError === 'allow';
  } catch { return false; }
}

module.exports = { onErrorAllows };
