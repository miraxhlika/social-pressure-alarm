// Runs every migration in a real Postgres 17 (PGlite) and checks blocking and reporting as the
// real roles, so row level security is in force. Run it with `npm run test:database`.
import { PGlite, type Transaction } from 'npm:@electric-sql/pglite@0.4.6';
import { pgcrypto } from 'npm:@electric-sql/pglite@0.4.6/contrib/pgcrypto';

const MIGRATIONS = new URL('../migrations/', import.meta.url);
const BLOCK_MIGRATION = '20261225100000_block_and_report.sql';
const REPORT_ALERT_MIGRATION = '20261226090000_report_alerts.sql';

type Row = Record<string, unknown>;
type Role = 'anon' | 'authenticated' | 'service_role';

/** Distinct names and ids, so a leak shows up anywhere in an answer. */
const PEOPLE = {
  olive: '0000000a-0000-4000-8000-000000000001',
  ana: '0000000a-0000-4000-8000-000000000002',
  bruno: '0000000a-0000-4000-8000-000000000003',
  cleo: '0000000a-0000-4000-8000-000000000004',
  /** Was in the circle and left. */
  dmitri: '0000000a-0000-4000-8000-000000000005',
  /** Never in the circle. */
  xenia: '0000000a-0000-4000-8000-000000000006',
};
type Person = keyof typeof PEOPLE;
const MEMBERS: Person[] = ['olive', 'ana', 'bruno', 'cleo'];
const MISSING_CODE_ERROR = 'No circle matches that invite code.';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEquals(actual: unknown, expected: unknown, message = 'Values differ') {
  const [left, right] = [JSON.stringify(actual, null, 1), JSON.stringify(expected, null, 1)];

  if (left !== right) {
    // Answers can be long, so show them from just before the first difference.
    let start = 0;
    while (left?.[start] === right?.[start]) start += 1;
    const show = (text = 'nothing') => text.slice(Math.max(0, start - 200), start + 400);
    throw new Error(`${message}\nExpected ${show(right)}\nReceived ${show(left)}`);
  }
}

/** What a Supabase project has before the first migration, and PGlite doesn't. */
const SUPABASE_SETUP = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  create role supabase_auth_admin nologin noinherit;
  -- Hosted migrations don't run as a superuser, so a missing privilege shows up here.
  create role migrator nologin noinherit bypassrls;
  create schema auth authorization supabase_auth_admin;
  create table auth.users (id uuid primary key);
  alter table auth.users owner to supabase_auth_admin;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role, migrator;
  grant all on table auth.users to migrator;
  grant create on database postgres to migrator;
  alter schema public owner to migrator;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges for role migrator in schema public
    grant all on tables to anon, authenticated, service_role;
  alter default privileges for role migrator in schema public
    grant all on functions to anon, authenticated, service_role;
  alter default privileges for role migrator in schema public
    grant all on sequences to anon, authenticated, service_role;
  create schema cron authorization migrator;
  create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
  grant execute on function cron.schedule(text, text, text) to migrator;
