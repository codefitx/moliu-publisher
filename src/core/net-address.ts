/**
 * Address classification shared by the remote-image guard and the public IP
 * helper. A name is only trusted once it is a literal address; hostnames that
 * resolve to private ranges are out of reach here (see wechat-remote-image).
 */

function octets(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const values: number[] = [];
  for (const part of parts) {
    // Reject leading zeros ("01.2.3.4") because parsers disagree on them.
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255 || String(value) !== part) return null;
    values.push(value);
  }
  return values;
}

/** IPv4 ranges that never identify a machine on the public internet. */
export function isPrivateIpv4(host: string): boolean {
  const parts = octets(host);
  if (!parts) return false;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))
    // Documentation and benchmark ranges, 6to4 relay and IETF assignments.
    || (a === 192 && (b === 0 || (b === 88 && parts[2] === 99))) || (a === 198 && b === 51) || (a === 203 && b === 0);
}

/** True only for an ordinary, globally routable unicast IPv4 address. */
export function isPublicIpv4(value: string): boolean {
  return octets(value) !== null && !isPrivateIpv4(value);
}

export function isPrivateIpv6(host: string): boolean {
  const sides = host.split("::");
  if (sides.length > 2) return true;
  const head = sides[0] ? sides[0].split(":") : [];
  const tail = sides[1] ? sides[1].split(":") : [];
  if ([...head, ...tail].some(part => !/^[\da-f]{1,4}$/i.test(part))) return true;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (sides.length === 1 && missing !== 0)) return true;
  const parts = [...head, ...Array<string>(missing).fill("0"), ...tail].map(part => Number.parseInt(part, 16));
  const leadingZeros = (count: number) => parts.slice(0, count).every(part => part === 0);
  if (parts.every(part => part === 0) || (leadingZeros(7) && parts[7] === 1)) return true;
  const first = parts[0];
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
  if (leadingZeros(5) && (parts[5] === 0 || parts[5] === 0xffff)) {
    return isPrivateIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
  }
  return false;
}
