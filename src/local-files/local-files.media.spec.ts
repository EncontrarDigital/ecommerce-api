import { LocalFilesService } from './local-files.service';

describe('getPhoto pelo domínio de media', () => {
  const env = { ...process.env };
  const realFetch = global.fetch;
  let s3Get: jest.Mock;
  let service: any;
  beforeEach(() => {
    process.env.MEDIA_PUBLIC_BASE_URL = 'https://media.exemplo.com';
    s3Get = jest.fn().mockResolvedValue(new Blob(['b2']));
    service = Object.create(LocalFilesService.prototype);
    Object.assign(service, { s3: { get: s3Get }, logThrottle: new Map(), LOG_THROTTLE_MS: 5000, storageBlockedUntil: 0 });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('200: devolve a imagem sem tocar no B2', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('img', { status: 200 })) as any;
    expect(await (await service.getPhoto('uploads/a (1).jpg')).text()).toBe('img');
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('https://media.exemplo.com/uploads/a%20(1).jpg');
    expect(s3Get).not.toHaveBeenCalled();
  });
  it('404: não procura noutro sítio', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 404 })) as any;
    expect(await service.getPhoto('uploads/x.jpg')).toBeNull();
    expect(s3Get).not.toHaveBeenCalled();
  });
  it('erro no domínio: usa o B2 de reserva', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 502 })) as any;
    expect(await (await service.getPhoto('uploads/x.jpg')).text()).toBe('b2');
  });
});
