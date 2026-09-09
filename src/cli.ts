#!/usr/bin/env node
import { executeCli } from './cli/execute';

process.exitCode = await executeCli(process.argv.slice(2));
