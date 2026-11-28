const SQUARE_API_VERSION = '2026-11-18';
const MAX_CHECKOUT_BODY = 16_384;
const INVENTORY_CACHE_MS = 30_000;

let cachedInventory = null;
let cachedInventoryAt = 0;
let inventoryRequest = null;
const checkoutAttempts = new Map();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function withCors(response, origin) {
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Vary', 'Origin');
  return new Response(response.body, { status: response.status, headers });
}

function squareBase(env) {
  return env.SQUARE_ENVIRONMENT === 'sandbox'
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com';
}

function squareHeaders(env) {
  return {
    'Authorization': `Bearer ${env.SQUARE_ACCESS_TOKEN}`,
    'Content-Type': 'application/json',
    'Square-Version': SQUARE_API_VERSION
  };
}

async function getProducts(env) {
  const response = await env.ASSETS.fetch('https://assets.local/square-catalog.json');
  if (!response.ok) throw new Error('Store catalog could not be loaded.');
  return response.json();
}

async function readInventoryFromSquare(env, products) {
  if (!env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID) {
    throw new Error('Square inventory sync is not configured yet.');
  }
  const ids = [...new Set(products.map(product => product.squareId).filter(Boolean))];
  const counts = {};
  let cursor;
  do {
    const payload = {
      catalog_object_ids: ids,
      location_ids: [env.SQUARE_LOCATION_ID],
      states: ['IN_STOCK'],
      limit: 1000
    };
    if (cursor) payload.cursor = cursor;
    const response = await fetch(`${squareBase(env)}/v2/inventory/counts/batch-retrieve`, {
      method: 'POST',
      headers: squareHeaders(env),
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('Square inventory request failed', response.status, JSON.stringify(result.errors || []));
      throw new Error('Square inventory could not be read. Check the private token, location, and inventory permission.');
    }
    for (const count of result.counts || []) {
      const quantity = Number(count.quantity);
      if (count.state === 'IN_STOCK' && count.catalog_object_id && Number.isFinite(quantity) && !(count.catalog_object_id in counts)) {
        counts[count.catalog_object_id] = {
          quantity,
          calculatedAt: count.calculated_at || null
        };
      }
    }
    cursor = result.cursor || undefined;
  } while (cursor);
  return { counts, updatedAt: new Date().toISOString() };
}

async function getInventory(env, products, fresh = false) {
  if (!fresh && cachedInventory && Date.now() - cachedInventoryAt < INVENTORY_CACHE_MS) {
    return cachedInventory;
  }
  if (!fresh && inventoryRequest) return inventoryRequest;
  inventoryRequest = readInventoryFromSquare(env, products)
    .then(result => {
      cachedInventory = result;
      cachedInventoryAt = Date.now();
      return result;
    })
    .finally(() => { inventoryRequest = null; });
  return inventoryRequest;
}

function checkoutRateLimited(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const recent = (checkoutAttempts.get(ip) || []).filter(time => now - time < 60_000);
  recent.push(now);
  checkoutAttempts.set(ip, recent);
  if (checkoutAttempts.size > 1000) {
    for (const [key, times] of checkoutAttempts) {
      if (!times.some(time => now - time < 60_000)) checkoutAttempts.delete(key);
    }
  }
  return recent.length > 10;
}

async function createCheckout(request, env) {
  if (env.SQUARE_CHECKOUT_ENABLED !== 'true') {
    return json({ error: 'Square online checkout has not been enabled for this store.' }, 503);
  }
  if (checkoutRateLimited(request)) {
    return json({ error: 'Too many checkout attempts. Please wait and try again.' }, 429);
  }
  if (!env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID) {
    return json({ error: 'Square checkout is not configured yet.' }, 503);
  }
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > MAX_CHECKOUT_BODY) return json({ error: 'Cart is too large.' }, 413);
  const raw = await request.text();
  if (raw.length > MAX_CHECKOUT_BODY) return json({ error: 'Cart is too large.' }, 413);
  let body;
  try { body = JSON.parse(raw || '{}'); }
  catch { return json({ error: 'Invalid cart data.' }, 400); }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) {
    return json({ error: 'Choose products before checkout.' }, 400);
  }

  const products = await getProducts(env);
  const quantities = new Map();
  for (const line of body.items) {
    const id = Number(line?.id);
    const quantity = Number(line?.quantity);
    if (!Number.isInteger(id) || id < 0 || id >= products.length || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return json({ error: 'Invalid product or quantity.' }, 400);
    }
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }

  let inventory;
  try { inventory = await getInventory(env, products, true); }
  catch (error) { return json({ error: error.message || 'Square inventory could not be read.' }, 502); }

  const lineItems = [];
  for (const [id, quantity] of quantities) {
    const product = products[id];
    if (product.category.toLowerCase().includes('alcohol')) {
      return json({ error: `${product.name} cannot be purchased online until age checks and liquor retail permissions are confirmed.` }, 409);
    }
    if (!product.squareId) return json({ error: `${product.name} is missing its Square catalog ID.` }, 409);
    const liveCount = inventory.counts[product.squareId];
    const stock = liveCount
      ? Number(liveCount.quantity)
      : product.stock === null || product.stock === undefined || product.stock === ''
        ? Number.NaN
        : Number(product.stock);
    if (Number.isFinite(stock) && stock <= 0) return json({ error: `${product.name} is currently out of stock.` }, 409);
    if (Number.isFinite(stock) && quantity > stock) return json({ error: `Only ${stock} of ${product.name} are currently available.` }, 409);
    if (!Number.isFinite(Number(product.price))) return json({ error: `${product.name} needs a confirmed price. Please call the store.` }, 409);
    lineItems.push({ catalog_object_id: product.squareId, quantity: String(quantity) });
  }

  const payload = {
    idempotency_key: crypto.randomUUID(),
    order: { location_id: env.SQUARE_LOCATION_ID, line_items: lineItems },
    checkout_options: { accepted_payment_methods: { apple_pay: true, google_pay: true } }
  };
  let response;
  try {
    response = await fetch(`${squareBase(env)}/v2/online-checkout/payment-links`, {
      method: 'POST',
      headers: squareHeaders(env),
      body: JSON.stringify(payload)
    });
  } catch {
    return json({ error: 'Could not reach Square. Please try again.' }, 502);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Square checkout request failed', response.status, JSON.stringify(result.errors || []));
    return json({ error: 'Square could not create the payment page. Check the account permissions and try again.' }, 502);
  }
  const paymentUrl = result.payment_link?.url;
  if (!paymentUrl || !paymentUrl.startsWith('https://')) return json({ error: 'Square did not return a secure payment link.' }, 502);
  return json({ url: paymentUrl });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowedOrigin = env.SQUARE_ALLOWED_ORIGIN || 'https://path-trade.github.io';
    if (origin && origin !== allowedOrigin) return json({ error: 'This website is not allowed to use the Square service.' }, 403);
    if (request.method === 'OPTIONS') {
      if (!origin) return json({ error: 'A website origin is required.' }, 403);
      return withCors(new Response(null, { status: 204 }), origin);
    }

    const url = new URL(request.url);
    let response;
    if (request.method === 'GET' && url.pathname === '/api/status') {
      response = json({
        ready: Boolean(env.SQUARE_ACCESS_TOKEN && env.SQUARE_LOCATION_ID && env.SQUARE_CHECKOUT_ENABLED === 'true'),
        inventoryReady: Boolean(env.SQUARE_ACCESS_TOKEN && env.SQUARE_LOCATION_ID),
        provider: 'Square'
      });
    } else if (request.method === 'GET' && url.pathname === '/api/inventory') {
      if (!env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID) {
        response = json({ error: 'Square inventory sync is not configured yet.' }, 503);
      } else {
        try {
          const products = await getProducts(env);
          response = json(await getInventory(env, products));
        } catch (error) {
          response = json({ error: error.message || 'Square inventory could not be read.' }, 502);
        }
      }
    } else if (request.method === 'POST' && url.pathname === '/api/square-checkout') {
      response = await createCheckout(request, env);
    } else {
      response = json({ error: 'Not found.' }, 404);
    }
    return withCors(response, origin);
  }
};
