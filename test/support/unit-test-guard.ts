import { after } from 'node:test';
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers';
import timerPromises from 'node:timers/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import childProcess from 'node:child_process';
import readline from 'node:readline';
import readlinePromises from 'node:readline/promises';
import workerThreads from 'node:worker_threads';

// Preload before the test's imports so imported aliases and deeply nested calls are guarded too.
// Integration files explicitly exercise real, controlled adapters and are kept separate.
const file = process.argv[1] ?? '';
if (file.endsWith('.test.ts') && !file.endsWith('.integration.test.ts')) {
  const violations: Error[] = [];
  function deny(operation: string): never {
    const error = new Error(`Unit test guard: ${operation} is forbidden. Extract the operation and inject a fixed fake result or manual scheduler; real adapter fixtures belong in *.integration.test.ts.`);
    violations.push(error);
    throw error;
  }
  function replace(target: object, name: string, value: unknown) {
    Object.defineProperty(target, name, { configurable: true, enumerable: true, writable: true, value });
  }
  function block(target: object, name: string, label: string) {
    if (typeof Reflect.get(target, name) === 'function') replace(target, name, () => deny(label));
  }

  for (const name of ['setInterval', 'setTimeout']) {
    block(globalThis, name, name);
    block(timers, name, `timers.${name}`);
    block(timerPromises, name, `timers/promises.${name}`);
  }
  block(timerPromises.scheduler, 'wait', 'scheduler.wait');
  block(globalThis, 'fetch', 'fetch');
  block(net.Socket.prototype, 'connect', 'Socket.connect');
  block(net.Server.prototype, 'listen', 'Server.listen');
  for (const module of [http, https]) {
    for (const name of ['request', 'get']) block(module, name, `${module === http ? 'http' : 'https'}.${name}`);
  }
  for (const name of Object.keys(dns)) {
    if (name === 'lookup' || name === 'lookupService' || name === 'reverse' || name.startsWith('resolve')) {
      block(dns, name, `dns.${name}`);
      block(dns.promises, name, `dns/promises.${name}`);
      block(dns.Resolver.prototype, name, `dns.Resolver.${name}`);
      block(dns.promises.Resolver.prototype, name, `dns/promises.Resolver.${name}`);
    }
  }
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) block(childProcess, name, `child_process.${name}`);
  for (const name of ['wait', 'waitAsync']) block(Atomics, name, `Atomics.${name}`);
  replace(workerThreads, 'Worker', new Proxy(workerThreads.Worker, { construct: () => deny('Worker') }));

  for (const [module, label] of [[readline, 'readline'], [readlinePromises, 'readline/promises']] as const) {
    const original = module.createInterface;
    replace(module, 'createInterface', (...args: unknown[]) => {
      const input = args[0];
      if (input === process.stdin || (input && typeof input === 'object' && 'input' in input && input.input === process.stdin)) deny(`${label}.createInterface`);
      return Reflect.apply(original, module, args);
    });
  }
  for (const name of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = Reflect.get(process.stdin, name);
    replace(process.stdin, name, (...args: unknown[]) => {
      if (['data', 'readable', 'keypress'].includes(String(args[0]))) deny(`stdin.${name}`);
      return Reflect.apply(original, process.stdin, args);
    });
  }
  block(process.stdin, 'read', 'stdin.read');
  syncBuiltinESMExports();

  // Production code may catch transport failures. A swallowed forbidden call must still fail the file.
  after(() => {
    if (violations.length) assert.fail(violations.map(error => error.stack).join('\n\n'));
  });
}
