import { encodeKey, s3ConfigFromEnv, signS3 } from './object-storage';

describe('object-storage', () => {
  it('assina como o exemplo oficial da AWS (GET com Range)', () => {
    const headers = signS3(
      { region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
      'GET',
      new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      { range: 'bytes=0-9' },
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      new Date('2013-05-24T00:00:00Z'),
    );
    expect(headers.authorization).toContain('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });

  it('codifica a chave uma única vez', () => {
    expect(encodeKey('/uploads/1-foto a(1).jpg')).toBe('uploads/1-foto%20a%281%29.jpg');
  });

  it('sem variáveis completas não ativa o S3', () => {
    expect(s3ConfigFromEnv({ S3_ENDPOINT: 'x', S3_BUCKET: 'b' } as any)).toBeNull();
    expect(
      s3ConfigFromEnv({
        S3_ENDPOINT: 's3.eu-central-003.backblazeb2.com',
        S3_REGION: 'eu-central-003',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
      } as any)?.endpoint,
    ).toBe('https://s3.eu-central-003.backblazeb2.com');
  });
});
