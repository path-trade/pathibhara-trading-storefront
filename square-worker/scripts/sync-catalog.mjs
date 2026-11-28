import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const storefrontRoot = path.resolve(projectRoot, '../..');
const html = await readFile(path.join(storefrontRoot, 'index.html'), 'utf8');
const match = html.match(/<script id="catalog-data" type="application\/json">([\s\S]*?)<\/script>/);
if (!match) throw new Error('Could not find the storefront product catalog.');

const products = JSON.parse(match[1]);
if (!Array.isArray(products) || products.length === 0) throw new Error('The storefront product catalog is empty.');
const rows = products.map((product, id) => ({
  id,
  name: String(product.name || ''),
  price: product.price ?? null,
  stock: product.stock ?? null,
  category: String(product.category || ''),
  squareId: String(product.squareId || '')
}));
const squareIds = rows.map(product => product.squareId).filter(Boolean);
if (new Set(squareIds).size !== squareIds.length) throw new Error('The storefront catalog has duplicate Square variation IDs.');

const output = path.join(projectRoot, 'assets', 'square-catalog.json');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(rows), 'utf8');
console.log(`Prepared ${rows.length} storefront products and ${squareIds.length} Square variation IDs.`);
