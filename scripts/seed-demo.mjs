/**
 * Initialize an explicitly public demo production: scene, room and three
 * role invitations. Prints the owner token and join URLs — treat these as
 * judge-private credentials. Usage:
 *
 *   npm run build
 *   SG_DB=./data/demo.db node scripts/seed-demo.mjs [--base http://localhost:8080]
 *
 * Then run `npm start` with the same SG_DB and hand the join URLs to the
 * three "desks" (or open them yourself in three browsers).
 */
import { openDatabase } from '../dist/db/database.js';
import { createProduction, importScript } from '../dist/domain/store.js';
import { createRoom, createInvitation, joinRoom } from '../dist/domain/rooms.js';
import { createTake } from '../dist/domain/takes.js';
import { applyCommand } from '../dist/domain/engine.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseArg = process.argv.find((a) => a.startsWith('--base='));
const base = baseArg ? baseArg.split('=')[1] : 'http://localhost:8080';
const dbPath = process.env.SG_DB ?? path.join(root, 'data', 'demo.db');

const db = openDatabase(dbPath);
const prod = createProduction(db, 'Judge demo — The returning letter', true);
const csv = readFileSync(path.join(root, 'fixtures', 'the-returning-letter.csv'), 'utf8');
const imp = importScript(db, prod.id, csv, 'The returning letter');
if (!imp.ok) {
  console.error('import failed', imp.errors);
  process.exit(1);
}
const room = createRoom(db, prod.id, imp.revision.id, 'Judge demo room');
const seats = [
  ['caller', 'Caller'],
  ['sound', 'Sound desk'],
  ['lights', 'Lights desk'],
];
console.log(`demo production: ${prod.id} (public reads enabled)`);
console.log(`owner token (judge-private): ${prod.ownerToken}`);
console.log(`room: ${room.id}`);
for (const [role, name] of seats) {
  const { token, invitation } = createInvitation(db, room.id, role, name, 24 * 60);
  console.log(`  ${role.padEnd(7)} join: ${base}/join/${token}  (expires ${invitation.expiresAt})`);
}

// --- a recorded review for the Ask demo -------------------------------------
// A second room with three synthetic seats and two sealed takes:
//  take 1 diverges (copied from T-009 and the handoff spec): at the entrance
//    the lights desk reports L1 before the sound chime S1 was called;
//  take 2 is a clean run (copied from T-009b), so "compare" has two rows.
const reviewRoom = createRoom(db, prod.id, imp.revision.id, 'Ask demo review room');
const seat = {};
for (const [role, name] of [['caller', 'Priya'], ['sound', 'Theo'], ['lights', 'June']]) {
  const { token } = createInvitation(db, reviewRoom.id, role, name, 60);
  const joined = joinRoom(db, token, name);
  if (!joined.ok) {
    console.error('demo seat failed', joined.message);
    process.exit(1);
  }
  seat[role] = joined.member;
}
let n = 0;
const run = (take, steps) => {
  for (const [role, kind, cueId] of steps) {
    applyCommand(db, take.id, seat[role], {
      commandId: `seed-${kind}-${cueId ?? 'x'}-${n++}`,
      epoch: 1,
      kind,
      ...(cueId ? { cueId } : {}),
      payload: {},
    });
  }
};
const diverging = createTake(db, reviewRoom.id, imp.revision.id, seat.caller);
run(diverging, [
  ['caller', 'STANDBY', 'E1'],
  ['caller', 'ENTRANCE', 'E1'],
  ['caller', 'STANDBY', 'S1'],
  ['lights', 'OBSERVED_GO', 'L1'],
  ['caller', 'FINISH'],
]);
const clean = createTake(db, reviewRoom.id, imp.revision.id, seat.caller);
run(clean, [
  ['caller', 'STANDBY', 'E1'],
  ['caller', 'ENTRANCE', 'E1'],
  ['caller', 'STANDBY', 'S1'],
  ['sound', 'ACK', 'S1'],
  ['caller', 'GO', 'S1'],
  ['caller', 'STANDBY', 'L1'],
  ['caller', 'GO', 'L1'],
  ['lights', 'OBSERVED_GO', 'L2'],
  ['sound', 'OBSERVED_GO', 'S2'],
  ['caller', 'FINISH'],
]);
console.log('Ask demo (diverging take, sealed):');
console.log(`  public review: ${base}/review.html?take=${diverging.id}`);
console.log(`  owner review (judge-private): ${base}/review.html?take=${diverging.id}&prod=${prod.id}#owner=${prod.ownerToken}`);
db.close();
