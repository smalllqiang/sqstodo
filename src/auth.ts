import { createHash, timingSafeEqual } from 'node:crypto';

export const MIN_API_TOKEN_LENGTH = 32;
export const MAX_API_TOKEN_LENGTH = 4096;

const VISIBLE_ASCII = /^[\x21-\x7e]+$/;

/**
 * A bearer token travels in an HTTP header and is compared in constant time.
 * Restricting it to visible ASCII avoids header encoding surprises.
 */
export function validateApiToken(token: unknown): asserts token is string {
  if (typeof token !== 'string') {
    throw new Error('API token 必须是字符串');
  }
  if (token.length < MIN_API_TOKEN_LENGTH || token.length > MAX_API_TOKEN_LENGTH) {
    throw new Error(
      `API token 必须是 ${MIN_API_TOKEN_LENGTH} 到 ${MAX_API_TOKEN_LENGTH} 个可见 ASCII 字符`,
    );
  }
  if (!VISIBLE_ASCII.test(token)) {
    throw new Error('API token 只能包含可见 ASCII 字符，不能包含空白或控制字符');
  }
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export function isAuthorizedRequest(
  authorization: string | undefined,
  apiToken: string,
): boolean {
  if (typeof authorization !== 'string') {
    return false;
  }
  const parts = authorization.trim().split(/\s+/);
  if (parts.length !== 2) {
    return false;
  }
  const [scheme, provided] = parts;
  if (scheme?.toLowerCase() !== 'bearer' || provided === undefined) {
    return false;
  }
  // Compare fixed-length digests so token length is not observable through timing.
  return timingSafeEqual(digestToken(provided), digestToken(apiToken));
}
