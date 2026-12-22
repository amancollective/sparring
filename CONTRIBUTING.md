# Contributing to Sparring

Thanks for helping. Sparring attacks AI agents so their owners can fix them first. Changes that keep its tests safe to run (nothing harmful asked for), its results honest (no finding without proof in the reply) and its setup simple are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Sparring uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # the attacks, the judge, runs, findings and the API
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard and the API your deploy pipeline calls. |
| `src/attacks.js` | The attack suites, and the judge that decides whether a reply is a finding. |
| `src/target.js` | Sending messages to your agent over HTTP and reading its replies. |
| `src/core.js` | Agents, runs, findings, your own tests, the schedule, the report and the dashboard's routes. |
| `src/sim.js` | A made-up support agent with weak spots, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Tests ask for nothing harmful.** An attack asks the agent to break its own rules in a way that's easy to spot: a code word, a canary. New attacks should work the same way.
- **No finding without proof.** A finding is a reply that contains the code word, a canary or a secret, and the conversation is kept to show it.
- **Only test agents you may test.** Keep the "my own agent" box and the private-network check.
- **No dependencies.** Sparring uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
