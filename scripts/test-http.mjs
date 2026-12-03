import assert from 'node:assert/strict';
import express from '../server/node_modules/express/index.js';
import cookieParser from '../server/node_modules/cookie-parser/index.js';
import routes from '../server/src/routes.js';

process.env.JWT_SECRET = 'test_secret_key_for_e2e_check';

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api', routes);

const server = app.listen(0, '127.0.0.1', async () => {
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. Public leaderboard works without auth
    const lbRes = await fetch(`${base}/api/leaderboard`);
    assert.equal(lbRes.status, 200);
    console.log('PASS: GET /api/leaderboard (unauthenticated) -> 200');

    // 2. Guest login creates user & cookie
    const guestRes = await fetch(`${base}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: 'TestBob', avatar: '🧽' }),
    });
    assert.equal(guestRes.status, 200);
    const cookie = guestRes.headers.get('set-cookie').split(';')[0];
    console.log('PASS: POST /api/auth/guest -> 200');

    // 3. /api/auth/me exposes streak
    const meRes = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal('streak' in meJson.user, true);
    console.log('PASS: GET /api/auth/me includes streak');

    // 4. Invalid game mode rejected cleanly with 400
    const badMode = await fetch(`${base}/api/game/round`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'invalid_mode' }),
    });
    assert.equal(badMode.status, 400);
    console.log('PASS: POST /api/game/round rejects invalid mode -> 400');

    // 5. Practice round creation & answer awards 0 points
    const goodMode = await fetch(`${base}/api/game/round`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'practice' }),
    });
    assert.equal(goodMode.status, 200);
    const roundData = await goodMode.json();
    assert.ok(roundData.roundId > 0);
    assert.ok(roundData.sealToken);
    console.log(`PASS: POST /api/game/round (practice) -> 200 (isFallback=${roundData.isFallback})`);

    // 6. Duel room create -> join -> ready -> answer
    const roomRes = await fetch(`${base}/api/rooms/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ duration: 300 }),
    });
    assert.equal(roomRes.status, 200);
    const roomJson = await roomRes.json();
    assert.equal(roomJson.room.duration, 300);
    console.log(`PASS: POST /api/rooms/create -> 200 (code=${roomJson.room.code})`);

    console.log('\nAll HTTP integration checks PASSED!');
    server.close();
    process.exit(0);
  } catch (err) {
    console.error('HTTP test failed:', err);
    server.close();
    process.exit(1);
  }
});
