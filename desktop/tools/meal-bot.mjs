#!/usr/bin/env node
// Compatibility entry point. All writes now use the same inputHash, visibility
// checks, file lock and optimistic update as Dot's meals queue.
import { dirname } from 'node:path'

if (process.env.TOOLBOX_MEALS_DIR) {
  process.env.TOOLBOX_LEGACY_MEALS_DIR = process.env.TOOLBOX_MEALS_DIR
  process.env.TOOLBOX_DATA_DIR = dirname(process.env.TOOLBOX_MEALS_DIR)
}
process.argv.splice(2, 0, 'meals')
await import('./toolbox-ctl.mjs')
