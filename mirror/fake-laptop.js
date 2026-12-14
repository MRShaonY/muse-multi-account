// Fake laptop for mirror tests/preview: same actions interface main.js
// passes to companion.start(), plus the proposed priority/message/identity
// hooks. Inert fixtures only — approve flips a flag, message records text.
'use strict';
function fakeLaptop({ userId = 'shaon@example.com', accounts = null } = {}) {
  const state = {
    accounts: accounts || [
      { id: 1, name: 'AiSolution', color: '#7c5cff', partition: 'persist:muse-1' },
      { id: 2, name: 'MD02', color: '#0ea5e9', partition: 'persist:muse-2' },
      { id: 3, name: 'Muse 3', color: '#22c55e', partition: 'persist:muse-3' },
    ],
    alwaysAllow: [1], needsAllow: [2], priorityOrder: [1, 2, 3],
    // Deliberate secrets that must NEVER reach a mirror client:
    auth: { email: userId }, diagnostics: { recentLog: ['secret-line'] },
  };
  const calls = { allow: [], alwaysAllow: [], comment: [], message: [], priority: [] };
  const actions = {
    identity: () => ({ userId }),
    getState: () => JSON.parse(JSON.stringify(state)),
    allow: async id => { calls.allow.push(id); state.needsAllow = state.needsAllow.filter(x => x !== id); return true; },
    alwaysAllow: (id, v) => { calls.alwaysAllow.push([id, v]); state.alwaysAllow = v ? [...new Set([...state.alwaysAllow, id])] : state.alwaysAllow.filter(x => x !== id); },
    alwaysAllowAll: v => { state.alwaysAllow = v ? state.accounts.map(a => a.id) : []; },
    comment: async (id, text) => { calls.comment.push([id, text]); return true; },
    message: async (id, text) => { calls.message.push([id, text]); return true; },
    priority: async (id, p) => {
      calls.priority.push([id, p]);
      const o = state.priorityOrder, i = o.indexOf(id);
      const j = p.direction === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= o.length) return false;
      [o[i], o[j]] = [o[j], o[i]];
      return true;
    },
    onEvent: () => {},
  };
  return { actions, state, calls };
}
module.exports = { fakeLaptop };
