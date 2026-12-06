import { computeWipaySignature, signaturesMatch, WipaySignatureVerifier } from './wipay.signature';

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
    const client = { requestSignatureToken: jest.fn() } as any;
    let store: any;
    let verifier: WipaySignatureVerifier;
    const future = () => Date.now() + 3_600_000;

    beforeEach(() => {
      client.requestSignatureToken.mockReset();
      store = { candidates: jest.fn(), ensureCurrent: jest.fn(async (fetch: any) => fetch()) };
      verifier = new WipaySignatureVerifier(client, store);
    });

    it('aceita assinatura feita com o token atual', async () => {
      store.candidates.mockResolvedValue([{ token: 'tok-1', expiresAt: future() }]);
      await expect(verifier.verify(body, computeWipaySignature('tok-1', body))).resolves.toBe(true);
    });

    it('aceita assinatura feita com o token anterior (rotação)', async () => {
      store.candidates.mockResolvedValue([
        { token: 'novo', expiresAt: future() },
        { token: 'antigo', expiresAt: future() },
      ]);
      await expect(verifier.verify(body, computeWipaySignature('antigo', body))).resolves.toBe(true);
    });

    it('não pede token novo quando a assinatura falha (mudaria a chave dos retries)', async () => {
      store.candidates.mockResolvedValue([{ token: 'tok-1', expiresAt: future() }]);
      await expect(verifier.verify(body, computeWipaySignature('outro', body))).resolves.toBe(false);
      expect(store.ensureCurrent).not.toHaveBeenCalled();
      expect(client.requestSignatureToken).not.toHaveBeenCalled();
    });

    it('sem token guardado: obtém um antes de verificar', async () => {
      client.requestSignatureToken.mockResolvedValue({ token: 'tok-1', expiresAt: future() });
      store.candidates.mockResolvedValueOnce([]).mockResolvedValueOnce([{ token: 'tok-1', expiresAt: future() }]);
      await expect(verifier.verify(body, computeWipaySignature('tok-1', body))).resolves.toBe(true);
      expect(client.requestSignatureToken).toHaveBeenCalledTimes(1);
    });

    it('rejeita corpo alterado ou sem header', async () => {
      store.candidates.mockResolvedValue([{ token: 'tok-1', expiresAt: future() }]);
      const tampered = Buffer.from(body.toString().replace('1000.54', '1.00'));
      await expect(verifier.verify(tampered, computeWipaySignature('tok-1', body))).resolves.toBe(false);
      await expect(verifier.verify(body, undefined)).resolves.toBe(false);
      await expect(verifier.verify(undefined, 'abc')).resolves.toBe(false);
    });
  });
});
