import { mkdir, rename, writeFile } from 'node:fs/promises';
import { fetchAll, mergeClients } from './merge.mjs';

const token = process.env.OOOBS_API_TOKEN;
if (!token) throw new Error('Set OOOBS_API_TOKEN before running this script');

const [crm, erp] = await Promise.all([fetchAll('crm', token), fetchAll('erp', token)]);
const result = mergeClients(crm, erp);
const directory = new URL('./public/', import.meta.url);
const pending = new URL('result.' + process.pid + '.tmp', directory);
await mkdir(directory, { recursive: true });
await writeFile(pending, JSON.stringify(result, null, 2) + '\n');
await rename(pending, new URL('result.json', directory));
console.log(result.stats);
