// Turn-taking: at most MAX_ACTIVE_AGENTS agents work at the same time (default 3). The others wait
// in a queue, first come first served, so the free model limits are never overrun.
// An agent that is only waiting (for another agent's answer, or for Chris to approve something)
// gives its place back while it waits, so waiting agents can never block each other.
const MAX = () => Math.max(1, Number(process.env.MAX_ACTIVE_AGENTS || 3));
const active = new Map(); // token -> agentId
const queue = []; // { agentId, resolve }
let notify = () => {};
let timer = null;

export function initTeam(onChange) { notify = onChange; }

function changed() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; notify(status()); }, 150);
}

export function status() {
  return { max: MAX(), working: [...active.values()], waiting: queue.map((q) => q.agentId) };
}

function grant(agentId) {
  const token = Symbol(agentId);
  active.set(token, agentId);
  changed();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active.delete(token);
    while (active.size < MAX() && queue.length) { const next = queue.shift(); next.resolve(grant(next.agentId)); }
    changed();
  };
}

/** Waits for a free place. Resolves with release(). onWait is called if it has to queue. */
export function acquire(agentId, { signal, onWait } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason || new Error('Stopped'));
  if (active.size < MAX() && !queue.length) return Promise.resolve(grant(agentId));
  const item = { agentId };
  const p = new Promise((resolve, reject) => {
    item.resolve = resolve;
    signal?.addEventListener('abort', () => {
      const i = queue.indexOf(item);
      if (i >= 0) { queue.splice(i, 1); changed(); reject(signal.reason || new Error('Stopped')); }
    }, { once: true });
  });
  queue.push(item);
  changed();
  onWait?.({ position: queue.length, working: [...active.values()] });
  return p;
}

/**
 * A place in the turn-taking for one agent's turn, which it can step out of while it waits.
 * pause(fn): gives the place back while fn runs (several pauses may overlap), then queues again.
 */
export async function takePlace(agentId, { signal, onWait } = {}) {
  let release = await acquire(agentId, { signal, onWait });
  let paused = 0, back = null;
  return {
    async pause(fn) {
      if (paused++ === 0) { await back; release(); }
      try { return await fn(); } finally {
        if (--paused === 0) back = acquire(agentId, { signal, onWait }).then((r) => { release = r; });
        await back;
      }
    },
    async done() { try { await back; } catch { /* stopped */ } release(); },
  };
}