`;
const PG_CRON_LINE = 'create extension if not exists pg_cron with schema pg_catalog;';

async function applyMigration(db: PGlite, name: string) {
  let sql = await Deno.readTextFile(new URL(name, MIGRATIONS));

  if (sql.includes('pg_cron')) {
    assert(sql.includes(PG_CRON_LINE), 'The pg_cron line changed, so update the stand-in for it');
    sql = sql.replace(PG_CRON_LINE, '');
  }

  try {
    await db.exec(`set role migrator; begin; ${sql}; commit; reset role;`);
  } catch (error) {
    throw new Error(`${name}: ${(error as Error).message}`);
  }
}

async function createDatabase() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_SETUP);
  const names = [...Deno.readDirSync(MIGRATIONS)].map((entry) => entry.name).sort();

  for (const name of names.filter((candidate) => candidate < BLOCK_MIGRATION)) {
    await applyMigration(db, name);
  }

  return db;
}

async function inRole<T>(db: PGlite, role: Role, userId: string, work: (tx: Transaction) => Promise<T>) {
  return (await db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await tx.exec(`set local role ${role}`);
    return await work(tx);
  })) as T;
}

/** What this person's app gets when it sends this. */
async function as(db: PGlite, person: Person, sql: string, params: unknown[] = []) {
  return await inRole(db, 'authenticated', PEOPLE[person], async (tx) => (await tx.query<Row>(sql, params)).rows);
}

/** Straight from the tables, past every rule. */
async function read(db: PGlite, sql: string, params: unknown[] = []) {
  return (await db.query<Row>(sql, params)).rows;
}

/** The outcome without keeping it. */
async function attempt(db: PGlite, role: Role, userId: string, sql: string, params: unknown[] = []) {
  try {
    return await inRole(db, role, userId, async (tx) => {
      const { affectedRows, rows } = await tx.query<Row>(sql, params);
      await tx.rollback();
      return { affectedRows, rows };
    });
  } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    return { code, message };
  }
}

async function attemptAs(db: PGlite, person: Person, sql: string, params: unknown[] = []) {
  return await attempt(db, 'authenticated', PEOPLE[person], sql, params);
}

async function getError(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    return (error as Error).message;
  }

  return null;
}

const CIRCLE = '0000000c-0000-4000-8000-000000000001';

async function getInviteCode(db: PGlite, circleId = CIRCLE) {
  return (await read(db, 'select invite_code from circles where id = $1', [circleId]))[0].invite_code as string;
}

async function createCircle(db: PGlite, id: string, name: string, owner: Person, members: Person[]) {
  await as(db, owner, 'insert into circles (id, owner_id, name) values ($1, $2, $3)', [id, PEOPLE[owner], name]);
  await as(db, owner, `insert into circle_memberships (circle_id, user_id, role) values ($1, $2, 'owner')`, [
    id,
    PEOPLE[owner],
  ]);

  for (const member of members) {
    await as(db, member, 'select * from join_circle_with_invite_code($1)', [await getInviteCode(db, id)]);
  }
}

function eventId(person: Person, outcome: 'confirmed' | 'missed') {
  return `${PEOPLE[person]}::routine-${person}::2026-12-0${outcome === 'confirmed' ? 1 : 2}T07:00:00.000Z`;
}

/** One shared clear and one shared miss, written the way the app does it. */
async function checkIn(db: PGlite, person: Person) {
  await as(
    db,
    person,
    `insert into user_alarms (
      user_id, id, label, expected_qr_payload, completion_method, hour, minute, repeat_schedule,
      grace_period_seconds, scheduled_for, social_settings
    ) values ($1, $2, $3, '', 'confirm', 7, 0, 'daily', 900, '2026-12-01T07:00:00Z', $4)`,
    [
      PEOPLE[person],
      `routine-${person}`,
      `Routine of ${person}`,
      { circleId: CIRCLE, shareSuccesses: true, shareMisses: true },
    ]
  );

  for (const [day, outcome] of [['01', 'confirmed'], ['02', 'missed']]) {
    await as(db, person, `select resolve_alarm_occurrence($1, $2, $3, $4, 1, '{"currentStreak": 2}')`, [
      `routine-${person}`,
      `2026-12-${day}T07:00:00Z`,
      outcome,
      `2026-12-${day}T07:05:00Z`,
    ]);
  }
}

const CHEER = 'insert into alarm_event_reactions (event_id, circle_id, actor_id) values ($1, $2, $3)';
const NUDGE = `insert into circle_nudges (alarm_event_id, circle_id, sender_user_id, recipient_user_id)
  values ($1, $2, $3, $4)`;

async function cheer(db: PGlite, from: Person, to: Person) {
  await as(db, from, CHEER, [eventId(to, 'confirmed'), CIRCLE, PEOPLE[from]]);
}

async function nudge(db: PGlite, from: Person, to: Person) {
  await as(db, from, NUDGE, [eventId(to, 'missed'), CIRCLE, PEOPLE[from], PEOPLE[to]]);
}

/** Olive runs Morning crew with Ana, Bruno and Cleo. Everyone has cheered and nudged everyone. */
async function seed(db: PGlite) {
  for (const [person, id] of Object.entries(PEOPLE) as [Person, string][]) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
    await as(db, person, `insert into profiles (id, display_name, handle, timezone) values ($1, $2, $3, 'UTC')`, [
      id,
      `Name of ${person}`,
      `handle_${person}`,
    ]);
  }

  await createCircle(db, CIRCLE, 'Morning crew', 'olive', ['ana', 'bruno', 'cleo', 'dmitri']);

  const everyone: Person[] = [...MEMBERS, 'dmitri'];
  for (const person of everyone) {
    await checkIn(db, person);
  }
  for (const from of everyone) {
    for (const to of everyone.filter((candidate) => candidate !== from)) {
      await cheer(db, from, to);
      await nudge(db, from, to);
    }
  }

  await as(db, 'dmitri', 'select leave_circle($1)', [CIRCLE]);
}

async function listEventIds(db: PGlite) {
  return (await read(db, 'select id from alarm_events order by id')).map((row) => row.id as string);
}

/** Every way the app, today's or an older one, reads other people. */
async function getReads(db: PGlite): Promise<Record<string, [string, unknown[]]>> {
  const [ids, code] = [await listEventIds(db), await getInviteCode(db)];

  return {
    feed: ['select * from list_visible_alarm_events(250, 0) order by event_id', []],
    'feed, limit only': ['select * from list_visible_alarm_events(limit_count => 250) order by event_id', []],
    events: ['select * from alarm_events order by id', []],
    'proof shares': ['select * from proof_shares order by id', []],
    memberships: ['select * from circle_memberships order by id', []],
    'member count': ['select count(*)::int from circle_memberships where circle_id = $1', [CIRCLE]],
    circles: ['select * from circles order by id', []],
    members: ['select * from list_circle_members($1)', [CIRCLE]],
    cheers: ['select * from alarm_event_reactions order by id', []],
    nudges: ['select * from circle_nudges order by id', []],
    'my nudges': ['select * from list_my_circle_nudges($1) order by alarm_event_id, sender_name', [ids]],
    invite: ['select * from get_circle_invite($1, $2)', [code, 'handle_bruno']],
    profiles: ['select * from profiles order by id', []],
    alarms: ['select * from user_alarms order by user_id, id', []],
  };
}

async function readEverything(db: PGlite, person: Person) {
  const answers: Record<string, Row[]> = {};

  for (const [name, [sql, params]] of Object.entries(await getReads(db))) {
    answers[name] = await as(db, person, sql, params);
  }

  return answers;
}

/** Fails if any answer names the hidden person, by id, name, handle or checkpoint. */
function assertHidden(answers: Record<string, Row[]>, hidden: Person) {
  for (const [name, rows] of Object.entries(answers)) {
    const text = JSON.stringify(rows);
    assert(!text.includes(PEOPLE[hidden]) && !text.includes(hidden), `${name} still shows ${hidden}: ${text}`);
  }
}

function assertVisible(answers: Record<string, Row[]>, shown: Person) {
  for (const name of ['feed', 'events', 'proof shares', 'memberships', 'members', 'cheers', 'nudges']) {
    assert(JSON.stringify(answers[name]).includes(PEOPLE[shown]), `${name} should show ${shown}`);
  }
}

async function block(db: PGlite, blocker: Person, blocked: Person) {
  await as(db, blocker, 'select block_user($1)', [PEOPLE[blocked]]);
}

async function unblock(db: PGlite, blocker: Person, blocked: Person) {
  await as(db, blocker, 'select unblock_user($1)', [PEOPLE[blocked]]);
}

async function listMembers(db: PGlite, circleId = CIRCLE) {
  const rows = await read(db, 'select user_id from circle_memberships where circle_id = $1 order by joined_at, id', [
    circleId,
  ]);
  return rows.map((row) => Object.entries(PEOPLE).find(([, id]) => id === row.user_id)?.[0]);
}

async function join(db: PGlite, person: Person, code: string) {
  return await as(db, person, 'select * from join_circle_with_invite_code($1)', [code]);
}

const seeded = await createDatabase();
await seed(seeded);
const beforeMigration = (await seeded.clone()) as PGlite;
await applyMigration(seeded, BLOCK_MIGRATION);
await applyMigration(seeded, REPORT_ALERT_MIGRATION);

function test(name: string, run: (db: PGlite) => Promise<void>) {
  Deno.test({
    name,
    fn: async () => {
      const db = (await seeded.clone()) as PGlite;
      try {
        await run(db);
      } finally {
        await db.close();
      }
    },
    // PGlite's engine keeps handles of its own.
    sanitizeOps: false,
    sanitizeResources: false,
  });
}

test('the migration can run twice and changes nothing for people without a block', async (db) => {
  await applyMigration(db, BLOCK_MIGRATION);

  for (const person of Object.keys(PEOPLE) as Person[]) {
    const [before, after] = [await readEverything(beforeMigration, person), await readEverything(db, person)];

    for (const name of Object.keys(before)) {
      assertEquals(after[name], before[name], `${name} changed for ${person}`);
    }
  }

  assertVisible(await readEverything(db, 'ana'), 'bruno');

  for (const [name, [sql, params]] of Object.entries(await getReads(db))) {
    assertEquals(
      await attempt(db, 'anon', '', sql, params),
      await attempt(beforeMigration, 'anon', '', sql, params),
      `${name} changed for signed-out people`
    );
  }
});

test('people can still start a circle', async (db) => {
  const id = '0000000c-0000-4000-8000-000000000009';
  await block(db, 'ana', 'bruno');
  await createCircle(db, id, 'New', 'ana', ['cleo']);
  assertEquals(await listMembers(db, id), ['ana', 'cleo']);
});

test('writes give the same results as before for people without a block', async (db) => {
  const ana = PEOPLE.ana;
  const code = await getInviteCode(db);
  const writes: Record<string, [Person, string, unknown[]]> = {
    'cheer again': ['ana', CHEER, [eventId('bruno', 'confirmed'), CIRCLE, ana]],
    'cheer your own': ['ana', CHEER, [eventId('ana', 'confirmed'), CIRCLE, ana]],
    'cheer something that does not exist': ['ana', CHEER, ['nothing', CIRCLE, ana]],
    'cheer from outside': ['xenia', CHEER, [eventId('bruno', 'confirmed'), CIRCLE, PEOPLE.xenia]],
    'take a cheer back': ['ana', 'delete from alarm_event_reactions where event_id = $1', [eventId('bruno', 'confirmed')]],
    'take a cheer back after they left': [
      'ana',
      'delete from alarm_event_reactions where event_id = $1',
      [eventId('dmitri', 'confirmed')],
    ],
    'nudge again': ['ana', NUDGE, [eventId('bruno', 'missed'), CIRCLE, ana, PEOPLE.bruno]],
    'nudge as someone else': ['ana', NUDGE, [eventId('bruno', 'missed'), CIRCLE, PEOPLE.cleo, PEOPLE.bruno]],
    mute: ['ana', 'update circle_memberships set notifications_enabled = false where circle_id = $1', [CIRCLE]],
    'delete check-ins': ['ana', 'delete from alarm_events', []],
    'save a check-in again': [
      'ana',
      `insert into alarm_events (id, user_id, alarm_id, alarm_label, outcome, resolved_at, occurrence_key, captured_at, circle_id)
        values ($1, $2, 'a', 'Renamed', 'confirmed', now(), 'a', now(), $3)
        on conflict (id) do update set alarm_label = excluded.alarm_label`,
      [eventId('ana', 'confirmed'), ana, CIRCLE],
    ],
    'join from outside': ['xenia', 'select name, role, member_count from join_circle_with_invite_code($1)', [code]],
    'join with a wrong code': ['xenia', 'select * from join_circle_with_invite_code($1)', ['aaaaaaaaaaaa']],
    'join with no code': ['xenia', 'select * from join_circle_with_invite_code($1)', [' ']],
    leave: ['ana', 'select leave_circle($1)', [CIRCLE]],
    'leave as the owner': ['olive', 'select leave_circle($1)', [CIRCLE]],
    'remove someone': ['olive', `select length(remove_circle_member($1, $2))`, [CIRCLE, ana]],
    'remove someone without owning': ['bruno', 'select remove_circle_member($1, $2)', [CIRCLE, ana]],
  };

  for (const [name, [person, sql, params]] of Object.entries(writes)) {
    assertEquals(
      await attemptAs(db, person, sql, params),
      await attemptAs(beforeMigration, person, sql, params),
      `"${name}" changed`
    );
  }
});

test('a block between two members hides them from each other and from nobody else', async (db) => {
  const cleoBefore = await readEverything(db, 'cleo');
  const oliveBefore = await readEverything(db, 'olive');
  await block(db, 'ana', 'bruno');

  const [ana, bruno] = [await readEverything(db, 'ana'), await readEverything(db, 'bruno')];
  assertHidden(ana, 'bruno');
  assertHidden(bruno, 'ana');
  assertVisible(ana, 'cleo');
  assertVisible(bruno, 'cleo');
  assertVisible(ana, 'ana');

  // Both stay, and each count matches the list next to it.
  assertEquals(await listMembers(db), ['olive', 'ana', 'bruno', 'cleo']);
  assertEquals([ana.members.length, ana['member count'][0].count], [3, 3]);
  assertEquals([bruno.members.length, bruno['member count'][0].count], [3, 3]);

  assertEquals(await readEverything(db, 'cleo'), cleoBefore, 'Cleo sees something else than before');
  assertEquals(await readEverything(db, 'olive'), oliveBefore, 'Olive sees something else than before');
});

test('neither can cheer or nudge the other, also when the event id is known', async (db) => {
  await db.exec('delete from alarm_event_reactions; delete from circle_nudges;');
  await block(db, 'ana', 'bruno');

  for (const [from, to] of [['ana', 'bruno'], ['bruno', 'ana']] as [Person, Person][]) {
    const cheered = await attemptAs(db, from, CHEER, [eventId(to, 'confirmed'), CIRCLE, PEOPLE[from]]);
    const nudged = await attemptAs(db, from, NUDGE, [eventId(to, 'missed'), CIRCLE, PEOPLE[from], PEOPLE[to]]);
    assertEquals([cheered, nudged].map((result) => 'code' in result && result.code), ['42501', '42501']);
  }

  await cheer(db, 'cleo', 'bruno');
  await nudge(db, 'cleo', 'bruno');
  await cheer(db, 'ana', 'cleo');
});

test('cheers and nudges between other people never point at the hidden person', async (db) => {
  await block(db, 'ana', 'bruno');
  const cheers = await as(db, 'ana', 'select event_id, actor_id from alarm_event_reactions');
  const nudges = await as(db, 'ana', 'select sender_user_id, recipient_user_id from circle_nudges');

  assert(!cheers.some((row) => row.event_id === eventId('bruno', 'confirmed')), 'Shows Cleo’s cheer for Bruno');
  assert(!cheers.some((row) => row.actor_id === PEOPLE.bruno), 'Shows Bruno’s cheer for Cleo');
  assert(cheers.some((row) => row.actor_id === PEOPLE.olive && row.event_id === eventId('cleo', 'confirmed')), 'Hides too much');
  assert(nudges.length > 0 && !JSON.stringify(nudges).includes(PEOPLE.bruno), 'Shows a nudge with Bruno');
});

test('an owner who blocks someone removes them from the circle for good', async (db) => {
  const oldCode = await getInviteCode(db);
  await block(db, 'olive', 'bruno');
  const newCode = await getInviteCode(db);

  assertEquals(await listMembers(db), ['olive', 'ana', 'cleo']);
  assert(newCode !== oldCode && /^[a-f0-9]{12}$/.test(newCode), 'The invite code should change');
  assertEquals(await read(db, 'select social_settings from user_alarms where user_id = $1', [PEOPLE.bruno]), [
    { social_settings: {} },
  ]);
  assertEquals(
    await read(db, 'select count(*)::int from alarm_events where user_id = $1 and circle_id is not null', [PEOPLE.bruno]),
    [{ count: 0 }]
  );
  assertHidden(await readEverything(db, 'olive'), 'bruno');

  assertEquals(await getError(join(db, 'bruno', 'aaaaaaaaaaaa')), MISSING_CODE_ERROR);
  assertEquals(await getError(join(db, 'bruno', oldCode)), MISSING_CODE_ERROR);
  assertEquals(await getError(join(db, 'bruno', newCode)), MISSING_CODE_ERROR);
  assertEquals(await as(db, 'bruno', 'select * from get_circle_invite($1, null)', [newCode]), []);

  // Blocking back must not turn that into the message that names a block.
  await block(db, 'bruno', 'olive');
  assertEquals(await getError(join(db, 'bruno', newCode)), MISSING_CODE_ERROR);
  assertEquals((await as(db, 'xenia', 'select member_count from get_circle_invite($1, null)', [newCode])).length, 1);
});

test('someone who blocks the owner leaves, and is told to unblock before joining again', async (db) => {
  const code = await getInviteCode(db);
  await block(db, 'ana', 'olive');

  assertEquals(await listMembers(db), ['olive', 'bruno', 'cleo']);
  assertEquals(await getInviteCode(db), code);
  assertHidden(await readEverything(db, 'olive'), 'ana');
  assertEquals(
    await getError(join(db, 'ana', code)),
    'You blocked the person who runs this circle. Unblock them in Settings to join.'
  );
  assertEquals(await listMembers(db), ['olive', 'bruno', 'cleo']);

  await unblock(db, 'ana', 'olive');
  assertEquals((await join(db, 'ana', code))[0].member_count, 4);
});

test('a block covers every circle the two share', async (db) => {
  const [runByAna, runByBruno] = ['0000000c-0000-4000-8000-000000000002', '0000000c-0000-4000-8000-000000000003'];
  await createCircle(db, runByAna, 'Ana’s', 'ana', ['bruno', 'cleo']);
  await createCircle(db, runByBruno, 'Bruno’s', 'bruno', ['ana', 'cleo']);
  const codes = [await getInviteCode(db, runByAna), await getInviteCode(db, runByBruno)];
  await block(db, 'ana', 'bruno');

  assertEquals(await listMembers(db, runByAna), ['ana', 'cleo']);
  assertEquals(await listMembers(db, runByBruno), ['bruno', 'cleo']);
  assert((await getInviteCode(db, runByAna)) !== codes[0], 'Ana’s invite code should change');
  assertEquals(await getInviteCode(db, runByBruno), codes[1]);
  assertEquals(await listMembers(db), ['olive', 'ana', 'bruno', 'cleo']);
});

test('someone hidden can still join a circle run by a third person', async (db) => {
  await as(db, 'bruno', 'select leave_circle($1)', [CIRCLE]);
  await block(db, 'ana', 'bruno');
  assertEquals((await join(db, 'bruno', await getInviteCode(db)))[0].member_count, 3);
  assertHidden(await readEverything(db, 'ana'), 'bruno');
});

test('a new owner and someone they have a block with don’t stay in one circle', async (db) => {
  await block(db, 'bruno', 'ana');
  assertEquals(await as(db, 'olive', 'select leave_circle($1) as result', [CIRCLE]), [{ result: 'left' }]);
  assertEquals(await listMembers(db), ['ana', 'cleo']);
  assertEquals(await read(db, 'select owner_id from circles where id = $1', [CIRCLE]), [{ owner_id: PEOPLE.ana }]);
  assertEquals(await read(db, `select user_id from circle_memberships where role = 'owner'`), [{ user_id: PEOPLE.ana }]);
  assertEquals(await read(db, 'select social_settings from user_alarms where user_id = $1', [PEOPLE.bruno]), [
    { social_settings: {} },
  ]);
});

test('the same when the owner deletes their account', async (db) => {
  await block(db, 'ana', 'bruno');
  await db.query(`set role supabase_auth_admin`);
  await db.query('delete from auth.users where id = $1', [PEOPLE.olive]);
  await db.query('reset role');
  assertEquals(await listMembers(db), ['ana', 'cleo']);
});

test('unblocking brings back what was hidden, unless the other person blocked too', async (db) => {
  const before = await readEverything(db, 'ana');
  await block(db, 'ana', 'bruno');
  await block(db, 'ana', 'bruno');
  await block(db, 'bruno', 'ana');
  await unblock(db, 'ana', 'bruno');
  assertHidden(await readEverything(db, 'ana'), 'bruno');
  assertHidden(await readEverything(db, 'bruno'), 'ana');

  await unblock(db, 'bruno', 'ana');
  assertEquals(await readEverything(db, 'ana'), before, 'Something didn’t come back');

  // Someone else's block isn't theirs to lift.
  await block(db, 'ana', 'bruno');
  await unblock(db, 'bruno', 'ana');
  assertHidden(await readEverything(db, 'bruno'), 'ana');
});

test('the blocked list keeps the old name and gives nothing away', async (db) => {
  const list = async (person: Person) =>
    (await as(db, person, 'select display_name, handle, shared_circle_ids from list_blocked_people()'))[0];
  await block(db, 'ana', 'bruno');
  await as(db, 'bruno', `update profiles set display_name = 'You can’t hide' where id = $1`, [PEOPLE.bruno]);
  assertEquals(await list('ana'), {
    display_name: 'Name of bruno',
    handle: 'handle_bruno',
    shared_circle_ids: [CIRCLE],
  });
  assertEquals(await list('bruno'), undefined);

  // Blocking back, or someone never met, reveals neither a name nor a circle.
  const nameless = { display_name: 'Someone you blocked', handle: '', shared_circle_ids: [] };
  await block(db, 'bruno', 'ana');
  assertEquals(await list('bruno'), nameless);
  await block(db, 'xenia', 'ana');
  assertEquals(await list('xenia'), nameless);
});

test('blocking and reporting yourself, nobody or someone gone is refused', async (db) => {
  const gone = '0000000a-0000-4000-8000-00000000000f';
  assertEquals(await getError(as(db, 'ana', 'select block_user($1)', [PEOPLE.ana])), 'Choose someone else to block.');
  assertEquals(await getError(as(db, 'ana', 'select block_user(null)')), 'Choose someone else to block.');
  assertEquals(await getError(as(db, 'ana', 'select block_user($1)', [gone])), 'That account no longer exists.');
  assertEquals(
    await getError(as(db, 'ana', `select report_user(gen_random_uuid(), $1, 'spam')`, [PEOPLE.ana])),
    'Choose someone else to report.'
  );
  assertEquals(
    await getError(as(db, 'ana', `select report_user(gen_random_uuid(), $1, 'spam')`, [gone])),
    'That account no longer exists.'
  );
});

const REPORT = 'select report_user($1, $2, $3, $4, $5, $6)';

function reportId(index: number) {
  return `0000000e-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

