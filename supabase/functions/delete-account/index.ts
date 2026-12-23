import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

import { removeAppleLink, type AppleKey } from './apple-link.ts';
import { deleteAccount, type DeleteAccountSteps } from './delete-account.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Origin': '*',
};

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status,
  });
}

function getAppleKey(): AppleKey | null {
  const clientId = Deno.env.get('APPLE_CLIENT_ID') ?? 'com.miraxhlika.socialpressurealarm';
  const teamId = Deno.env.get('APPLE_TEAM_ID');
  const keyId = Deno.env.get('APPLE_KEY_ID');
  const privateKey = Deno.env.get('APPLE_PRIVATE_KEY');

  return teamId && keyId && privateKey ? { clientId, keyId, privateKey, teamId } : null;
}

function getSteps(req: Request): DeleteAccountSteps {
  return {
    async getOwner() {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();

      if (!token) {
        return 'signed_out';
      }

      // The account always comes from the session, never from the request, so nobody can name another one.
      const { data, error } = await admin.auth.getUser(token);

      if (error?.code === 'user_not_found') {
        return 'gone';
      }

      if (error || !data.user) {
        // An outage is not a reason to tell someone they are signed out.
        if (error && (error.status === undefined || error.status >= 500 || error.status === 0)) {
          throw error;
        }

        return 'signed_out';
      }

      const appleIdentity = data.user.identities?.find((identity) => identity.provider === 'apple');
      const appleUserId = appleIdentity?.identity_data?.sub ?? appleIdentity?.id;

      return { id: data.user.id, appleUserId: typeof appleUserId === 'string' ? appleUserId : null };
    },
    async removeAppleLink(authorizationCode, appleUserId) {
      const key = getAppleKey();

      if (!key) {
        console.error('APPLE_TEAM_ID, APPLE_KEY_ID or APPLE_PRIVATE_KEY is not set.');
        return 'failed';
      }

      return removeAppleLink({ appleUserId, authorizationCode, key });
    },
    async deleteUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);

      // Another phone may have deleted it a moment earlier.
      if (error && error.code !== 'user_not_found') {
        throw error;
      }
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405);
  }

  try {
    const body = await req.json().catch(() => null);
    const code = typeof body?.appleAuthorizationCode === 'string' ? body.appleAuthorizationCode.trim() : '';
    const result = await deleteAccount(
      { appleAuthorizationCode: code || null, keepAppleLink: body?.keepAppleLink === true },
      getSteps(req)
    );

    return jsonResponse(result.body, result.status);
  } catch (error) {
    console.error('delete-account failed:', error instanceof Error ? error.message : 'unknown error');
    return jsonResponse({ error: 'delete_failed' }, 500);
  }
});
