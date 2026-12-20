import { isIP } from 'node:net';

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalizedAddress = address.trim().toLowerCase();
  if (normalizedAddress === '::1') return true;

  const ipv4Address = normalizedAddress.startsWith('::ffff:')
    ? normalizedAddress.slice('::ffff:'.length)
    : normalizedAddress;
  return isIP(ipv4Address) === 4 && Number(ipv4Address.split('.')[0]) === 127;
}