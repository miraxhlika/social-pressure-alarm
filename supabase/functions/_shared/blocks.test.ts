import { getBlockedIds } from './blocks.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function answering(data: unknown, error: unknown = null) {
  const calls: unknown[] = [];
  return {
    calls,
    client: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        return Promise.resolve({ data, error });
      },
    },
  };
}

async function getError(data: unknown, error?: unknown) {
  try {
    await getBlockedIds(answering(data, error).client, 'ana');
  } catch (caught) {
    return (caught as Error).message;
  }

  return null;
}

Deno.test('everyone in a block with the person is returned', async () => {
  const { calls, client } = answering([{ user_id: 'bruno' }, { user_id: 'cleo' }]);
  assertEquals([...(await getBlockedIds(client, 'ana'))], ['bruno', 'cleo']);
  assertEquals(calls, [['list_ids_blocked_with', { user_id_input: 'ana' }]]);
  assertEquals((await getBlockedIds(answering([]).client, 'ana')).size, 0);
});

Deno.test('a check that fails or gives no answer throws, so nothing is sent', async () => {
  // What Supabase answers while the migration is missing.
  const missing = { code: 'PGRST202', message: 'Could not find the function public.list_ids_blocked_with' };
  assertEquals(await getError(null, missing), `Blocks could not be checked: ${missing.message}`);
  assertEquals(await getError([], missing), `Blocks could not be checked: ${missing.message}`);
  assertEquals(await getError(null, {}), 'Blocks could not be checked: no answer');
  assertEquals(await getError(null), 'Blocks could not be checked: no answer');
});
