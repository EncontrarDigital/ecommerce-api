import { Role } from '../../users/models/role.enum';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export const APPROVED: ApprovalStatus = 'approved';

/** Visível ao público (website, apps, chatbot, compras): oculto pelo lojista = não; por aprovar/rejeitado = não. */
export const isPublicProduct = (p: { visible?: boolean; approvalStatus?: string } | null | undefined) =>
  !!p && p.visible !== false && (p.approvalStatus ?? APPROVED) === APPROVED;

/** Condição SQL equivalente, para query builders com alias. */
export const publicProductSql = (alias = 'product') => `${alias}.visible = true AND ${alias}.approval_status = 'approved'`;

/** Admin e manager publicam diretamente; lojistas (sales) ficam à espera de aprovação. */
export const needsApproval = (role?: Role | string) => role === Role.Sales;
