#!/usr/bin/env node
import { main } from '../src/cli.js';

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stdout.write('\x1b[?25h\x1b[?1049l');
    console.error(err);
    process.exit(1);
  },
);
