import { BlockList, isIP } from 'node:net';

/*
 * İsteğin gerçek internet adresi. X-Forwarded-For başlığını herkes yazabildiği için listenin başındaki adrese
 * güvenilmez: sondan başlanır, yalnızca kendi ara sunucularımız (iç ağ) ve Cloudflare (Render'ın önünde) atlanır;
 * bunlardan olmayan ilk adres istemcidir. Böylece başlığa sahte adres eklemek istek sınırını aşmaz.
 */
const trusted = new BlockList();
const NETWORKS = [
  // İç ağ: aynı makinedeki ya da barındırmanın içindeki ara sunucu
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10', '::1/128', 'fc00::/7', 'fe80::/10',
  // Cloudflare: https://www.cloudflare.com/ips/
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
for (const n of NETWORKS) {
  const [address, prefix] = n.split('/') as [string, string];
  trusted.addSubnet(address, Number(prefix), address.includes(':') ? 'ipv6' : 'ipv4');
}

/** Fastify trustProxy: bu adres, kendisinden önceki adresi doğru bildiren bir ara sunucu mu */
export function isTrustedProxy(address: string): boolean {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  const v = isIP(ip);
  return v !== 0 && trusted.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}
