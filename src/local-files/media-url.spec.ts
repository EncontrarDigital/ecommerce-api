import { mediaBaseUrl, mediaUrl } from './media-url';

describe('mediaUrl', () => {
  const supa = { SUPABASE_URL: 'https://abc.supabase.co/', SUPABASE_BUCKET: 'uploads' } as any;

  it('monta o endereço a partir do caminho no bucket', () => {
    expect(mediaUrl('uploads/1-uva.jpg', supa)).toBe(
      'https://abc.supabase.co/storage/v1/object/public/uploads/uploads/1-uva.jpg',
    );
    expect(mediaUrl('splash/a b.jpg', supa)).toBe(
      'https://abc.supabase.co/storage/v1/object/public/uploads/splash/a%20b.jpg',
    );
  });

  it('com MEDIA_PUBLIC_BASE_URL usa o novo armazenamento, incluindo endereços antigos do Supabase', () => {
    const env = { ...supa, MEDIA_PUBLIC_BASE_URL: 'https://img.encontrarshopping.com/' };
    expect(mediaBaseUrl(env)).toBe('https://img.encontrarshopping.com');
    expect(mediaUrl('categories/x.png', env)).toBe('https://img.encontrarshopping.com/categories/x.png');
    expect(
      mediaUrl('https://abc.supabase.co/storage/v1/object/public/uploads/categories/x%20y.png', env),
    ).toBe('https://img.encontrarshopping.com/categories/x%20y.png');
  });

  it('deixa outros endereços e vazios como estão', () => {
    expect(mediaUrl('https://cdn.exemplo.com/a.png', supa)).toBe('https://cdn.exemplo.com/a.png');
    expect(mediaUrl(null, supa)).toBeNull();
    expect(mediaUrl('', supa)).toBeNull();
  });
});