test('deleting either account leaves no block or report behind', async (db) => {
  for (const person of ['ana', 'bruno'] as const) {
    const copy = (await db.clone()) as PGlite;
    await block(copy, 'ana', 'bruno');
    await as(copy, 'ana', REPORT, [reportId(1), PEOPLE.bruno, 'spam', null, CIRCLE, eventId('bruno', 'missed')]);
    await copy.query('delete from auth.users where id = $1', [PEOPLE[person]]);
    assertEquals(
      await read(copy, `select (select count(*)::int from user_blocks) as blocks,
        (select count(*)::int from content_reports) as reports`),
      [{ blocks: 0, reports: 0 }]
    );
    await copy.close();
  }
});

test('the app can’t reach blocks, reports or the helpers directly', async (db) => {
  await block(db, 'ana', 'bruno');
  await as(db, 'ana', REPORT, [reportId(1), PEOPLE.bruno, 'spam', null, null, null]);
  const refused = [
    'select * from user_blocks',
    `insert into user_blocks (blocker_id, blocked_id) values (auth.uid(), '${PEOPLE.cleo}')`,
    'delete from user_blocks',
    'select * from content_reports',
    'delete from content_reports',
    'select * from open_reports',
    `select * from list_ids_blocked_with('${PEOPLE.ana}')`,
    `select private.is_blocked_between('${PEOPLE.ana}', '${PEOPLE.bruno}')`,
    `select private.shares_circle('${PEOPLE.ana}', '${PEOPLE.bruno}')`,
    `select end_circle_membership('${CIRCLE}', '${PEOPLE.ana}')`,
  ];

  for (const sql of refused) {
    for (const role of ['authenticated', 'anon'] as const) {
      const result = await attempt(db, role, role === 'anon' ? '' : PEOPLE.bruno, sql);
      assertEquals('code' in result && result.code, '42501', `${role}: ${sql}`);
    }
  }

  for (const sql of [
    `select block_user('${PEOPLE.cleo}')`,
    `select unblock_user('${PEOPLE.cleo}')`,
    'select * from list_blocked_people()',
    `select report_user('${reportId(2)}', '${PEOPLE.cleo}', 'spam')`,
    'select private.hidden_user_ids()',
    `select private.event_owner_id('${eventId('bruno', 'missed')}')`,
  ]) {
    const result = await attempt(db, 'anon', '', sql);
    assertEquals('code' in result && result.code, '42501', `anon: ${sql}`);
  }

  // Signed out, a table with rules answers with nothing rather than an error.
  const events = await attempt(db, 'anon', '', 'select * from alarm_events');
  assertEquals('rows' in events && events.rows, []);
});

