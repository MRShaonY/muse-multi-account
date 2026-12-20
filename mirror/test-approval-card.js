// v1.0.63 fixture: exact MD 02 card shape (Needs approval / Allow / Deny,
// long card text, buttons in separate wrappers) + Accounts grid start().
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n); };

// Simulate hasApprovalContext ancestor walk with the exact card text.
const cardText = ('MD 02 Needs approval Allow MD 02 to manage sharing permissions, move files '
  + 'or manage access requests and file approvals in Google Drive? '
  + 'MD 02 চায় Google Drive-এর ফাইলটি সবার জন্য প্রকাশ্যে সম্পাদনার অনুমতি দিতে। '
  + 'Action: Share file File: Review Queue Path: My Drive / Review Queue '
  + 'Permission type: anyone Role: writer Allow Deny ').repeat(3); // >700 chars
function hasApprovalContext(el) {
  let node = el;
  for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
    const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.slice(0, 2000))) return true;
    if (t.length > 2000) break;
  }
  return false;
}
const card = { innerText: cardText, parentElement: { innerText: cardText + ' chat '.repeat(500), parentElement: null } };
const wrap = { innerText: 'Allow', parentElement: card };
const btn = { innerText: 'Allow', parentElement: wrap };
ok(cardText.length > 700, 'fixture card text >700 chars (' + cardText.length + ')');
ok(hasApprovalContext(btn) === true, 'Allow in separate wrapper, long card -> approval context found');
ok(hasApprovalContext({ innerText: 'Allow', parentElement: { innerText: 'Allow notifications', parentElement: null } }) === false,
  'lone Allow elsewhere still rejected');

const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload-allow.js'), 'utf8');
const comp = fs.readFileSync(path.join(root, 'companion.js'), 'utf8');
ok((main.match(/needs approval\|approval/g) || []).length >= 3, 'main.js all matchers updated (v88 deep pageState/probe too)');
ok(preload.includes('needs approval|approval'), 'preload matcher updated');
ok(!main.includes('ambiguous-refused'), 'no ambiguous stall');
ok(main.includes('8000 + i * 8000'), 'first sweep soon after start (v88 stagger)');
ok(!comp.includes('firstloadInventory'), 'companion start() refresh not commented out');
ok(/resendPending\(\);loadInventory\(\);refresh\(\);/.test(comp), 'start() calls loadInventory+refresh');
console.log(`approval-card ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
