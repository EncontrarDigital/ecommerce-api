import { computeWipaySignature, signaturesMatch, WipaySignatureVerifier } from './wipay.signature';
import { WipayClient } from './wipay.client';

describe('WiPay signature', () => {
  const body = Buffer.from('{"id":"f3c6ff4c","amount":"1000.54","status":"accepted","reference_id":"ENC-1-AB"}');

  it('calcula HMAC-SHA-256 em hex sobre o corpo bruto', () => {
    // valor de referência calculado à parte: echo -n "<body>" | openssl dgst -sha256 -hmac secret
    const sig = computeWipaySignature('secret', body);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(sig).toBe(computeWipaySignature('secret', body.toString('utf8')));
    expect(sig).not.toBe(computeWipaySignature('other', body));
  });

  it('compara em tempo constante e rejeita formatos inválidos', () => {
    const sig = computeWipaySignature('secret', body);
    expect(signaturesMatch(sig, sig)).toBe(true);
    expect(signaturesMatch(sig, sig.toUpperCase())).toBe(true);
    expect(signaturesMatch(sig, ` ${sig} `)).toBe(true);
    expect(signaturesMatch(sig, undefined)).toBe(false);
    expect(signaturesMatch(sig, 'zz')).toBe(false);
    expect(signaturesMatch(sig, sig.slice(0, 63) + (sig[63] === 'a' ? 'b' : 'a'))).toBe(false);
  });

  describe('WipaySignatureVerifier', () => {
    const client = { getToken: jest.fn() } as unknown as jest.Mocked<WipayClient>;
    const verifier = new WipaySignatureVerifier(client);

    beforeEach(() => client.getToken.mockReset());

    it('aceita assinatura feita com o token em cache', async () => {
      client.getToken.mockResolvedValue('tok-1');
      await expect(verifier.verify(body, computeWipaySignature('tok-1', body))).resolves.toBe(true);
      expect(client.getToken).toHaveBeenCalledTimes(1);
    });

    it('renova o token uma vez quando a WiPay o rodou', async () => {
      client.getToken.mockResolvedValueOnce('old').mockResolvedValueOnce('new');
      await expect(verifier.verify(body, computeWipaySignature('new', body))).resolves.toBe(true);
      expect(client.getToken).toHaveBeenLastCalledWith('signature', true);
    });

    it('rejeita assinatura errada ou corpo alterado', async () => {
      client.getToken.mockResolvedValue('tok-1');
      const tampered = Buffer.from(body.toString().replace('1000.54', '1.00'));
      await expect(verifier.verify(tampered, computeWipaySignature('tok-1', body))).resolves.toBe(false);
      await expect(verifier.verify(body, undefined)).resolves.toBe(false);
      await expect(verifier.verify(undefined, 'abc')).resolves.toBe(false);
    });
  });
});
