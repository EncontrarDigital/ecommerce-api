import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';

/**
 * Um lojista (sales) só pode mexer nos produtos da própria loja.
 * Admin e manager mexem em todos.
 */
export async function assertCanEditProduct(db: DataSource, productId: number, user?: User | null): Promise<void> {
  if (!user || user.role !== Role.Sales) return;
  const [row] = await db.query(
    `SELECT s."userId" AS owner FROM products p LEFT JOIN shops s ON s.id = p."shopId" WHERE p.id = $1`,
    [productId],
  );
  if (!row) throw new NotFoundException(['Produto não encontrado']);
  if (Number(row.owner) !== Number(user.id)) throw new ForbiddenException(['Este produto não é da sua loja']);
}

/** Lojista que volta a guardar um produto rejeitado: volta a pedir aprovação */
export async function resubmitIfRejected(db: DataSource, productId: number, user?: User | null): Promise<void> {
  if (!user || user.role !== Role.Sales) return;
  await db.query(
    `UPDATE products SET approval_status = 'pending', rejection_reason = NULL WHERE id = $1 AND approval_status = 'rejected'`,
    [productId],
  );
}
