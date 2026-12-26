// Runs every migration in a real Postgres 17 (PGlite) and checks, as the real roles, who may touch
// the Lock Screen card tokens and which runs the server starts a card for.
import { PGlite } from 'npm:@electric-sql/pglite@0.4.6';
import { pgcrypto } from 'npm:@electric-sql/pglite@0.4.6/contrib/pgcrypto';

const MIGRATIONS = new URL('../migrations/', import.meta.url);
const ANA = '0000000a-0000-4000-8000-000000000001';
const BEN = '0000000b-0000-4000-8000-000000000002';
const NOT_ALLOWED = '42501';
const token = (letter: string) => letter.repeat(64);

/** What a Supabase project has before the first migration, and PGlite doesn't. */
const SUPABASE_SETUP = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  create role supabase_auth_admin nologin noinherit;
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
  create schema cron authorization migrator;
  create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
  grant execute on function cron.schedule(text, text, text) to migrator;
`;
const PG_CRON_LINE = 'create extension if not exists pg_cron with schema pg_catalog;';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

async function createDatabase() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_SETUP);

  for (const name of [...Deno.readDirSync(MIGRATIONS)].map((entry) => entry.name).sort()) {
    const sql = (await Deno.readTextFile(new URL(name, MIGRATIONS))).replace(PG_CRON_LINE, '');
    await db.exec(`set role migrator; begin; ${sql}; commit; reset role;`).catch((error) => {
      throw new Error(`${name}: ${error.message}`);
    });
  }

  await db.query('insert into auth.users (id) values ($1), ($2)', [ANA, BEN]);
  return db;
}

type Row = Record<string, unknown>;

/** The rows, or the error code. A person's id means signed in as them. */
async function as(db: PGlite, who: string, sql: string): Promise<Row[] | string | undefined> {
  const role = who === 'anon' || who === 'service_role' ? who : 'authenticated';
  try {
    return await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [role === 'authenticated' ? who : '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query<Row>(sql)).rows;
    });
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

const register = (value: string, previous = 'null', environment = 'production') =>
  `select register_live_activity_token('${value}', '${environment}', ${previous})`;
const DONE = [{ register_live_activity_token: '' }];
const READ_TOKENS = 'select user_id, start_token, environment from live_activity_tokens order by start_token';

Deno.test('who may touch the tokens', async (t) => {
  const db = await createDatabase();
  const allTokens = () => as(db, 'service_role', READ_TOKENS);

  await t.step('signed out, nothing works', async () => {
    for (const sql of [
      register(token('a')),
      READ_TOKENS,
      'delete from live_activity_tokens',
      'select * from live_activity_deliveries',
      `select note_live_activity_shown('${token('a')}', 'wake', now())`,
      `select unregister_live_activity_token('${token('a')}')`,
    ]) {
      assertEquals(await as(db, 'anon', sql), NOT_ALLOWED);
    }
  });

  await t.step('people only see and remove their own', async () => {
    assertEquals(await as(db, ANA, register(token('a'))), DONE);
    assertEquals(await as(db, BEN, register(token('b'), 'null', 'development')), DONE);
    assertEquals(await as(db, ANA, READ_TOKENS), [
      { user_id: ANA, start_token: token('a'), environment: 'production' },
    ]);
    await as(db, ANA, `select unregister_live_activity_token('${token('b')}')`);
    assertEquals(((await allTokens()) as Row[]).length, 2);
    await as(db, ANA, `select unregister_live_activity_token('${token('a')}')`);
    assertEquals(((await allTokens()) as Row[]).length, 1);
    await as(db, ANA, register(token('a')));
  });

  await t.step('nobody can write a row, read deliveries or claim cards through the API', async () => {
    for (const sql of [
      `insert into live_activity_tokens (user_id, start_token, environment) values ('${ANA}', '${token('c')}', 'production')`,
      `update live_activity_tokens set user_id = '${BEN}'`,
      'delete from live_activity_tokens',
      'select * from live_activity_deliveries',
      `insert into live_activity_deliveries (token_id, alarm_id, scheduled_for) select id, 'x', now() from live_activity_tokens`,
      'select * from claim_live_activity_starts(110)',
    ]) {
      assertEquals(await as(db, ANA, sql), NOT_ALLOWED);
    }
  });

  await t.step('only a token from Apple and a known environment are accepted', async () => {
    assertEquals(await as(db, ANA, register('../../etc')), '23514');
    assertEquals(await as(db, ANA, register(token('d'), 'null', 'staging')), '23514');
  });

  await t.step('a new token replaces the old one, but never someone else’s', async () => {
    await as(db, ANA, register(token('c'), `'${token('a')}'`));
    await as(db, ANA, register(token('c'), `'${token('b')}'`));
    assertEquals(await allTokens(), [
      { user_id: BEN, start_token: token('b'), environment: 'development' },
      { user_id: ANA, start_token: token('c'), environment: 'production' },
    ]);
  });

  await t.step('the phone follows whoever signs in on it', async () => {
    await as(db, BEN, register(token('c')));
    assertEquals(await as(db, ANA, READ_TOKENS), []);
    assertEquals(((await as(db, BEN, READ_TOKENS)) as Row[]).length, 2);
  });

  await t.step('an account keeps ten phones at most, and always the newest', async () => {
    for (let index = 0; index < 12; index += 1) {
      // PGlite's clock ticks in milliseconds, so two phones could otherwise be equally new.
      await db.query(`update live_activity_tokens set updated_at = updated_at - interval '1 minute' where user_id = $1`, [ANA]);
      await as(db, ANA, register(`${'0'.repeat(62)}${10 + index}`));
    }
    const kept = ((await as(db, ANA, READ_TOKENS)) as Row[]).map((row) => String(row.start_token).slice(-2));
    assertEquals(kept, ['12', '13', '14', '15', '16', '17', '18', '19', '20', '21']);
    assertEquals(((await as(db, BEN, READ_TOKENS)) as Row[]).length, 2);
    await db.query('delete from live_activity_tokens where user_id = $1', [ANA]);
  });

  await t.step('deleting the account removes the tokens and what was sent', async () => {
    await db.exec(`insert into live_activity_deliveries (token_id, alarm_id, scheduled_for)
      select id, 'wake', now() from live_activity_tokens`);
    await db.query('delete from auth.users where id = $1', [BEN]);
    assertEquals(await allTokens(), []);
    assertEquals(await as(db, 'service_role', 'select * from live_activity_deliveries'), []);
  });

  await db.close();
});

Deno.test('which runs get a card', async (t) => {
  const db = await createDatabase();
  const claim = async () => {
    const rows = await as(db, 'service_role', 'select start_token, alarm from claim_live_activity_starts(110)');
    if (!Array.isArray(rows)) throw new Error(`Claiming failed: ${rows}`);
    return rows.map((row) => `${String(row.start_token)[0]}:${(row.alarm as Row).id}`).sort();
  };
  /** `startsIn` is in seconds from now. */
  const save = (id: string, startsIn: number, { active = true, grace = 600, person = ANA } = {}) =>
    db.exec(`insert into user_alarms (
      user_id, id, label, expected_qr_payload, completion_method, hour, minute, repeat_schedule,
      grace_period_seconds, is_active, scheduled_for, notes
    ) values (
      '${person}', '${id}', '${id}', 'secret-code', 'scan', 7, 0, 'daily', ${grace}, ${active},
      now() + interval '${startsIn} seconds', 'private'
    ) on conflict (user_id, id) do update set scheduled_for = excluded.scheduled_for, is_active = excluded.is_active`);
  const clear = () => db.exec('delete from alarm_events; delete from live_activity_deliveries; delete from user_alarms');

  await as(db, ANA, register(token('a')));

  await t.step('one about to open, once per phone', async () => {
    await save('wake', 60);
    await as(db, ANA, register(token('b')));
    assertEquals(await claim(), ['a:wake', 'b:wake']);
    assertEquals(await claim(), []);
    await as(db, ANA, `select unregister_live_activity_token('${token('b')}')`);
  });

  await t.step('again after it is released, and again for the next run', async () => {
    await as(db, 'service_role', `delete from live_activity_deliveries where alarm_id = 'wake'`);
    assertEquals(await claim(), ['a:wake']);
    await save('wake', 90);
    assertEquals(await claim(), ['a:wake']);
    await clear();
  });

  await t.step('not too early, paused, over, or for someone without a phone', async () => {
    await save('later', 180);
    await save('paused', 60, { active: false });
    await save('over', -601);
    await save('ben', 60, { person: BEN });
    assertEquals(await claim(), []);
    await clear();
  });

  await t.step('not once it is checked in, even if the checkpoint still names that run', async () => {
    await save('wake', 60);
    await db.exec(`insert into alarm_events (
      id, user_id, alarm_id, alarm_label, occurrence_key, scheduled_for, outcome, resolved_at, captured_at, source
    ) select 'event', user_id, id, label, 'key', scheduled_for, 'confirmed', now(), now(), 'device' from user_alarms`);
    assertEquals(await claim(), []);
    await clear();
  });

  await t.step('the open one goes first, and the next one gets its card afterwards', async () => {
    await save('open', -300);
    await save('next', 60);
    assertEquals(await claim(), ['a:open']);
    assertEquals(await claim(), []);
    await db.exec(`update user_alarms set is_active = false where id = 'open'`);
    assertEquals(await claim(), ['a:next']);
    await clear();
  });

  await t.step('not when the app already shows it, which only its owner can say', async () => {
    await save('wake', 60);
    const note = `select note_live_activity_shown('${token('a')}', 'wake', (select scheduled_for from user_alarms))`;
    const count = 'select count(*)::int as count from live_activity_deliveries';
    const { rows } = await db.query<{ at: string }>('select scheduled_for::text as at from user_alarms');
    await as(db, BEN, note.replace('(select scheduled_for from user_alarms)', `'${rows[0].at}'`));
    assertEquals(await as(db, 'service_role', count), [{ count: 0 }]);
    await as(db, ANA, note);
    await as(db, ANA, note);
    assertEquals(await as(db, 'service_role', count), [{ count: 1 }]);
    assertEquals(await claim(), []);
    await clear();
  });

  await t.step('the code and the notes never leave the database, and old records are cleared', async () => {
    await db.exec(`insert into live_activity_deliveries (token_id, alarm_id, scheduled_for)
      select id, 'old', now() - interval '3 days' from live_activity_tokens`);
    await save('wake', 60);
    const rows = (await as(db, 'service_role', 'select alarm from claim_live_activity_starts(110)')) as Row[];
    const alarm = rows[0].alarm as Row;
    assertEquals([alarm.completion_method, alarm.grace_period_seconds], ['scan', 600]);
    assertEquals(['notes', 'expected_qr_payload'].filter((field) => field in alarm), []);
    assertEquals(await as(db, 'service_role', `select alarm_id from live_activity_deliveries`), [{ alarm_id: 'wake' }]);
  });

  await db.close();
});
