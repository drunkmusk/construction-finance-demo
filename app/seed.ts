// Invented demo data. Every person, company, address, phone and number here is made up:
// phones use the unassigned +374 00 prefix and emails end in .test, so nothing can reach a real person.
// All dates are relative to the day of seeding, so "overdue" and "upcoming" stay true.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { Statement } from './platform';
import { CATEGORIES } from './domain';

type Db = { prepare(sql: string): Statement };
type Account = { role: string; email: string; name: string };
type Item = [name: string, type: string, maker: string, unit: string, shop: string, quantity: number, price: number];
type Pay = [day: number, amount: number, payer: string, method: string, fund?: string];

// Fixed ids, so a page left open across the daily reset still points at the same records.
const id = (key: string) => { const h = createHash('sha256').update('demo:' + key).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const minor = (major: number) => Math.round(major * 100);

const OWNER = 'demo-c_level', SALES = 'demo-manager', COORD = 'demo-coordinator';
const LEVON = 'Levon Hakobyan', MARIAM = 'Mariam Grigoryan', TIGRAN = 'Tigran Sahakyan';
const USD = 390;

export function seedStatements(db: Db, today: string, accounts: Account[], hashes: string[]): Statement[] {
  const out: Statement[] = [];
  const day = (offset: number) => new Date(Date.parse(today + 'T12:00:00Z') + offset * 864e5).toISOString().slice(0, 10);
  // Creation times follow the business date; the index keeps a stable order inside one day.
  let tick = 0;
  const stamp = (offset: number) => `${day(offset)}T${String(5 + Math.floor((tick % 600) / 60)).padStart(2, '0')}:${String(tick++ % 60).padStart(2, '0')}:00.000Z`;
  const insert = (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    out.push(db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map(k => row[k])));
  };

  // ---- wipe, keeping the demo accounts and their sign-ins ----
  for (const table of ['documents', 'purchase_items', 'submissions', 'salary_payments', 'expense_payments', 'salary_agreements', 'payment_schedule', 'expenses', 'receipts', 'allocations', 'events', 'project_workers', 'transfers', 'contacts', 'workers', 'companies', 'projects', 'login_attempts'])
    out.push(db.prepare(`DELETE FROM ${table}`));
  out.push(db.prepare('DELETE FROM sessions WHERE member_id NOT IN (?,?,?)').bind(OWNER, SALES, COORD));
  out.push(db.prepare('DELETE FROM members WHERE id NOT IN (?,?,?)').bind(OWNER, SALES, COORD));
  accounts.forEach((a, i) => out.push(db.prepare('INSERT INTO members (id,email,name,role,created_at,password_hash) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name,role=excluded.role,password_hash=excluded.password_hash')
    .bind('demo-' + a.role, a.email, a.name, a.role, stamp(-200), hashes[i])));
  const nameOf: Record<string, string> = Object.fromEntries(accounts.map(a => ['demo-' + a.role, a.name]));
  const who = (person: string) => nameOf[person] ?? person; // account ids become display names
  insert('members', { id: id('m:levon'), email: 'levon@tufa.test', name: LEVON, role: 'manager', created_at: stamp(-190) });
  insert('members', { id: id('m:mariam'), email: 'mariam@tufa.test', name: MARIAM, role: 'coordinator', created_at: stamp(-180) });

  const event = (offset: number, project: string | null, entity: string, actor: string, action: string, detail: unknown = {}) =>
    insert('events', { id: id(`ev:${out.length}`), project_id: project ? id('p:' + project) : null, entity_id: entity, actor: nameOf[actor] ?? actor, action, detail: JSON.stringify(detail), created_at: stamp(offset) });

  // ---- companies and contacts ----
  const companies: [key: string, name: string, kind: string, notes: string, contacts: [string, string, string][]][] = [
    ['stone', 'Pink Stone Supply', 'supplier', 'Tiles, adhesive and grout. Delivers on weekdays.', [['Narek Vardanyan', 'Sales', 'narek'], ['Lilit Asatryan', 'Accounts', 'lilit']]],
    ['colour', 'Colour House Paints', 'supplier', '5% discount on orders above 300,000 ֏.', [['Ani Melikyan', 'Shop manager', 'ani']]],
    ['volt', 'Volt Corner Electrics', 'supplier', 'Cables, breakers and lighting.', [['Hayk Danielyan', 'Wholesale', 'hayk']]],
    ['aqua', 'AquaLine Plumbing', 'supplier', 'Pipes, fittings and sanitary ware.', [['Sona Karapetyan', 'Orders', 'sona']]],
    ['timber', 'North Timber Yard', 'both', 'Doors and built-in furniture. Also an occasional client.', [['Vahe Manukyan', 'Director', 'vahe']]],
    ['bright', 'Brightdesk Studio', 'client', 'Office fit-out client.', [['Elina Hovhannisyan', 'Operations lead', 'elina']]],
    ['cafe', 'Apricot Corner Café', 'client', 'Café interior, completed.', [['David Simonyan', 'Owner', 'david']]],
  ];
  const companyName: Record<string, string> = {};
  companies.forEach(([key, name, kind, notes, contacts], c) => {
    companyName[key] = name;
    insert('companies', { id: id('c:' + key), name, kind, tax_id: `0000000${c + 1}`, notes, created_at: stamp(-150) });
    contacts.forEach(([person, position, mail], n) => insert('contacts', { id: id(`ct:${key}:${n}`), company_id: id('c:' + key), name: person, phone: `+374 00 ${String(100 + c * 7 + n).padStart(3, '0')} ${String(200 + c * 11 + n).padStart(3, '0')}`, email: `${mail}@${key}.test`, position }));
  });

  // ---- projects and budgets ----
  const team = [SALES, COORD];
  const projects: { key: string; name: string; client: string; address: string; contract: number; budget: number; status: string; start: number; end: number; split: number[] }[] = [
    // split follows CATEGORIES: materials, salaries, subcontractors, equipment, transport, other
    { key: 'cedar', name: 'Cedar Street apartment', client: 'Armine Petrosyan', address: '14 Cedar Street, apt. 9, Yerevan', contract: 9800000, budget: 7600000, status: 'active', start: -70, end: 35, split: [3300000, 2400000, 900000, 300000, 200000, 150000] },
    { key: 'office', name: 'Brightdesk office fit-out', client: 'Brightdesk Studio', address: '3 Lantern Avenue, floor 4, Yerevan', contract: 14500000, budget: 13200000, status: 'active', start: -55, end: 25, split: [6800000, 3200000, 1500000, 900000, 400000, 400000] },
    { key: 'bath', name: 'Linden Court bathroom', client: 'Karen Mkrtchyan', address: '8 Linden Court, apt. 21, Yerevan', contract: 2900000, budget: 2200000, status: 'active', start: -14, end: 30, split: [1200000, 650000, 150000, 80000, 70000, 50000] },
    { key: 'house', name: 'Hillview private house', client: 'Ruben Gevorgyan', address: '27 Hillview Lane, Abovyan', contract: 18200000, budget: 15000000, status: 'on_hold', start: -95, end: 80, split: [7000000, 4200000, 1800000, 900000, 600000, 500000] },
    { key: 'kitchen', name: 'Orchard Lane kitchen', client: 'Nare Sargsyan', address: '5 Orchard Lane, apt. 2, Yerevan', contract: 4100000, budget: 3500000, status: 'completed', start: -150, end: -62, split: [2000000, 900000, 300000, 100000, 100000, 100000] },
    { key: 'cafe', name: 'Apricot Corner café interior', client: 'Apricot Corner Café', address: '41 Fountain Row, Yerevan', contract: 5200000, budget: 4600000, status: 'completed', start: -140, end: -40, split: [2200000, 1300000, 600000, 200000, 150000, 150000] },
  ];
  projects.forEach((p, n) => {
    insert('projects', { id: id('p:' + p.key), name: p.name, client: p.client, address: p.address, contract_minor: minor(p.contract), budget_minor: minor(p.budget), status: p.status, manager_ids: JSON.stringify(team), start_date: day(p.start), end_date: day(p.end), demo: 0, created_at: stamp(-200 + n) });
    CATEGORIES.forEach((category, i) => insert('allocations', { id: id(`al:${p.key}:${category}`), project_id: id('p:' + p.key), category, amount_minor: minor(p.split[i]) }));
    event(p.start - 3, p.key, id('p:' + p.key), OWNER, 'project_created', { name: p.name });
  });

  // ---- workers ----
  const workers: [string, string, string, string[]][] = [
    ['armen', 'Armen Khachikyan', 'Tiler', ['cedar', 'bath', 'kitchen']],
    ['sargis', 'Sargis Ohanyan', 'Electrician', ['cedar', 'office', 'cafe']],
    ['gagik', 'Gagik Barseghyan', 'Plumber', ['bath', 'house', 'kitchen']],
    ['artur', 'Artur Galstyan', 'Painter', ['office', 'cedar', 'cafe']],
    ['samvel', 'Samvel Aleksanyan', 'Carpenter', ['house', 'office']],
  ];
  workers.forEach(([key, name, trade, on], n) => {
    insert('workers', { id: id('w:' + key), name, phone: `+374 00 ${500 + n} ${700 + n * 13}`, trade });
    on.forEach(project => insert('project_workers', { id: id(`pw:${project}:${key}`), project_id: id('p:' + project), worker_id: id('w:' + key) }));
  });

  // ---- purchases ----
  const paymentRow = (key: string, expense: string, project: string, [offset, amount, payer, method, fund]: Pay, initial: number, submission: string | null) =>
    insert('expense_payments', { id: id(`ep:${key}`), expense_id: expense, project_id: id('p:' + project), amount_minor: minor(amount), payer: who(payer), method, date: day(offset), initial, submission_id: submission, created_by: OWNER, created_at: stamp(offset), fund_project_id: fund ? id('p:' + fund) : null });

  type Purchase = { key: string; project: string; title: string; category?: string; phase?: string; day: number; status?: string; by?: string; payer?: string; method?: string; currency?: string; items?: Item[]; total?: number; shop?: string; pays?: Pay[]; note?: string; invoice?: string; reason?: string; submission?: string };
  const buy = (x: Purchase) => {
    const eid = id('e:' + x.key), pid = id('p:' + x.project), by = x.by ?? OWNER, status = x.status ?? 'approved', category = x.category ?? 'materials';
    const currency = x.currency ?? 'AMD', rate = currency === 'USD' ? USD : 1;
    const items: Item[] = x.items ?? [[x.title, '', '', '', x.shop ?? '', 1, x.total!]];
    const amount = items.reduce((s, i) => s + Math.round(i[5] * minor(i[6])), 0);
    const pays = x.pays ?? [];
    const paid = pays.reduce((s, p) => s + minor(p[1]), 0);
    const supplier = [...new Set(items.map(i => companyName[i[4]] ?? i[4]).filter(Boolean))].join(', ');
    const last = pays[pays.length - 1];
    insert('expenses', { id: eid, project_id: pid, description: x.title, supplier, category, phase: x.phase ?? 'general', amount_minor: amount, currency, rate, amd_minor: Math.round(amount * rate), paid_minor: paid, method: last?.[3] ?? x.method ?? 'bank', payer: who(last?.[2] ?? x.payer ?? LEVON), date: day(x.day), status, note: x.note ?? '', created_by: by, created_at: stamp(x.day), invoice_ref: x.invoice ?? '' });
    items.forEach(([name, type, maker, unit, shop, quantity, price], n) => insert('purchase_items', { id: id(`pi:${x.key}:${n}`), expense_id: eid, name, shop: companyName[shop] ?? shop, company_id: companyName[shop] ? id('c:' + shop) : null, quantity, unit_minor: minor(price), total_minor: Math.round(quantity * minor(price)), position: n, material_type: type, manufacturer: maker, unit }));
    pays.forEach((p, n) => paymentRow(`${x.key}:${n}`, eid, x.project, p, n === 0 ? 1 : 0, n === 0 ? x.submission ?? null : null));
    if (!x.submission) {
      event(x.day, x.project, eid, by, 'expense_submitted', { description: x.title });
      if (status === 'approved') event(x.day + 1, x.project, eid, OWNER, 'expense_approved', {});
      if (status === 'rejected') event(x.day + 1, x.project, eid, OWNER, 'expense_rejected', { reason: x.reason });
    }
    return eid;
  };

  // Cedar Street apartment: healthy and profitable; materials close to the limit.
  buy({ key: 'c-tiles', project: 'cedar', title: 'Bathroom and hallway tiles', phase: 'finishing', day: -38, invoice: 'PS-2041', by: SALES, items: [['Porcelain tile 60×60', 'Tile', 'Lori Ceramics', 'm²', 'stone', 62, 11800], ['Tile adhesive 25 kg', 'Adhesive', 'FixPro', 'bag', 'stone', 28, 4600], ['Grout 5 kg', 'Grout', 'FixPro', 'pack', 'stone', 6, 3900]], pays: [[-38, 500000, LEVON, 'cash'], [-20, 383800, MARIAM, 'bank']] });
  buy({ key: 'c-cable', project: 'cedar', title: 'Cables and breakers', phase: 'electrical', day: -52, items: [['Copper cable 3×2.5', 'Cable', 'Ararat Wire', 'm', 'volt', 420, 690], ['Copper cable 3×1.5', 'Cable', 'Ararat Wire', 'm', 'volt', 300, 480], ['Circuit breaker 16A', 'Breaker', 'Voltex', 'pcs', 'volt', 14, 3200]], pays: [[-52, 478600, TIGRAN, 'bank']] });
  buy({ key: 'c-base', project: 'cedar', title: 'Plaster, cement and putty', phase: 'rough', day: -60, items: [['Gypsum plaster 30 kg', 'Plaster', 'Basalt Mix', 'bag', 'colour', 95, 3400], ['Cement 50 kg', 'Cement', 'Basalt Mix', 'bag', 'North Gate Depot', 60, 3100], ['Finishing putty 20 kg', 'Putty', 'Basalt Mix', 'bag', 'colour', 40, 5200]], pays: [[-59, 717000, LEVON, 'cash']] });
  buy({ key: 'c-doors', project: 'cedar', title: 'Interior doors with frames', phase: 'finishing', day: -16, invoice: 'NTY-118', items: [['Oak veneer door', 'Door', 'North Timber', 'pcs', 'timber', 5, 168000]], pays: [[-16, 420000, TIGRAN, 'bank']], note: 'Half paid in advance, the rest on installation.' });
  buy({ key: 'c-skim', project: 'cedar', title: 'Plasterboard ceiling subcontract', category: 'subcontractors', phase: 'finishing', day: -25, total: 640000, shop: 'Level Ceiling Crew', pays: [[-24, 640000, LEVON, 'bank']] });
  buy({ key: 'c-lift', project: 'cedar', title: 'Debris removal and deliveries', category: 'transport', phase: 'demolition', day: -66, total: 145000, shop: 'City Haul', pays: [[-66, 145000, MARIAM, 'cash']] });
  buy({ key: 'c-light', project: 'cedar', title: 'Ceiling lights and switches', phase: 'electrical', day: -3, status: 'pending', by: SALES, payer: SALES, method: 'card', items: [['LED panel light', 'Lighting', 'Voltex', 'pcs', 'volt', 18, 7400], ['Switch, double', 'Switch', 'Voltex', 'pcs', 'volt', 16, 2100]] });

  // Brightdesk office: materials over budget, supplier debts, one purchase in USD.
  buy({ key: 'o-paint', project: 'office', title: 'Paint and primer for open space', phase: 'finishing', day: -21, invoice: 'CH-557', items: [['Interior paint 15 L', 'Paint', 'Sevan Coat', 'pcs', 'colour', 34, 28500], ['Primer 10 L', 'Primer', 'Sevan Coat', 'pcs', 'colour', 18, 12400]], pays: [[-21, 600000, MARIAM, 'card']] });
  buy({ key: 'o-cable', project: 'office', title: 'Network and power cabling', phase: 'electrical', day: -40, items: [['Copper cable 3×2.5', 'Cable', 'Ararat Wire', 'm', 'volt', 1400, 735], ['Network cable Cat6', 'Cable', 'Voltex', 'm', 'volt', 1100, 310], ['Circuit breaker 16A', 'Breaker', 'Voltex', 'pcs', 'volt', 36, 3350]], pays: [[-40, 900000, TIGRAN, 'bank']] });
  buy({ key: 'o-floor', project: 'office', title: 'Commercial vinyl flooring', phase: 'finishing', day: -18, currency: 'USD', invoice: 'INV-7731', items: [['Vinyl plank, commercial grade', 'Flooring', 'Nordfloor', 'm²', 'North Gate Depot', 310, 18.5]], pays: [[-18, 3000, TIGRAN, 'bank']], note: 'Imported order, rate fixed at the day of purchase.' });
  buy({ key: 'o-walls', project: 'office', title: 'Partition boards and profiles', phase: 'rough', day: -46, items: [['Plasterboard sheet', 'Board', 'Basalt Mix', 'pcs', 'North Gate Depot', 380, 3800], ['Metal profile 3 m', 'Profile', 'SteelRib', 'pcs', 'North Gate Depot', 520, 1250], ['Mineral wool pack', 'Insulation', 'Basalt Mix', 'pack', 'North Gate Depot', 60, 9800]], pays: [[-45, 2682000, LEVON, 'bank']] });
  buy({ key: 'o-glass', project: 'office', title: 'Glass meeting-room walls', category: 'subcontractors', phase: 'finishing', day: -12, total: 1380000, shop: 'ClearSpan Glazing', pays: [[-12, 700000, TIGRAN, 'bank']] });
  buy({ key: 'o-tools', project: 'office', title: 'Scaffold and lift rental', category: 'equipment', phase: 'general', day: -33, total: 420000, shop: 'RentRight Tools', pays: [[-33, 420000, MARIAM, 'cash']] });
  buy({ key: 'o-lamps', project: 'office', title: 'Linear office luminaires', phase: 'electrical', day: -5, status: 'pending', items: [['Linear LED luminaire', 'Lighting', 'Voltex', 'pcs', 'volt', 48, 21500]], pays: [[-5, 300000, TIGRAN, 'card']] });
  buy({ key: 'o-chairs', project: 'office', title: 'Kitchenette appliances', category: 'other', day: -9, status: 'rejected', by: SALES, payer: SALES, method: 'card', total: 540000, shop: 'Home Plaza', reason: 'Appliances are bought by the client under the contract.' });

  // Linden Court bathroom: just started.
  buy({ key: 'b-pipes', project: 'bath', title: 'Pipes, valves and fittings', phase: 'plumbing', day: -10, by: SALES, items: [['PPR pipe 25 mm', 'Pipe', 'AquaFlow', 'm', 'aqua', 46, 720], ['Ball valve 3/4"', 'Valve', 'AquaFlow', 'pcs', 'aqua', 8, 2900], ['Fitting set', 'Fittings', 'AquaFlow', 'box', 'aqua', 3, 14500]], pays: [[-10, 99820, SALES, 'cash']] });
  buy({ key: 'b-tiles', project: 'bath', title: 'Wall and floor tiles', phase: 'finishing', day: -6, items: [['Porcelain tile 60×60', 'Tile', 'Lori Ceramics', 'm²', 'stone', 28, 12600], ['Tile adhesive 25 kg', 'Adhesive', 'FixPro', 'bag', 'stone', 12, 4950]], pays: [[-6, 200000, LEVON, 'bank']] });
  buy({ key: 'b-sanitary', project: 'bath', title: 'Bathtub, toilet and basin', phase: 'plumbing', day: -2, status: 'pending', by: SALES, payer: SALES, method: 'bank', items: [['Acrylic bathtub 170 cm', 'Sanitary', 'Lumen Bath', 'pcs', 'aqua', 1, 185000], ['Wall-hung toilet', 'Sanitary', 'Lumen Bath', 'pcs', 'aqua', 1, 128000], ['Basin with cabinet', 'Sanitary', 'Lumen Bath', 'pcs', 'aqua', 1, 96000]] });
  buy({ key: 'b-wrong', project: 'bath', title: 'Mirror cabinet', phase: 'finishing', day: -4, status: 'rejected', by: SALES, payer: SALES, method: 'cash', total: 64000, shop: 'Home Plaza', reason: 'Wrong size. Attach the new quote and send again.' });

  // Hillview house: on hold, salaries partly paid with Cedar Street money.
  buy({ key: 'h-roof', project: 'house', title: 'Roof insulation and membrane', phase: 'rough', day: -80, items: [['Mineral wool pack', 'Insulation', 'Basalt Mix', 'pack', 'North Gate Depot', 140, 10400], ['Roof membrane roll', 'Membrane', 'SteelRib', 'pcs', 'North Gate Depot', 22, 31000]], pays: [[-79, 2138000, LEVON, 'bank']] });
  buy({ key: 'h-heat', project: 'house', title: 'Underfloor heating system', phase: 'plumbing', day: -68, currency: 'USD', items: [['Heating pipe 16 mm', 'Pipe', 'AquaFlow', 'm', 'aqua', 900, 1.1], ['Manifold, 8 circuits', 'Manifold', 'AquaFlow', 'pcs', 'aqua', 2, 240]], pays: [[-67, 1470, TIGRAN, 'bank']] });
  buy({ key: 'h-screed', project: 'house', title: 'Machine screed', category: 'subcontractors', phase: 'rough', day: -58, total: 1150000, shop: 'FlatFloor Team', pays: [[-57, 600000, LEVON, 'cash']] });

  // Orchard Lane kitchen: finished and profitable.
  buy({ key: 'k-cab', project: 'kitchen', title: 'Kitchen cabinets and worktop', phase: 'finishing', day: -105, items: [['Cabinet set, made to measure', 'Furniture', 'North Timber', 'pcs', 'timber', 1, 1240000], ['Stone worktop', 'Worktop', 'Lori Ceramics', 'm', 'stone', 4.5, 78000]], pays: [[-104, 1000000, TIGRAN, 'bank'], [-70, 591000, TIGRAN, 'bank']] });
  buy({ key: 'k-tiles', project: 'kitchen', title: 'Splashback tiles', phase: 'finishing', day: -98, items: [['Porcelain tile 60×60', 'Tile', 'Lori Ceramics', 'm²', 'stone', 12, 10900], ['Tile adhesive 25 kg', 'Adhesive', 'FixPro', 'bag', 'stone', 5, 4300]], pays: [[-98, 152300, MARIAM, 'cash']] });
  buy({ key: 'k-water', project: 'kitchen', title: 'Sink and mixer tap', phase: 'plumbing', day: -92, total: 215000, shop: 'aqua', pays: [[-92, 215000, MARIAM, 'card']] });

  // Apricot Corner café: finished at a loss (rework and rush orders).
  buy({ key: 'a-floor', project: 'cafe', title: 'Terrazzo floor tiles', phase: 'finishing', day: -112, items: [['Terrazzo tile', 'Tile', 'Lori Ceramics', 'm²', 'stone', 96, 16800], ['Tile adhesive 25 kg', 'Adhesive', 'FixPro', 'bag', 'stone', 45, 4450]], pays: [[-111, 1813050, TIGRAN, 'bank']] });
  buy({ key: 'a-redo', project: 'cafe', title: 'Replacement tiles after water damage', phase: 'finishing', day: -72, items: [['Terrazzo tile', 'Tile', 'Lori Ceramics', 'm²', 'stone', 40, 18900]], pays: [[-72, 756000, LEVON, 'bank']], note: 'A burst pipe damaged part of the new floor.' });
  buy({ key: 'a-bar', project: 'cafe', title: 'Bar counter and shelving', category: 'subcontractors', phase: 'finishing', day: -86, total: 1320000, shop: 'timber', pays: [[-85, 1320000, TIGRAN, 'bank']] });
  buy({ key: 'a-vent', project: 'cafe', title: 'Ventilation rework', category: 'subcontractors', phase: 'rough', day: -64, total: 690000, shop: 'AirPath Service', pays: [[-63, 400000, LEVON, 'bank']] });
  buy({ key: 'a-paint', project: 'cafe', title: 'Decorative paint', phase: 'finishing', day: -76, items: [['Interior paint 15 L', 'Paint', 'Sevan Coat', 'pcs', 'colour', 9, 26900], ['Primer 10 L', 'Primer', 'Sevan Coat', 'pcs', 'colour', 5, 11800]], pays: [[-75, 301100, MARIAM, 'cash']] });

  // ---- fixed salary agreements: agreed, accepted work (the cost) and instalments ----
  const agreement = (key: string, project: string, worker: string, task: string, agreed: number, accepted: number, since: number, pays: [Pay, string | null][], note = '') => {
    const gid = id('g:' + key), pid = id('p:' + project);
    insert('salary_agreements', { id: gid, project_id: pid, worker_id: id('w:' + worker), task, agreed_minor: minor(agreed), accepted_minor: minor(accepted), currency: 'AMD', rate: 1, note, created_by: OWNER, created_at: stamp(since) });
    event(since, project, gid, OWNER, 'agreement_created', { description: task, agreed: minor(agreed), currency: 'AMD' });
    if (accepted) event(since + 8, project, gid, OWNER, 'work_accepted', { before: 0, accepted: minor(accepted), currency: 'AMD' });
    pays.forEach(([[offset, amount, payer, method, fund], submission], n) => {
      insert('salary_payments', { id: id(`sp:${key}:${n}`), agreement_id: gid, project_id: pid, amount_minor: minor(amount), payer: who(payer), method, date: day(offset), submission_id: submission, created_by: OWNER, created_at: stamp(offset), fund_project_id: fund ? id('p:' + fund) : null });
      event(offset, project, gid, OWNER, 'salary_payment', { amount: minor(amount), currency: 'AMD', payer: who(payer), method, date: day(offset) });
    });
    return gid;
  };
  agreement('c-tile', 'cedar', 'armen', 'Bathroom and hallway tiling', 850000, 600000, -34, [[[-24, 300000, LEVON, 'cash'], null], [[-10, 200000, LEVON, 'cash'], null]]);
  const cedarElectric = agreement('c-elec', 'cedar', 'sargis', 'Full rewiring and panel', 780000, 780000, -62, [[[-45, 400000, TIGRAN, 'bank'], null], [[-8, 180000, TIGRAN, 'bank'], id('s:salary')]]);
  agreement('c-paint', 'cedar', 'artur', 'Wall painting, all rooms', 520000, 0, -9, [[[-7, 100000, LEVON, 'cash'], null]], 'Advance paid before work starts.');
  agreement('o-elec', 'office', 'sargis', 'Office power and data points', 1650000, 1200000, -44, [[[-30, 600000, TIGRAN, 'bank'], null], [[-14, 400000, TIGRAN, 'bank'], null]]);
  agreement('o-paint', 'office', 'artur', 'Painting open space and meeting rooms', 980000, 500000, -20, [[[-6, 500000, MARIAM, 'cash'], null]]);
  agreement('o-carp', 'office', 'samvel', 'Reception desk and shelving', 720000, 300000, -26, [[[-15, 200000, LEVON, 'cash'], null]]);
  agreement('b-plumb', 'bath', 'gagik', 'Bathroom plumbing', 320000, 120000, -12, [[[-5, 100000, SALES, 'cash'], null]]);
  agreement('h-carp', 'house', 'samvel', 'Roof timber and stairs', 2400000, 1500000, -88, [[[-70, 800000, LEVON, 'bank'], null], [[-50, 500000, LEVON, 'bank', 'cedar'], null]], 'Second instalment borrowed from the Cedar Street project.');
  agreement('h-plumb', 'house', 'gagik', 'Heating and water lines', 1300000, 650000, -66, [[[-55, 650000, TIGRAN, 'bank'], null]]);
  agreement('k-all', 'kitchen', 'armen', 'Kitchen tiling and fitting', 640000, 640000, -100, [[[-80, 300000, MARIAM, 'cash'], null], [[-64, 340000, MARIAM, 'cash'], null]]);
  agreement('k-plumb', 'kitchen', 'gagik', 'Kitchen water and drain', 180000, 180000, -95, [[[-82, 180000, MARIAM, 'cash'], null]]);
  agreement('a-elec', 'cafe', 'sargis', 'Café lighting and wiring', 760000, 760000, -118, [[[-90, 500000, TIGRAN, 'bank'], null], [[-60, 260000, TIGRAN, 'bank'], null]]);
  agreement('a-paint', 'cafe', 'artur', 'Painting, including repairs after the leak', 640000, 640000, -90, [[[-55, 500000, LEVON, 'cash'], null]]);

  // ---- quick payments: waiting, confirmed in each of the three ways, removed, and a likely duplicate ----
  const submission = (key: string, project: string, kind: string, comment: string, amount: number, offset: number, by: string, extra: Record<string, unknown> = {}) => {
    const sid = id('s:' + key);
    insert('submissions', { id: sid, project_id: id('p:' + project), kind, comment, amount_minor: minor(amount), currency: 'AMD', rate: 1, method: 'cash', payer: nameOf[by], date: day(offset), source: 'web', status: 'pending', outcome: '', reason: '', submitted_by: by, created_at: stamp(offset), ...extra });
    event(offset, project, sid, by, 'submission_created', { kind, description: comment, amount: minor(amount), currency: 'AMD' });
    return sid;
  };
  const reviewed = (offset: number, outcome: string, extra: Record<string, unknown> = {}) => ({ status: 'confirmed', outcome, reviewed_by: OWNER, reviewed_at: stamp(offset), ...extra });

  // 1. confirmed as a new purchase
  const sandKey = id('s:sand'), sandExpense = id('e:s-sand');
  buy({ key: 's-sand', project: 'cedar', title: 'Sand and cement for the balcony floor', phase: 'rough', day: -13, by: COORD, total: 86000, pays: [[-13, 86000, nameOf[COORD], 'cash']], submission: sandKey });
  submission('sand', 'cedar', 'material', 'Sand and cement for the balcony floor', 86000, -13, COORD, reviewed(-12, 'new_expense', { expense_id: sandExpense }));
  event(-12, 'cedar', sandKey, OWNER, 'submission_confirmed', { mode: 'new' });
  event(-12, 'cedar', sandExpense, OWNER, 'expense_from_submission', { description: 'Sand and cement for the balcony floor', amount: minor(86000), currency: 'AMD', payer: nameOf[COORD], method: 'cash', date: day(-13) });
  // 2. confirmed as a payment toward an existing purchase
  const paintKey = id('s:paint'), paintExpense = id('e:o-paint');
  submission('paint', 'office', 'material', 'Rest of the paint order, Colour House', 192200, -8, SALES, reviewed(-7, 'payment', { expense_id: paintExpense }));
  paymentRow('o-paint:quick', paintExpense, 'office', [-8, 192200, nameOf[SALES], 'cash'], 0, paintKey);
  out.push(db.prepare('UPDATE expenses SET paid_minor=paid_minor+?,payer=?,method=? WHERE id=?').bind(minor(192200), nameOf[SALES], 'cash', paintExpense));
  event(-7, 'office', paintKey, OWNER, 'submission_confirmed', { mode: 'expense', description: 'Paint and primer for open space' });
  // 3. confirmed as a salary instalment (its payment row is part of the rewiring agreement above)
  submission('salary', 'cedar', 'salary', 'Sargis, rewiring instalment', 180000, -8, COORD, reviewed(-7, 'salary_payment', { agreement_id: cedarElectric, payer: TIGRAN, method: 'bank' }));
  event(-7, 'cedar', id('s:salary'), OWNER, 'submission_confirmed', { mode: 'agreement', description: 'Full rewiring and panel' });
  // removed with a reason
  const removed = submission('removed', 'office', 'material', 'Coffee and snacks for the crew', 14500, -11, COORD, { status: 'removed', reason: 'Not a project cost. Claim it from petty cash instead.', reviewed_by: OWNER, reviewed_at: stamp(-10) });
  event(-10, 'office', removed, OWNER, 'submission_removed', { reason: 'Not a project cost. Claim it from petty cash instead.' });
  submission('removed2', 'cedar', 'material', 'Drill bits (entered twice)', 9800, -19, SALES, { status: 'removed', reason: 'Same receipt was already confirmed.', reviewed_by: OWNER, reviewed_at: stamp(-18) });
  // waiting for leadership, including a likely duplicate
  submission('p1', 'bath', 'material', 'Waterproofing membrane and tape', 48500, -1, COORD);
  submission('p2', 'bath', 'material', 'Waterproofing membrane, receipt from Pink Stone', 48500, -1, SALES);
  submission('p3', 'cedar', 'salary', 'Armen, tiling instalment', 100000, 0, COORD);
  submission('p4', 'office', 'material', 'Cable trays and clips', 73200, -2, SALES, { method: 'card' });
  submission('p5', 'cedar', 'material', 'Silicone and masking tape', 12800, 0, SALES);

  // ---- client payments ----
  const receipt = (key: string, project: string, title: string, amount: number, offset: number, status = 'confirmed', currency = 'AMD', method = 'bank') => {
    const rid = id('r:' + key), rate = currency === 'USD' ? USD : 1;
    insert('receipts', { id: rid, project_id: id('p:' + project), description: title, amount_minor: minor(amount), currency, rate, amd_minor: minor(amount * rate), date: day(offset), method, status, reference: `TR-RC-${key.toUpperCase()}`, created_by: OWNER, created_at: stamp(offset) });
    event(offset, project, rid, OWNER, 'receipt_submitted', { description: title, amount: minor(amount), currency });
    if (status !== 'pending') event(offset + 1 > 0 ? 0 : offset + 1, project, rid, OWNER, 'receipt_' + status, {});
  };
  receipt('c1', 'cedar', 'Deposit under contract', 3900000, -68);
  receipt('c2', 'cedar', 'Second stage, rough works', 3100000, -30);
  receipt('c3', 'cedar', 'Part of the third stage', 800000, -4);
  receipt('o1', 'office', 'Deposit under contract', 11000, -52, 'confirmed', 'USD');
  receipt('o2', 'office', 'Partition walls milestone', 2500000, -28);
  receipt('o3', 'office', 'Flooring milestone', 1800000, -1, 'pending');
  receipt('b1', 'bath', 'Deposit under contract', 1200000, -13);
  receipt('h1', 'house', 'Deposit under contract', 5500000, -92);
  receipt('h2', 'house', 'Roof stage', 2000000, -60);
  receipt('k1', 'kitchen', 'Deposit under contract', 2000000, -148);
  receipt('k2', 'kitchen', 'Final payment on handover', 2100000, -60);
  receipt('a1', 'cafe', 'Deposit under contract', 2600000, -138);
  receipt('a2', 'cafe', 'Second stage', 1800000, -80);
  receipt('a3', 'cafe', 'Disputed extra works', 400000, -35, 'rejected');

  const instalment = (project: string, n: number, title: string, amount: number, due: number) =>
    insert('payment_schedule', { id: id(`ps:${project}:${n}`), project_id: id('p:' + project), title, amount_minor: minor(amount), due_date: day(due), created_by: OWNER, created_at: stamp(-60 + n) });
  instalment('cedar', 1, 'Deposit', 3900000, -68); instalment('cedar', 2, 'Rough works accepted', 3100000, -30); instalment('cedar', 3, 'Finishing stage', 1900000, 9); instalment('cedar', 4, 'Handover', 900000, 40);
  instalment('office', 1, 'Deposit', 4290000, -52); instalment('office', 2, 'Partition walls', 3600000, -24); instalment('office', 3, 'Flooring', 3600000, 6); instalment('office', 4, 'Handover', 3010000, 30);
  instalment('bath', 1, 'Deposit', 1200000, -13); instalment('bath', 2, 'Tiling complete', 1000000, 12); instalment('bath', 3, 'Handover', 700000, 32);
  instalment('house', 1, 'Deposit', 5500000, -92); instalment('house', 2, 'Roof stage', 3600000, -55); instalment('house', 3, 'Interior stage', 5500000, 45);
  instalment('cafe', 1, 'Deposit', 2600000, -138); instalment('cafe', 2, 'Second stage', 1800000, -80); instalment('cafe', 3, 'Handover', 800000, -38);

  instalment('kitchen', 1, 'Deposit', 2000000, -148); instalment('kitchen', 2, 'Handover', 2100000, -62);

  // ---- cash handed to staff and returned ----
  const transfer = (key: string, person: string, kind: string, amount: number, offset: number, note: string) => {
    const tid = id('t:' + key);
    insert('transfers', { id: tid, person, kind, amount_minor: minor(amount), method: 'cash', date: day(offset), note, created_by: OWNER, created_at: stamp(offset) });
    event(offset, null, tid, OWNER, 'transfer_' + kind, { name: person, amount: minor(amount), currency: 'AMD', payer: person, method: 'cash', date: day(offset) });
  };
  transfer('l1', LEVON, 'given', 3000000, -61, 'Site cash for materials and crews');
  transfer('l2', LEVON, 'given', 1000000, -27, 'Top-up');
  transfer('m1', MARIAM, 'given', 2200000, -82, 'Kitchen and café purchases');
  transfer('l3', LEVON, 'given', 3900000, -80, 'Roof and screed works');
  transfer('l4', LEVON, 'given', 3500000, -46, 'Partition walls order');
  transfer('m3', MARIAM, 'given', 1350000, -100, 'Kitchen purchases');
  transfer('t1', TIGRAN, 'given', 4800000, -139, 'Supplier payments, café and kitchen');
  transfer('t2', TIGRAN, 'given', 4000000, -82, 'Supplier and crew payments');
  transfer('t3', TIGRAN, 'given', 3600000, -41, 'Office fit-out suppliers');
  transfer('m2', MARIAM, 'returned', 150000, -34, 'Unused cash');
  transfer('s1', nameOf[SALES], 'given', 250000, -11, 'Bathroom purchases');
  transfer('c1', nameOf[COORD], 'given', 100000, -15, 'Small site purchases');

  // ---- sample documents shipped in seed-files/ ----
  const doc = (file: string, name: string, mime: string, kind: string, project: string, offset: number, link: { expense?: string; submission?: string } = {}, by = OWNER) => {
    let size = 1024;
    try { size = statSync(path.join(process.cwd(), 'seed-files', file)).size; } catch { /* shown with a nominal size */ }
    insert('documents', { id: id('d:' + file + project + (link.expense ?? link.submission ?? '')), project_id: id('p:' + project), expense_id: link.expense ? id('e:' + link.expense) : null, submission_id: link.submission ? id('s:' + link.submission) : null, name, mime, size, kind, object_key: 'seed/' + file, created_by: by, created_at: stamp(offset) });
  };
  doc('contract-cedar.pdf', 'Contract - Cedar Street.pdf', 'application/pdf', 'contract', 'cedar', -70);
  doc('contract-office.pdf', 'Contract - Brightdesk office.pdf', 'application/pdf', 'contract', 'office', -55);
  doc('receipt-tiles.png', 'Receipt PS-2041.png', 'image/png', 'receipt', 'cedar', -38, { expense: 'c-tiles' }, SALES);
  doc('receipt-cable.png', 'Receipt Volt Corner.png', 'image/png', 'receipt', 'cedar', -52, { expense: 'c-cable' });
  doc('receipt-paint.png', 'Receipt CH-557.png', 'image/png', 'receipt', 'office', -21, { expense: 'o-paint' });
  doc('receipt-pipes.png', 'Receipt AquaLine.png', 'image/png', 'receipt', 'bath', -10, { expense: 'b-pipes' }, SALES);
  doc('receipt-membrane.png', 'Receipt waterproofing.png', 'image/png', 'receipt', 'bath', -1, { submission: 'p1' }, COORD);
  doc('photo-bathroom.png', 'Site photo - bathroom (illustration).png', 'image/png', 'photo', 'bath', -3);
  doc('photo-office.png', 'Site photo - open space (illustration).png', 'image/png', 'photo', 'office', -8);
  doc('contract-kitchen.pdf', 'Contract - Orchard Lane kitchen.pdf', 'application/pdf', 'contract', 'kitchen', -150);
  doc('contract-cafe.pdf', 'Contract - Apricot Corner cafe.pdf', 'application/pdf', 'contract', 'cafe', -140);
  doc('estimate-house.csv', 'Estimate - Hillview house.csv', 'text/csv', 'other', 'house', -96);

  event(0, null, 'demo', nameOf[OWNER], 'demo_created');
  out.push(db.prepare("INSERT INTO meta (key,value) VALUES ('seeded_day',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(today));
  return out;
}