test('the server functions can look up blocks in both directions', async (db) => {
  await block(db, 'ana', 'bruno');
  await block(db, 'cleo', 'ana');
  const lookUp = async (person: Person) => {
    const result = await attempt(db, 'service_role', '', 'select * from list_ids_blocked_with($1) order by user_id', [
      PEOPLE[person],
    ]);
    assert('rows' in result, JSON.stringify(result));
    return result.rows;
  };

  assertEquals(await lookUp('ana'), [{ user_id: PEOPLE.bruno }, { user_id: PEOPLE.cleo }]);
  assertEquals(await lookUp('bruno'), [{ user_id: PEOPLE.ana }]);
  assertEquals(await lookUp('olive'), []);
});

test('a report sent twice is one report, with what the reporter saw', async (db) => {
  const params = [reportId(1), PEOPLE.bruno, 'offensive', '  Rude label  ', CIRCLE, eventId('bruno', 'missed')];
  await as(db, 'ana', REPORT, params);
  await as(db, 'ana', REPORT, params);
  await as(db, 'cleo', REPORT, [reportId(2), PEOPLE.bruno, 'spam', ' ', null, null]);

  const reports = await read(db, 'select * from open_reports order by created_at');
  assertEquals(reports.length, 2);
  assertEquals(
    [reports[0].reason, reports[0].details, reports[0].reported_handle_now, reports[0].reporter_handle],
    ['offensive', 'Rude label', 'handle_bruno', 'handle_ana']
  );
  assertEquals(Number(reports[0].people_reporting), 2);
  const { resolvedAt: _resolvedAt, ...snapshot } = reports[0].snapshot as Row;
  assertEquals(Object.entries(snapshot).sort(), [
    ['checkpointLabel', 'Routine of bruno'],
    ['circleName', 'Morning crew'],
    ['displayName', 'Name of bruno'],
    ['handle', 'handle_bruno'],
    ['outcome', 'missed'],
    ['runsCircle', false],
    ['sharedCircle', true],
  ]);
  assertEquals(reports[1].details, null);
  const unknownReason = await getError(as(db, 'ana', REPORT, [reportId(3), PEOPLE.bruno, 'rude', null, null, null]));
  assert(unknownReason?.includes('content_reports_reason_check'), `Received ${unknownReason}`);
});

