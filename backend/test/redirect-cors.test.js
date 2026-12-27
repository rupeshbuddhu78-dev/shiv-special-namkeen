import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { config, parseCorsOrigins } from '../src/config.js';

config.corsOrigins = ['https://shivspecial.in', 'https://www.shivspecial.in'];

function startServer() {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function request(base, path, options = {}) {
  return fetch(`${base}${path}`, { redirect: 'manual', ...options });
}

test('CORS configuration parses comma-separated origins into a strict allowlist', () => {
  assert.deepEqual(
    parseCorsOrigins(' https://shivspecial.in,https://www.shivspecial.in,https://shivspecial.in '),
    ['https://shivspecial.in', 'https://www.shivspecial.in'],
  );
  assert.deepEqual(parseCorsOrigins('https://evil.example/path,not-an-origin'), []);
});

test('retired website hosts return 410 Gone without serving or redirecting the storefront', async () => {
  const { server, base } = await startServer();
  try {
    for (const host of ['shivspecialnamkeen.tech', 'www.shivspecialnamkeen.tech']) {
      const response = await request(base, '/offers?category=Namkeen&sort=price', {
        headers: { 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https' },
      });
      assert.equal(response.status, 410, `${host} should be gone`);
      assert.equal(response.headers.get('location'), null);
    }
  } finally {
    server.close();
  }
});

test('www and HTTP canonical website requests redirect while preserving path and query', async () => {
  const { server, base } = await startServer();
  try {
    for (const [host, forwardedProto] of [['www.shivspecial.in', 'https'], ['shivspecial.in', 'http']]) {
      const response = await request(base, '/offers?category=Namkeen&sort=price', {
        headers: { 'X-Forwarded-Host': host, 'X-Forwarded-Proto': forwardedProto },
      });
      assert.equal(response.status, 301, `${host} should redirect`);
      assert.equal(response.headers.get('location'), 'https://shivspecial.in/offers?category=Namkeen&sort=price');
    }
  } finally {
    server.close();
  }
});

test('canonical HTTPS website does not redirect itself or create a loop', async () => {
  const { server, base } = await startServer();
  try {
    const response = await request(base, '/', {
      headers: { 'X-Forwarded-Host': 'shivspecial.in', 'X-Forwarded-Proto': 'https' },
    });
    assert.notEqual(response.status, 301);
    assert.equal(response.headers.get('location'), null);
  } finally {
    server.close();
  }
});

test('both API domains remain operational and are never redirected', async () => {
  const { server, base } = await startServer();
  try {
    for (const host of ['api.shivspecial.in', 'api.shivspecialnamkeen.tech']) {
      const response = await request(base, '/health', {
        headers: { 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https' },
      });
      assert.equal(response.status, 200, `${host} health should remain available`);
      assert.equal(response.headers.get('location'), null);
    }
  } finally {
    server.close();
  }
});

test('Cashfree webhook path remains available on the legacy API host', async () => {
  const { server, base } = await startServer();
  try {
    const response = await request(base, '/api/webhooks/cashfree', {
      method: 'POST',
      headers: { 'X-Forwarded-Host': 'api.shivspecialnamkeen.tech', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.notEqual(response.status, 301);
    assert.notEqual(response.status, 404);
  } finally {
    server.close();
  }
});

test('CORS returns only matching allowlisted origins and preserves Vary: Origin', async () => {
  const { server, base } = await startServer();
  try {
    const allowed = await request(base, '/health', { headers: { Origin: 'https://shivspecial.in' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://shivspecial.in');
    assert.match(allowed.headers.get('vary') || '', /Origin/i);

    const rejected = await request(base, '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  } finally {
    server.close();
  }
});

test('requests without Origin remain functional for native Flutter clients', async () => {
  const { server, base } = await startServer();
  try {
    const response = await request(base, '/health');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  } finally {
    server.close();
  }
});

test('OPTIONS preflight is allowed only for configured origins', async () => {
  const { server, base } = await startServer();
  try {
    const allowed = await request(base, '/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://www.shivspecial.in',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://www.shivspecial.in');
    assert.match(allowed.headers.get('vary') || '', /Origin/i);

    const rejected = await request(base, '/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(rejected.status, 404);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  } finally {
    server.close();
  }
});
