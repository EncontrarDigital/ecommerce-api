import { BadRequestException } from '@nestjs/common';
import { CategoryPhotosService } from './category-photos.service';
import { assertImage } from './category-photos.controller';
import { NotFoundError } from '../../../errors/not-found.error';

describe('Imagem da categoria (icon_path)', () => {
  let categories: any;
  let files: any;
  let service: CategoryPhotosService;

  beforeEach(() => {
    categories = {
      findOne: jest.fn(async () => ({ id: 17, name: 'Itens para Casa', slug: 'itens-para-casa', icon_path: 'categories/1-home_items.png' })),
      update: jest.fn(async () => ({})),
    };
    files = {
      uploadImage: jest.fn(async () => 'categories/2-itens_para_casa.png'),
      deletePhoto: jest.fn(async () => true),
      publicUrl: jest.fn((p: string) => (p ? `https://sb/storage/v1/object/public/uploads/${p}` : null)),
    };
    service = new CategoryPhotosService(categories, {} as any, files);
  });

  it('devolve o caminho atual e a URL pública', async () => {
    await expect(service.getCategoryIcon(17)).resolves.toEqual({
      icon_path: 'categories/1-home_items.png',
      url: 'https://sb/storage/v1/object/public/uploads/categories/1-home_items.png',
    });
  });

  it('substitui: envia para categories/, grava icon_path e só depois apaga a antiga', async () => {
    const res = await service.replaceCategoryIcon(17, { originalname: 'x.png', mimetype: 'image/png', buffer: Buffer.from('x') } as any);
    expect(files.uploadImage).toHaveBeenCalledWith(expect.anything(), 'categories', 'itens-para-casa');
    expect(categories.update).toHaveBeenCalledWith(17, { icon_path: 'categories/2-itens_para_casa.png' });
    expect(files.deletePhoto).toHaveBeenCalledWith('categories/1-home_items.png');
    expect(res.icon_path).toBe('categories/2-itens_para_casa.png');
  });

  it('não apaga ficheiros fora de categories/', async () => {
    categories.findOne.mockResolvedValue({ id: 5, name: 'X', icon_path: 'uploads/partilhado.jpg' });
    await service.replaceCategoryIcon(5, { mimetype: 'image/jpeg', buffer: Buffer.from('x') } as any);
    expect(files.deletePhoto).not.toHaveBeenCalled();
  });

  it('se o upload falhar não mexe na categoria', async () => {
    files.uploadImage.mockRejectedValue(new Error('Upload failed'));
    await expect(service.replaceCategoryIcon(17, { mimetype: 'image/png', buffer: Buffer.from('x') } as any)).rejects.toThrow('Upload failed');
    expect(categories.update).not.toHaveBeenCalled();
    expect(files.deletePhoto).not.toHaveBeenCalled();
  });

  it('categoria inexistente → 404', async () => {
    categories.findOne.mockResolvedValue(null);
    await expect(service.getCategoryIcon(999)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('só aceita imagens', () => {
    expect(() => assertImage(undefined)).toThrow(BadRequestException);
    expect(() => assertImage({ buffer: Buffer.from('x'), mimetype: 'application/pdf' } as any)).toThrow(BadRequestException);
    expect(() => assertImage({ buffer: Buffer.from('x'), mimetype: 'image/webp' } as any)).not.toThrow();
  });
});