test('the alert job finds each open report once, and still can after a failed send', async (db) => {
  for (const index of [1, 2, 3]) {
    await as(db, 'ana', REPORT, [reportId(index), PEOPLE.bruno, 'spam', null, null, null]);
  }
  await db.query(`update content_reports set status = 'dismissed', handled_at = now() where id = $1`, [reportId(3)]);
  const findWaiting = async () =>
    await inRole(
      db,
      'service_role',
      '',
      async (tx) =>
        (
          await tx.query<Row>(
            `select id from content_reports where status = 'open' and owner_alerted_at is null order by id`
          )
        ).rows
    );

  assertEquals(await findWaiting(), [{ id: reportId(1) }, { id: reportId(2) }]);
  await inRole(db, 'service_role', '', async (tx) =>
    await tx.query('update content_reports set owner_alerted_at = now() where id = $1', [reportId(1)])
  );
  assertEquals(await findWaiting(), [{ id: reportId(2) }]);
  assertEquals((await read(db, 'select * from open_reports')).length, 2, 'An alerted report still has to be handled');

  const peek = await attempt(db, 'authenticated', PEOPLE.ana, 'select owner_alerted_at from content_reports');
  assertEquals('code' in peek && peek.code, '42501');
});

test('a report never copies what the reporter couldn’t see', async (db) => {
  await db.query('update alarm_events set share_misses = false where id = $1', [eventId('bruno', 'missed')]);
  await as(db, 'ana', REPORT, [reportId(1), PEOPLE.bruno, 'spam', null, CIRCLE, eventId('bruno', 'missed')]);
  await as(db, 'xenia', REPORT, [reportId(2), PEOPLE.bruno, 'spam', null, CIRCLE, eventId('bruno', 'confirmed')]);
  // Someone else's check-in isn't evidence against Bruno.
  await as(db, 'ana', REPORT, [reportId(3), PEOPLE.bruno, 'spam', null, CIRCLE, eventId('cleo', 'confirmed')]);

  const reports = await read(db, 'select alarm_event_id, circle_id, snapshot from content_reports order by id');
  assertEquals(reports.map((report) => report.alarm_event_id), [null, null, null]);
  assertEquals(reports.map((report) => report.circle_id), [CIRCLE, null, CIRCLE]);
  assert(!JSON.stringify(reports).includes('Routine of'), 'A private checkpoint was copied');
});

