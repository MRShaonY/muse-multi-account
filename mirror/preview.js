// Local mirror preview with a fake laptop (no real Muse accounts).
//   node mirror/preview.js [port]     then open http://localhost:4780/mirror
// Pair with ID shaon@example.com and the code printed below.
'use strict';
const { start } = require('../companion');
const { fakeLaptop } = require('./fake-laptop');
const port = Number(process.argv[2] || 4780);
const fake = fakeLaptop({});
fake.state.needsAllow = [2];
const srv = start(port, 'preview-legacy-token', fake.actions, 'preview', { laptopId: 'preview-laptop' });
srv.on('listening', () => {
  console.log(`Mirror preview: http://localhost:${port}/mirror`);
  console.log(`Pairing ID: shaon@example.com   Code: ${srv.mirror.pairingCode()} (one-time; new code after pairing)`);
  console.log('Fake accounts only — approve/message/toggle are inert fixtures.');
});
