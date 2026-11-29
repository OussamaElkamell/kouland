/** A word unique to this test run, so the records the tests create are easy to find (and never collide). */
export const RUN = process.env.E2E_RUN ?? (process.env.E2E_RUN = `e2e${Date.now().toString(36)}`);
