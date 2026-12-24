type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Everyone in a block with this person, in either direction. The server functions skip row level
 * security, so they have to ask. Throws when it can't tell, so nothing is sent on a guess.
 */
export async function getBlockedIds(admin: RpcClient, userId: string): Promise<Set<string>> {
  const { data, error } = await admin.rpc('list_ids_blocked_with', { user_id_input: userId });

  if (error || !Array.isArray(data)) {
    const detail = (error as { message?: unknown } | null)?.message;
    throw new Error(`Blocks could not be checked: ${typeof detail === 'string' ? detail : 'no answer'}`);
  }

  return new Set((data as { user_id: string }[]).map((row) => row.user_id));
}
