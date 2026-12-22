export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  let b64 = String(b64url).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function extractCodeToken(rawInput: unknown): string {
  let str = String(rawInput || '').trim();
  if (!str) return '';
  const hashMatch = str.match(/#sync=([^\s&]+)/i);
  if (hashMatch && hashMatch[1]) {
    try {
      str = decodeURIComponent(hashMatch[1]);
    } catch {
      str = hashMatch[1];
    }
  }
  str = str.replace(/\s+/g, '');
  if (str.indexOf('HONEYMOON27-') === 0) {
    str = str.slice('HONEYMOON27-'.length);
  }
  return str;
}
