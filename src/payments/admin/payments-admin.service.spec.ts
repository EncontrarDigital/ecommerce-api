import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PaymentsAdminService } from './payments-admin.service';

describe('PaymentsAdminService.resolve', () => {
  const base = { id: 9, orderId: 42, referenceId: 'ENC-42-AB', status: 'accepted', amount: '10.00', currency: 'aoa', callbackCount: 1, order: { order_number: 'ENC0042', fullName: 'QA' } };
  let repo: any;
  let service: PaymentsAdminService;

  beforeEach(() => {
    repo = { findOne: jest.fn(), update: jest.fn(async () => ({})) };
    service = new PaymentsAdminService(repo);
  });

  it('exige uma nota', async () => {
    await expect(service.resolve(9, ' ', null)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('404 quando a transação não existe', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.resolve(9, 'reembolsado no portal', null)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('só resolve transações marcadas para revisão', async () => {
    repo.findOne.mockResolvedValue({ ...base, needsReview: false });
    await expect(service.resolve(9, 'reembolsado no portal', null)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('regista quem resolveu, quando e porquê', async () => {
    repo.findOne
      .mockResolvedValueOnce({ ...base, needsReview: true })
      .mockResolvedValueOnce({ ...base, needsReview: false, resolvedBy: 'admin@encontrar.ao', resolutionNote: 'reembolsado no portal' });
    const view = await service.resolve(9, ' reembolsado no portal ', { email: 'admin@encontrar.ao' });
    expect(repo.update).toHaveBeenCalledWith(9, expect.objectContaining({
      needsReview: false,
      resolvedBy: 'admin@encontrar.ao',
      resolutionNote: 'reembolsado no portal',
      resolvedAt: expect.any(Date),
    }));
    expect(view.orderNumber).toBe('ENC0042');
    expect(view.needsReview).toBe(false);
  });
});
