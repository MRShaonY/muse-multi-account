// Local mirror preview (no real Muse accounts).
//   node mirror/preview.js [port] [--samples N]
// Default: TEST mode sample profiles, pair ID "test" + printed code.
//   --real-fake   fake laptop accounts instead (history not connected)
// Standalone offline file: node mirror/make-preview.js [samples]
'use strict';
const { start } = require('../companion');
const { fakeLaptop } = require('./fake-laptop');
const args = process.argv.slice(2);
const port = Number(args.find(a => /^\d+$/.test(a)) || 4780);
const si = args.indexOf('--samples');
const samples = si >= 0 ? Number(args[si + 1]) || 10 : 10;
const testMode = !args.includes('--real-fake');
const fake = fakeLaptop({});
fake.state.needsAllow = [2];
const srv = start(port, 'preview-legacy-token', fake.actions, 'preview',
  { laptopId: 'preview-laptop', testMode, sampleCount: samples });
srv.on('listening', () => {
  console.log(`Mirror preview: http://localhost:${port}/mirror`);
  console.log(`Pairing ID: ${testMode ? 'test' : 'shaon@example.com'}   Code: ${srv.mirror.pairingCode()} (one-time; new code after pairing)`);
  console.log('Fake accounts only — approve/message/toggle are inert fixtures.');
});
