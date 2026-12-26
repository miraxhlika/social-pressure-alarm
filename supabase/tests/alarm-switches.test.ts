// Runs every migration in a real Postgres 17 (PGlite) and checks the choice between alarm and
// reminder, how a checkpoint is finished, and the switch that turns alarms off, as the real roles.
import { PGlite } from 'npm:@electric-sql/pglite@0.4.6';
import { pgcrypto } from 'npm:@electric-sql/pglite@0.4.6/contrib/pgcrypto';

const MIGRATIONS = new URL('../migrations/', import.meta.url);
const PERSON = '0000000a-0000-4000-8000-000000000001';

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

  await db.query('insert into auth.users (id) values ($1)', [PERSON]);
  return db;
}

/** The rows, or the error code. */
async function as(db: PGlite, role: 'anon' | 'authenticated' | 'service_role', sql: string) {
  try {
    return await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [role === 'authenticated' ? PERSON : '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query(sql)).rows;
    });
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

Deno.test('alarms and reminders on the server', async (t) => {
  const db = await createDatabase();
  const READ_SWITCHES = 'select key, enabled from app_switches order by key';
  const SWITCHES = ['alarm_sounds', 'alarms', 'server_card', 'still_up'];
  const NOT_ALLOWED = '42501';

  await t.step('everyone can read the switches, and nobody can change them through the API', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      assertEquals(await as(db, role, READ_SWITCHES), SWITCHES.map((key) => ({ key, enabled: true })));
      for (const sql of [
        'update app_switches set enabled = false',
        `insert into app_switches (key, enabled) values ('other', false)`,
        'delete from app_switches',
        'truncate app_switches',
      ]) {
        assertEquals(await as(db, role, sql), NOT_ALLOWED);
      }
    }
  });

  await t.step('running the migrations again keeps a switch that is off', async () => {
    await db.exec(`update app_switches set enabled = false`);
    for (const name of [
      '20261227091000_app_switches.sql',
      '20261228091000_still_up_check.sql',
      '20261229093000_alarm_sounds_switch.sql',
    ]) {
      const sql = await Deno.readTextFile(new URL(name, MIGRATIONS));
      await db.exec(`set role migrator; begin; ${sql}; commit; reset role;`);
    }
    assertEquals(await as(db, 'anon', READ_SWITCHES), SWITCHES.map((key) => ({ key, enabled: false })));
  });

  // Written the way the app does it. An older version leaves the choices out.
  const save = (columns: string, values: string, updates: string, returning = 'attention') => `
    insert into user_alarms (
      user_id, id, label, expected_qr_payload, completion_method, hour, minute, repeat_schedule,
      grace_period_seconds${columns}
    ) values ('${PERSON}', 'wake', 'Wake up', '', 'confirm', 7, 0, 'daily', 900${values})
    on conflict (user_id, id) do update set label = excluded.label${updates}
    returning ${returning}`;

  await t.step('an older app version neither sets nor clears the choice', async () => {
    assertEquals(await as(db, 'authenticated', save('', '', '')), [{ attention: null }]);
    assertEquals(
      await as(db, 'authenticated', save(', attention', `, 'alarm'`, ', attention = excluded.attention')),
      [{ attention: 'alarm' }]
    );
    assertEquals(await as(db, 'authenticated', save('', '', '')), [{ attention: 'alarm' }]);
  });

  await t.step('only the two choices are accepted', async () => {
    assertEquals(
      await as(db, 'authenticated', save(', attention', `, 'loud'`, ', attention = excluded.attention')),
      '23514'
    );
  });

  const saveStillUp = (minutes: number | 'null') =>
    save(', still_up_minutes', `, ${minutes}`, ', still_up_minutes = excluded.still_up_minutes', 'still_up_minutes');
  const saveWithoutStillUp = save('', '', '', 'still_up_minutes');

  await t.step('the question after a check-in is off until chosen, and an older version keeps the choice', async () => {
    assertEquals(await as(db, 'authenticated', saveWithoutStillUp), [{ still_up_minutes: null }]);

    // Off is a choice too, so it replaces an earlier one and stays.
    for (const minutes of [10, 0, 5, 15]) {
      assertEquals(await as(db, 'authenticated', saveStillUp(minutes)), [{ still_up_minutes: minutes }]);
      assertEquals(await as(db, 'authenticated', saveWithoutStillUp), [{ still_up_minutes: minutes }]);
    }
  });

  await t.step('only the offered minutes are accepted', async () => {
    for (const minutes of [1, 20, -5]) {
      assertEquals(await as(db, 'authenticated', saveStillUp(minutes)), '23514');
    }
  });

  const TAG = `tag1:${'a1'.repeat(32)}`;
  const saveProof = (method: string, tagId: string | null = null) =>
    save(
      ', proof_method, proof_tag_id',
      `, '${method}', ${tagId ? `'${tagId}'` : 'null'}`,
      ', proof_method = excluded.proof_method, proof_tag_id = excluded.proof_tag_id',
      'proof_method, proof_tag_id'
    );

  await t.step('an older app version neither sets nor clears how a checkpoint is finished', async () => {
    const saveOlder = save('', '', '', 'proof_method, proof_tag_id');
    assertEquals(await as(db, 'authenticated', saveOlder), [{ proof_method: null, proof_tag_id: null }]);

    for (const row of [{ proof_method: 'walk', proof_tag_id: null }, { proof_method: 'tag', proof_tag_id: TAG }]) {
      assertEquals(await as(db, 'authenticated', saveProof(row.proof_method, row.proof_tag_id)), [row]);
      assertEquals(await as(db, 'authenticated', saveOlder), [row]);
    }

    // It can still change a tag to a code, which it knows and the tag it doesn't.
    assertEquals(
      await as(
        db,
        'authenticated',
        save('', '', `, completion_method = 'scan', expected_qr_payload = 'sink'`, 'completion_method, proof_method')
      ),
      [{ completion_method: 'scan', proof_method: 'tag' }]
    );
    assertEquals(await as(db, 'authenticated', saveProof('confirm')), [{ proof_method: 'confirm', proof_tag_id: null }]);
  });

  await t.step('a tag is saved as a hash, and only together with its method', async () => {
    for (const [method, tagId] of [
      ['jump', null],
      ['tag', null],
      ['tag', '04A2B91C5F6180'],
      ['walk', TAG],
    ] as const) {
      assertEquals(await as(db, 'authenticated', saveProof(method, tagId)), '23514');
    }
  });

  await db.close();
});
