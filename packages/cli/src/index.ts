#!/usr/bin/env node
import { Command } from 'commander';
import { registerReadCommands } from './commands/read.js';
import { registerTextCommands } from './commands/text.js';
import { registerTableCommands } from './commands/table.js';
import { registerImageCommands } from './commands/image.js';
import { registerConvertCommand } from './commands/convert.js';

const program = new Command();

program
  .name('hwp')
  .description('CLI tool for reading and manipulating HWP/HWPX documents')
  .version('0.1.0');

registerReadCommands(program);
registerTextCommands(program);
registerTableCommands(program);
registerImageCommands(program);
registerConvertCommand(program);

program.parse();
