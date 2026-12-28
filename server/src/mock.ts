import express, { Router } from 'express';

/**
 * Built-in demo upstream APIs (enabled with ENABLE_MOCKS). They let the seeded demo workspace
 * exercise the gateway, flows, webhooks and monitors without any external dependencies.
 */
export const router = Router();
router.use(express.json());

const customers = [
  { id: 'cus_1001', name: 'Ada Okafor', email: 'ada@example.com', country: 'NG', balance: 125_000, currency: 'NGN', kyc: 'verified' },
  { id: 'cus_1002', name: 'Liam Becker', email: 'liam@example.com', country: 'DE', balance: 4_310, currency: 'EUR', kyc: 'verified' },
  { id: 'cus_1003', name: 'Priya Natarajan', email: 'priya@example.com', country: 'IN', balance: 98_200, currency: 'INR', kyc: 'pending' },
  { id: 'cus_1004', name: 'Sofia Alvarez', email: 'sofia@example.com', country: 'MX', balance: 15_500, currency: 'MXN', kyc: 'verified' },
];
const charges: any[] = [];
const products = [
  { sku: 'SKU-TSHIRT', name: 'Logo T-Shirt', stock: 142, price: 24.0 },
  { sku: 'SKU-HOODIE', name: 'Zip Hoodie', stock: 37, price: 59.0 },
  { sku: 'SKU-MUG', name: 'Ceramic Mug', stock: 0, price: 14.0 },
];
const received: any[] = [];

const jitter = (min: number, max: number) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

router.get('/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// Payments API
router.get('/payments/customers', async (_req, res) => {
  await jitter(20, 80);
  res.json({ data: customers, has_more: false });
});
router.get('/payments/customers/:id', async (req, res) => {
  await jitter(15, 60);
  const c = customers.find((x) => x.id === req.params.id);
  if (!c) return void res.status(404).json({ error: { code: 'customer_not_found', message: 'No such customer' } });
  res.json(c);
});
router.get('/payments/customers/:id/charges', async (req, res) => {
  await jitter(20, 90);
  res.json({ data: charges.filter((c) => c.customer === req.params.id).slice(-20) });
});
router.post('/payments/charges', async (req, res) => {
  await jitter(60, 180);
  const { customer, amount, currency = 'USD' } = req.body ?? {};
  if (!customer || !amount) return void res.status(400).json({ error: { code: 'invalid_request', message: 'customer and amount are required' } });
  const charge = { id: `ch_${Date.now().toString(36)}`, customer, amount, currency, status: Math.random() < 0.92 ? 'succeeded' : 'declined', created: new Date().toISOString() };
  charges.push(charge);
  res.status(201).json(charge);
});

// Inventory API (occasionally slow / flaky to make monitoring interesting)
router.get('/inventory/products', async (_req, res) => {
  await jitter(30, 140);
  if (Math.random() < 0.03) return void res.status(503).json({ error: 'temporarily unavailable' });
  res.json({ data: products });
});
router.get('/inventory/products/:sku', async (req, res) => {
  await jitter(20, 100);
  const p = products.find((x) => x.sku === req.params.sku);
  if (!p) return void res.status(404).json({ error: 'not found' });
  res.json(p);
});

// KYC / identity API
router.post('/kyc/verify', async (req, res) => {
  await jitter(150, 400);
  res.json({ reference: `kyc_${Date.now().toString(36)}`, subject: req.body?.customer ?? null, result: 'clear', score: 0.97 });
});

// Webhook sink
router.post('/receiver', (req, res) => {
  received.unshift({ at: new Date().toISOString(), headers: { id: req.headers['webhook-id'], event: req.headers['x-nexus-event'] }, body: req.body });
  received.length = Math.min(received.length, 50);
  res.json({ ok: true });
});
router.get('/receiver', (_req, res) => res.json({ data: received }));

router.all('/flaky', (_req, res) => {
  if (Math.random() < 0.5) return void res.status(500).json({ error: 'random failure' });
  res.json({ ok: true });
});
