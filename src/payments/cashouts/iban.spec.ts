import { isValidAngolanIban, maskIban, normalizeIban } from './iban';

describe('IBAN angolano', () => {
  it('aceita os IBANs de teste do sandbox WiPay', () => {
    expect(isValidAngolanIban('AO06000000000000000000001')).toBe(true);
    expect(isValidAngolanIban('AO06000000000000000042002')).toBe(true);
    expect(isValidAngolanIban('AO06000000000000000084003')).toBe(true);
  });

  it('ignora espaços e minúsculas', () => {
    expect(normalizeIban(' ao06 0000 0000 0000 0000 0000 1 ')).toBe('AO06000000000000000000001');
    expect(isValidAngolanIban('ao06 0000 0000 0000 0000 0000 1')).toBe(true);
  });

  it('recusa formato errado ou dígitos de controlo errados', () => {
    expect(isValidAngolanIban('AO06000000000000000000002')).toBe(false);
    expect(isValidAngolanIban('AO0600000000000000000001')).toBe(false);
    expect(isValidAngolanIban('PT50000201231234567890154')).toBe(false);
    expect(isValidAngolanIban('')).toBe(false);
  });

  it('mascara como a WiPay', () => {
    expect(maskIban('AO06000000000000000000001')).toBe('AO06*****************0001');
  });
});
