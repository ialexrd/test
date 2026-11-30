import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeClients, fetchAll } from './merge.mjs';

test('пагинация с токеном', async () => {
  const calls = [];
  const items = await fetchAll('crm', 'fixture-token', async (url, options) => {
    const page = Number(url.searchParams.get('page'));
    calls.push(page);
    assert.equal(options.headers['X-Auth-Token'], 'fixture-token');
    return Response.json({ page, total_pages: 3, total: 3, items: [page] });
  });
  assert.deepEqual(calls.sort(), [1, 2, 3]);
  assert.deepEqual(items, [1, 2, 3]);
});

test('транзитивность, общий адрес, повторяющийся личный адрес и спам', () => {
  const crm = [
    { name: 'Первый', phone: '8 (999) 123-45-67', email: ' PERSON@EXAMPLE.COM ', amount: 200 },
    { name: 'Первый', phone: '9991234567', email: 'person@example.com', amount: 199 },
    { name: 'Первый', email: 'person@example.com', amount: 201 },
    { name: 'Первый', phone: '9997654321', amount: 4 },
    { name: 'А', phone: '9990000001', email: 'info@example.com', amount: 200 },
    { name: 'Б', phone: '9990000002', email: 'info@example.com', amount: 199 },
    { name: 'В', phone: '9990000003', email: 'info@example.com', amount: 201 },
    { name: 'Бот', phone: '9991234567', status: 'spam', amount: 500 },
    { name: 'Без контактов', phone: '+19991234567', email: 'invalid', amount: 500 },
  ];
  const erp = [{
    full_name: 'Актуальное имя', contacts: { phones: ['+7 999 765-43-21', '+79991234567'], emails: [' NEW@example.com '] },
    balance: 5, changed: '2026-10-08T00:00:00Z',
  }];
  const result = mergeClients(crm, erp);
  assert.deepEqual(result.stats, {
    crm_fetched: 9, erp_fetched: 1, records_dropped: 2, duplicates_merged: 4, unique_clients: 3,
  });
  assert.deepEqual(result.clients[0], {
    name: 'Актуальное имя', phones: ['+79991234567', '+79997654321'],
    emails: ['new@example.com', 'person@example.com'], amount: 609, sources: ['crm', 'erp'],
  });
  assert.ok(result.clients.slice(1).every(client => client.emails.length === 0));
  assert.deepEqual(mergeClients(crm, erp), result);
});
