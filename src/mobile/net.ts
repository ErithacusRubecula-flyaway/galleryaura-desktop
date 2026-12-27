/** Address checks of the phone server. */
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const lan = new BlockList();
const rfc1918 = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  rfc1918.addSubnet(net, bits, 'ipv4');
  lan.addSubnet(net, bits, 'ipv4');
}
lan.addSubnet('127.0.0.0', 8, 'ipv4');
lan.addSubnet('169.254.0.0', 16, 'ipv4');
lan.addAddress('::1', 'ipv6');
lan.addSubnet('fe80::', 10, 'ipv6');
lan.addSubnet('fc00::', 7, 'ipv6');

export function isPrivateAddress(address: string | undefined): boolean {
  let ip = (address ?? '').split('%')[0]!.trim();
  if (ip.toLowerCase().startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  const family = isIP(ip);
  return family !== 0 && lan.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|vpn|tap|tun/i;

/** Primary private IPv4 address from the local adapters; no outside address is contacted. */
export function getLanIp(interfaces = networkInterfaces()): string {
  const candidates: { address: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || !rfc1918.check(entry.address, 'ipv4')) continue;
      const prefix = entry.address.startsWith('192.168.') ? 0 : entry.address.startsWith('10.') ? 1 : 2;
      candidates.push({ address: entry.address, rank: (VIRTUAL.test(name) ? 10 : 0) + prefix });
    }
  }
  candidates.sort((a, b) => a.rank - b.rank);
  return candidates[0]?.address ?? '127.0.0.1';
}
