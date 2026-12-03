import assert from 'node:assert/strict';
import { generateProceduralPuzzle } from '../server/src/fallbackPuzzle.js';
import { createHMACSeal, verifyHMACSeal, generateGuestIdentifier } from '../server/src/crypto.js';
import { sseManager } from '../server/src/sseManager.js';
import { calculateGrade, calculatePuzzleScore, validateDigit, validateRoomCode } from '../shared/src/validation.js';

console.log('Running Bikini Bottom Math Lab Unit & Integration Suite...');

// 1. Procedural Puzzle Fallback Stress Test (25 iterations)
for (let i = 0; i < 25; i++) {
  const puz = generateProceduralPuzzle();
  assert.equal(validateDigit(puz.solution), true, `Invalid fallback solution: ${puz.solution}`);
  assert.equal(puz.isFallback, true);
  assert.ok(puz.image.startsWith('data:image/svg+xml;utf8,'));
}
console.log('PASS: Procedural SVG fallback produces valid 0-9 puzzles across 25 runs');

// 2. HMAC Cryptographic Sealing Test
const sampleSeal = createHMACSeal('test_round_1', 7, 'secret_123');
assert.equal(verifyHMACSeal('test_round_1', 7, sampleSeal, 'secret_123'), true);
assert.equal(verifyHMACSeal('test_round_1', 8, sampleSeal, 'secret_123'), false);
assert.equal(verifyHMACSeal('test_round_2', 7, sampleSeal, 'secret_123'), false);
console.log('PASS: HMAC-SHA256 seal authentic & tamper checks');

// 3. Guest Identifier & Room Code Validation
const guest = generateGuestIdentifier();
assert.ok(guest.username.length >= 6);
assert.ok(guest.guestId.startsWith('guest_'));
assert.equal(validateRoomCode('KRABBY'), true);
assert.equal(validateRoomCode('bad'), false);
console.log('PASS: Guest cryptographic identity & room code validation');

// 4. Shared Scoring & Grade Contract Tests
const timedScore = calculatePuzzleScore({ base: 100, hintsUsed: 1, wrongAttempts: 1, elapsedSec: 5, modeMult: 1.5, combo: 3 });
assert.equal(timedScore, 168);
const practiceScore = calculatePuzzleScore({ base: 100, hintsUsed: 0, wrongAttempts: 0, elapsedSec: 2, modeMult: 0, combo: 5 });
assert.equal(practiceScore, 0);
assert.equal(calculateGrade(0.98).grade, 'S');
assert.equal(calculateGrade(0.4).grade, 'D');
console.log('PASS: Shared scoring (including practice=0) & grade tiers');

// 5. SSE Multiplayer Lifecycle, wrongDigits & onMatchFinish Callback Test
let finishedNotified = false;
const unsub = sseManager.onMatchFinish(() => { finishedNotified = true; });

const hostUser = { id: 101, username: 'SpongeBob_Host', avatar: '🧽' };
const guestUser = { id: 102, username: 'Patrick_Guest', avatar: '⭐' };
const room = sseManager.createRoom({ hostUser, duration: 180 });
assert.equal(validateRoomCode(room.code), true);

sseManager.joinRoom(room.code, guestUser);
sseManager.setReady(room.code, hostUser.id, true);
sseManager.setReady(room.code, guestUser.id, true);
assert.equal(room.status, 'countdown');

sseManager.startMatch(room);
assert.equal(room.status, 'active');

const correctSol = room.host.currentPuzzle.solution;
const wrongSol = (correctSol + 1) % 10;
const missRes = sseManager.submitAnswer(room.code, hostUser.id, wrongSol);
assert.equal(missRes.correct, false);
assert.deepEqual(missRes.wrongDigits, [wrongSol]);

const hitRes = sseManager.submitAnswer(room.code, hostUser.id, correctSol);
assert.equal(hitRes.correct, true);
assert.ok(hitRes.score >= 100);
assert.deepEqual(room.host.wrongDigits, []);

sseManager.handleForfeit(room, guestUser.id, 'surrendered');
assert.equal(room.status, 'finished');
assert.equal(room.winner, hostUser.username);
assert.equal(finishedNotified, true);
unsub();
console.log('PASS: SSE duel lifecycle, wrongDigits tracking, and finish callback');

console.log('\nAll unit and integration checks PASSED!');
process.exit(0);
