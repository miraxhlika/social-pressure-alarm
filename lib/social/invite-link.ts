/** Circle invites as links. No React Native imports so Deno can test it. */

export type CircleInvite = {
  code: string;
  /** Handle of whoever shared the link. Only shown once the server confirms they are in the circle. */
  from?: string;
};

function decode(value: string) {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function readQueryValue(text: string, key: string) {
  const match = text.match(new RegExp(`[?&]${key}=([^&#\\s]+)`, 'i'));
  return match ? decode(match[1]) : undefined;
}

export function buildCircleInviteUrl({ code, from }: CircleInvite) {
  const sender = from?.trim() ? `&from=${encodeURIComponent(from.trim())}` : '';
  return `socialpressurealarm://circles?inviteCode=${encodeURIComponent(code)}${sender}`;
}

/** An invite inside a link, or null when the link isn't one. */
export function readCircleInviteUrl(url: string | null | undefined): CircleInvite | null {
  const code = url ? readQueryValue(url, 'inviteCode') : undefined;
  return url && code ? { code, from: readQueryValue(url, 'from') } : null;
}

/** Whatever someone pasted: the link, the whole message, or just the code. */
export function extractCircleInviteCode(value: string) {
  const messageCode = value.match(/invite\s+code:\s*([^\s]+)/i)?.[1];
  return readCircleInviteUrl(value)?.code ?? (messageCode ? decode(messageCode) : value.trim());
}
