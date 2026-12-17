import { executeRunnerCommand } from './command.js'

void executeRunnerCommand(process.argv.slice(2)).then((outcome) => {
  process.stdout.write(outcome.stdout)
  process.stderr.write(outcome.stderr)
  process.exitCode = outcome.exitCode
})
