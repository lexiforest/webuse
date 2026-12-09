#!/usr/bin/env node

import { main } from "./server.mjs";

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`webuse-serve: ${error.message}`);
  process.exitCode = 1;
}
