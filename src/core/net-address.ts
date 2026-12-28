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
    // Documentation (RFC 5737), IETF protocol assignments and 6to4 relay (RFC 6890).
    || (a === 192 && ((b === 0 && (parts[2] === 0 || parts[2] === 2)) || (b === 88 && parts[2] === 99)))
    || (a === 198 && b === 51 && parts[2] === 100)
    || (a === 203 && b === 0 && parts[2] === 113);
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
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00) return true;
  // Documentation (2001:db8::/32) and discard-only (100::/64) ranges.
  if (parts[0] === 0x2001 && parts[1] === 0x0db8) return true;
  if (parts[0] === 0x0100 && parts[1] === 0 && parts[2] === 0 && parts[3] === 0) return true;
  // Local-use NAT64 prefix (64:ff9b:1::/48, RFC 8215).
  if (parts[0] === 0x0064 && parts[1] === 0xff9b && parts[2] === 0x0001) return true;
  // NAT64 well-known prefix (64:ff9b::/96) embedding a private IPv4 address.
  if (parts[0] === 0x0064 && parts[1] === 0xff9b && parts[2] === 0 && parts[3] === 0 && parts[4] === 0 && parts[5] === 0) {
    return isPrivateIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
  }
  // 6to4 prefix (2002::/16) embedding a private IPv4 address.
  if (parts[0] === 0x2002) {
    return isPrivateIpv4(`${parts[1] >> 8}.${parts[1] & 255}.${parts[2] >> 8}.${parts[2] & 255}`);
  }
  // SIIT IPv4-translated prefix (::ffff:0:0/96, RFC 6890 non-globally-reachable).
  if (leadingZeros(4) && parts[4] === 0xffff && parts[5] === 0) return true;
  if (leadingZeros(5) && (parts[5] === 0 || parts[5] === 0xffff)) {
    return isPrivateIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
  }
  return false;
}
