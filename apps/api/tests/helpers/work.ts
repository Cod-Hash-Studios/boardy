/**
 * What `run` answers, all in one go, and the processor's milliseconds it takes. Never the clock's:
 * beside the other suites a process waits its turn, and 1.5 s of work ends 4 s later.
 */
export function worked<T>(run: () => T): { answer: T; work: number } {
  const before = process.cpuUsage();
  const answer = run();
  const { user, system } = process.cpuUsage(before);
  return { answer, work: (user + system) / 1000 };
}
