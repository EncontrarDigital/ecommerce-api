import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SplashScreenCreateDto } from './splash-screen-create.dto';
import { SplashScreenUpdateDto } from './splash-screen-update.dto';

/** Igual ao ValidationPipe global: transform + enableImplicitConversion, com valores de multipart/form-data (texto) */
const parse = <T extends object>(cls: new () => T, body: Record<string, unknown>) =>
  plainToInstance(cls, body, { enableImplicitConversion: true });

describe('Splash screen DTO (multipart)', () => {
  it("'false' passa a false (a conversão implícita fazia true)", async () => {
    const dto = parse(SplashScreenUpdateDto, { isActive: 'false', order: '2', duration: '4000' });
    expect(dto.isActive).toBe(false);
    expect(dto.order).toBe(2);
    expect(dto.duration).toBe(4000);
    expect(await validate(dto)).toHaveLength(0);
  });

  it("'true' passa a true e campos vazios ficam por definir", async () => {
    const dto = parse(SplashScreenCreateDto, { title: 'Natal', isActive: 'true', order: '' });
    expect(dto.isActive).toBe(true);
    expect(dto.order).toBeUndefined();
    expect(await validate(dto)).toHaveLength(0);
  });

  it('valores inválidos continuam a ser recusados', async () => {
    const dto = parse(SplashScreenCreateDto, { title: 'X', duration: '500', order: 'abc' });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property).sort()).toEqual(['duration', 'order']);
  });
});
