// When a helper counts as unhealthy. These are first guesses, kept together to be tuned.

/** How often in a row the same check fails with the same error before a helper goes in circles. */
export const sameErrors = 3
/** How long a running turn may do nothing before its helper is quiet, in milliseconds. */
export const quietAfter = 5 * 60_000
/** How much of its context a helper has used when it runs low. */
export const lowContext = 0.8
/** The commands that check work. A command that starts with one of these is a check. */
export const checkCommands = /^(?:npm (?:run )?(?:test|typecheck|lint|build)|(?:npx )?(?:tsc|vitest|vp (?:test|lint)))(?=\s|$)/
