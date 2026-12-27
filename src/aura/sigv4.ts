import { createHash, createHmac } from 'node:crypto';

const hmac = (key: Buffer | string, msg: string): Buffer => createHmac('sha256', key).update(msg, 'utf8').digest();

/** AWS Signature V4 for a request without query string; header names must be lower case. */
export function sigv4Authorization(
  method: string,
  path: string,
  headers: Record<string, string>,
  payloadHash: string,
  opts: { accessKey: string; secretKey: string; amzDate: string; region?: string; service?: string }
): string {
  const region = opts.region ?? 'us-east-1';
  const service = opts.service ?? 's3';
  const date = opts.amzDate.slice(0, 8);
  const names = Object.keys(headers).sort();
  const signed = names.join(';');
  const canonical = [method, path, '', names.map((n) => `${n}:${(headers[n] ?? '').trim()}\n`).join(''), signed, payloadHash].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', opts.amzDate, scope, createHash('sha256').update(canonical, 'utf8').digest('hex')].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + opts.secretKey, date), region), service), 'aws4_request');
  const signature = hmac(signingKey, toSign).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
}