test('the 21st report in a day is refused', async (db) => {
  for (let index = 1; index <= 20; index += 1) {
    await as(db, 'ana', REPORT, [reportId(index), PEOPLE.bruno, 'spam', null, null, null]);
  }

  assertEquals(
    await getError(as(db, 'ana', REPORT, [reportId(21), PEOPLE.bruno, 'spam', null, null, null])),
    'You have sent a lot of reports today. Try again tomorrow.'
  );
  // Sending an earlier one again still counts as sent.
  await as(db, 'ana', REPORT, [reportId(20), PEOPLE.bruno, 'spam', null, null, null]);
});

test('who is hidden is not looked up again for every check-in', async (db) => {
  await db.exec(`set track_functions = 'all'`);
  await db.query(
    `insert into alarm_events (id, user_id, alarm_id, alarm_label, outcome, resolved_at, occurrence_key, captured_at,
        circle_id, share_successes)
      select 'extra-' || n, $1, 'extra', 'Extra', 'confirmed', now(), 'extra-' || n, now(), $2, true
      from generate_series(1, 200) as n`,
    [PEOPLE.cleo, CIRCLE]
  );
  const countCalls = (sql: string, params: unknown[] = []) =>
    inRole(db, 'authenticated', PEOPLE.ana, async (tx) => {
      const { rows } = await tx.query(sql, params);
      const calls = await tx.query<{ calls: number }>(
        `select coalesce(sum(calls), 0)::int as calls from pg_stat_xact_user_functions where funcname = 'hidden_user_ids'`
      );
      return { calls: calls.rows[0].calls, manyRows: rows.length > 200 };
    });

  assertEquals(await countCalls('select * from list_visible_alarm_events(250, 0)'), { calls: 1, manyRows: true });
  // Once for the check-ins, and at most once for each of the four memberships behind them.
  const direct = await countCalls('select * from alarm_events');
  assert(direct.manyRows && direct.calls <= 5, `${direct.calls} lookups for one query`);

  const plan = await as(db, 'ana', 'explain (verbose) select * from alarm_events');
  assert(/InitPlan/.test(JSON.stringify(plan)), JSON.stringify(plan));
});
