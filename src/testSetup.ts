/**
 * Vitest setup for every test file: let the event loop turn once after each test.
 *
 * Vitest chains a file's tests with `await`, which only runs microtasks. A file of slow synchronous
 * tests (content.test.ts plays every reference solution, ~60 s) then never lets its worker read the
 * main process's replies, and the worker's 60 s RPC timer fails the run with
 * `Timeout calling "onTaskUpdate"` although every test passed. A macrotask between tests fixes it.
 */
import { afterEach } from 'vitest';

afterEach(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
