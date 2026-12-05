# Contributing to devclean

Thanks for helping! devclean deletes files, so the bar is **safe by default**.

## Setup

```bash
git clone https://github.com/Ammarmaster/devclean.git
cd devclean
npm test              # no install step: there are no dependencies
node bin/devclean.js ~/code --list
```

## Adding an ecosystem

1. Add a rule to [`src/rules.js`](src/rules.js): the folder names, the marker file that must sit next to them, and the command that rebuilds them.
2. Add the case to the fixture in [`test/devclean.test.js`](test/devclean.test.js), including a look-alike folder that must **not** match.
3. Add a row to the table in the README.

Only add folders that a tool regenerates on its own. If a folder can hold hand-written or committed work (`dist`, `out`, `lib`, `public`), it does not belong in devclean.

## Pull requests

- Keep it dependency-free.
- `npm test` must pass on Windows, macOS and Linux (CI checks all three).
- One change per PR, with a short description of why.
