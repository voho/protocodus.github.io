// Run with: node tests/session-check.mjs
import assert from 'node:assert/strict';
import { sessionTarget, SESSION, sessionMedal, countdownText, createSession } from '../js/session.js';

assert.equal(countdownText(120), '2:00');
assert.equal(countdownText(64.2), '1:05');
assert.equal(countdownText(0.01), '0:01', 'zero is shown only when it is over');
assert.equal(countdownText(0), '0:00');
assert.equal(countdownText(-1), '0:00');

assert.equal(sessionMedal(0), null);
assert.equal(sessionMedal(SESSION.medals[2][1] - 1), null);
assert.equal(sessionMedal(SESSION.medals[2][1]), 'Bronze');
assert.equal(sessionMedal(SESSION.medals[1][1]), 'Silver');
assert.equal(sessionMedal(SESSION.medals[0][1] + 1), 'Gold');

const saved = new Map();
const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
const session = createSession(storage, '2027-01-01');
assert.match(session.status(), /Bronze from 12,000/);
for (let t = 0; t < SESSION.seconds - 1; t += 0.5) assert.equal(session.update(0.5, 100), null);
assert.equal(session.over, false);
assert.ok(session.left > 0.4 && session.left < 1.6);
let result = null;
for (let i = 0; i < 4 && !result; i++) result = session.update(0.5, 31000.7);
assert.deepEqual(result, { score: 31000, medal: 'Silver', record: true, previous: 0 });
assert.equal(session.left, 0);
assert.equal(session.update(0.5, 99999), null, 'a finished session pays nothing more');
assert.match(session.status(), /31,000 points · Silver\.$/);

// The next attempt: the best is the target, and a lower score leaves it alone
session.reset();
assert.equal(session.left, SESSION.seconds);
assert.match(session.status(), /Your best is 31,000 · Silver/);
result = session.update(SESSION.seconds + 1, 8000);
assert.deepEqual(result, { score: 8000, medal: null, record: false, previous: 31000 });
assert.match(session.status(), /8,000 points\. Your best is 31,000\./);
session.reset();
result = session.update(SESSION.seconds + 1, 64000);
assert.match(session.status(), /64,000 points · Gold\. Your best yet\./);

// While riding: the nearest thing still above the score
assert.equal(sessionTarget(0, 0), 'Bronze in 12,000');
assert.equal(sessionTarget(11999.5, 0), 'Bronze in 1');
assert.equal(sessionTarget(12000, 0), 'Silver in 18,000');
assert.equal(sessionTarget(12000, 20000), 'Your best in 8,001');
assert.equal(sessionTarget(20001, 20000), 'Silver in 9,999');
assert.equal(sessionTarget(61000, 0), 'Gold');
assert.equal(sessionTarget(61000, 64000), 'Your best in 3,001');
assert.equal(sessionTarget(65000, 64000), 'Gold · your best yet');
assert.equal(session.share('https://x/?session=2027-01-01'),
  'Alpen, trick session of 1 January: 64,000 points (Gold) https://x/?session=2027-01-01');

// Kept for the day, and only for the day
assert.equal(createSession(storage, '2027-01-01').best, 64000);
assert.equal(createSession(storage, '2027-01-02').best, 0);
assert.equal(createSession(null, '2027-01-01').best, 0, 'no storage is no record, not an error');
saved.set('alpen.session', '{broken');
assert.equal(createSession(storage, '2027-01-01').best, 0);
console.log('session ok');
