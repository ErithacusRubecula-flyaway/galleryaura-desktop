import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sigv4Authorization } from '../../src/aura/sigv4.ts';

describe('SigV4', () => {
  it('matches the published AWS S3 example (GET Object with Range)', () => {
    const empty = createHash('sha256').update('').digest('hex');
    const auth = sigv4Authorization(
      'GET',
      '/test.txt',
      { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': empty, 'x-amz-date': '20130524T000000Z' },
      empty,
      { accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', amzDate: '20130524T000000Z' }
    );
    expect(auth).toContain('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });

  it('matches _sigv4_authorization of the previous version for an upload', () => {
    const hash = createHash('sha256').update('hello').digest('hex');
    const headers = {
      'content-md5': 'XUFAKrxLKna5cZ2REBfFkg==',
      'content-type': 'image/jpeg',
      host: 's3.amazonaws.com',
      'x-amz-content-sha256': hash,
      'x-amz-date': '20260102T030405Z',
      'x-amz-grant-read': 'uri="http://acs.amazonaws.com/groups/global/AllUsers"',
      'x-amz-security-token': 'TOKEN123'
    };
    const auth = sigv4Authorization('PUT', '/images.senseapp.co/abc.jpg', headers, hash, {
      accessKey: 'AKIDTEST',
      secretKey: 'secretTEST',
      amzDate: '20260102T030405Z'
    });
    expect(auth).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDTEST/20260102/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=content-md5;content-type;host;x-amz-content-sha256;x-amz-date;x-amz-grant-read;x-amz-security-token, ' +
        'Signature=b394d2a15571990d347811f1f220d68e227e2fcd85d0c5fc90a27e0d5dfe1870'
    );
  });
});
