// Only the development fixtures opt into native UI. A screenshot directory
// changes where frames are written, never the display policy.
export function runMode(argv: readonly string[], env: NodeJS.ProcessEnv) {
  const smoke = argv.includes('--toolbox-smoke')
  const check = argv.includes('--check-demo')
  const manual = argv.includes('--manual-trial')
  const isolated = check || manual || smoke || env.NODE_ENV === 'test'
  const silent = check || (isolated && !(smoke ? argv.includes('--native-windows') : manual))
  return { isolated, silent }
}
export const { isolated, silent } = runMode(process.argv, process.env)
