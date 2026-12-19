// Approval cards: a risky tool call waits here until Chris answers (Allow once / Always allow / Deny).
import crypto from 'node:crypto';

const pending = new Map(); // id -> { resolve, timer }
const WAIT_MS = 10 * 60 * 1000;

/**
 * Asks Chris. `send` pushes the card to his page. Resolves with 'once' | 'always' | 'deny' | 'timeout' | 'cancelled'.
 */
export function requestApproval({ agent, key, summary, detail, canAlways = true, check }, send, signal) {
  const id = crypto.randomBytes(6).toString('hex');
  return new Promise((resolve) => {
    const finish = (decision) => {
      const p = pending.get(id);
      if (!p) return;
      clearTimeout(p.timer); pending.delete(id);
      signal?.removeEventListener('abort', onAbort);
      resolve(decision);
    };
    const onAbort = () => finish('cancelled');
    pending.set(id, { resolve: finish, timer: setTimeout(() => finish('timeout'), WAIT_MS), agentId: agent.id, key });
    signal?.addEventListener('abort', onAbort, { once: true });
    send({ type: 'approval', id, agentId: agent.id, name: agent.name, icon: agent.icon, summary, detail, canAlways, ...(check ? { check: { verdict: check.verdict, text: check.text } } : {}) });
  });
}

export function decide(id, decision) {
  const p = pending.get(id);
  if (!p) return false;
  p.resolve(['once', 'always', 'deny'].includes(decision) ? decision : 'deny');
  return true;
}

export const hasPending = () => pending.size > 0;
