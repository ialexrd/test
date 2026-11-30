const API = 'https://test.ooobs.ru/api/v3/';

export async function fetchAll(source, token, request = fetch) {
  async function getPage(page) {
    const url = new URL(source, API);
    url.searchParams.set('page', page);
    const response = await request(url, {
      headers: { 'X-Auth-Token': token },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(source + ' page ' + page + ': HTTP ' + response.status);
    const body = await response.json();
    if (body.page !== page || !Array.isArray(body.items)) {
      throw new Error(source + ': invalid page ' + page);
    }
    return body;
  }

  const first = await getPage(1);
  if (!Number.isSafeInteger(first.total_pages) || first.total_pages < 0) {
    throw new Error(source + ': invalid total_pages');
  }
  const items = [...first.items];
  for (let page = 2; page <= first.total_pages; page++) {
    items.push(...(await getPage(page)).items);
  }
  if (items.length !== first.total) throw new Error(source + ': unexpected record count');
  return items;
}

function normalizePhone(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value.trim())) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 10 && !value.trim().startsWith('+')) return '+7' + digits;
  if (/^[78]\d{10}$/.test(digits)) {
    if (value.trim().startsWith('+') && digits[0] !== '7') return '';
    return '+7' + digits.slice(1);
  }
  return '';
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ? email : '';
}

function normalize(source, name, phones, emails, amount, changed) {
  return {
    source, name, amount, timestamp: Date.parse(changed) || 0,
    contacts: [...new Set([...phones.map(normalizePhone), ...emails.map(normalizeEmail)].filter(Boolean))],
  };
}

// Build graph components using a union-find forest. Each contact is a hyperedge.
function components(size, byContact, excluded) {
  const parents = Array.from({ length: size }, (_, index) => index);
  const ranks = new Uint32Array(size);
  function root(index) {
    while (index !== parents[index]) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  for (const [contact, indices] of byContact) {
    if (excluded.has(contact)) continue;
    for (const index of indices.slice(1)) {
      let a = root(indices[0]);
      let b = root(index);
      if (a === b) continue;
      if (ranks[a] < ranks[b]) [a, b] = [b, a];
      parents[b] = a;
      if (ranks[a] === ranks[b]) ranks[a]++;
    }
  }
  return root;
}

export function mergeClients(crm, erp) {
  const records = [
    ...crm.filter(row => row.status !== 'spam').map(row =>
      normalize('crm', row.name, [row.phone], [row.email], row.amount, row.updated_at)),
    ...erp.map(row =>
      normalize('erp', row.full_name, row.contacts?.phones ?? [],
        row.contacts?.emails ?? [], row.balance, row.changed)),
  ].filter(row => row.contacts.length > 0);

  const byContact = new Map();
  records.forEach((row, index) => {
    for (const contact of row.contacts) {
      if (!byContact.has(contact)) byContact.set(contact, []);
      byContact.get(contact).push(index);
    }
  });

  // A frequent contact is shared when its removal leaves at least three groups.
  // Repeat after pruning so previously removed contacts cannot corroborate a match.
  const shared = new Set();
  let added;
  do {
    added = [];
    for (const [contact, indices] of byContact) {
      if (shared.has(contact) || indices.length < 3) continue;
      const root = components(records.length, byContact, new Set([...shared, contact]));
      if (new Set(indices.map(root)).size >= 3) added.push(contact);
    }
    for (const contact of added) shared.add(contact);
  } while (added.length > 0);

  const root = components(records.length, byContact, shared);
  const groups = new Map();
  records.forEach((row, index) => {
    const groupId = root(index);
    if (!groups.has(groupId)) groups.set(groupId, []);
    groups.get(groupId).push(row);
  });

  const clients = Array.from(groups.values(), rows => {
    const latest = rows.reduce((best, row) => row.timestamp > best.timestamp ? row : best);
    const contacts = [...new Set(rows.flatMap(row => row.contacts))]
      .filter(contact => !shared.has(contact)).sort();
    return {
      name: latest.name,
      phones: contacts.filter(contact => contact.startsWith('+') && !contact.includes('@')),
      emails: contacts.filter(contact => contact.includes('@')),
      amount: rows.reduce((sum, row) => sum + Number(row.amount), 0),
      sources: [...new Set(rows.map(row => row.source))].sort(),
    };
  }).filter(client => client.amount >= 200);

  return {
    clients,
    stats: {
      crm_fetched: crm.length,
      erp_fetched: erp.length,
      records_dropped: crm.length + erp.length - records.length,
      duplicates_merged: records.length - groups.size,
      unique_clients: clients.length,
    },
  };
}
