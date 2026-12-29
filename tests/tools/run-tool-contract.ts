/**
 * @fileoverview Runs FCC tools with the argument policy the server registers.
 * @module tests/tools/run-tool-contract
 */
import { runToolContract as runContract } from '@cyanheads/mcp-ts-core/testing';
import { toolInputOptions } from '@/mcp-server/tools/blank-as-unset.js';

/** Keep framework argument repairs in sync with createApp. */
export const runToolContract: typeof runContract = (definition, input, options) =>
  runContract(definition, input, { ...options, input: toolInputOptions });
