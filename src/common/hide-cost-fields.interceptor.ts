import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';

const STAFF = new Set(['admin', 'manager', 'sales']);
const HIDDEN = ['purchasePrice', 'comission'];

/** Tira das respostas os campos de custo, recursivamente (só o que é objeto simples ou array). */
function strip(value: any, seen = new WeakSet()): any {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const v of value) strip(v, seen);
    return value;
  }
  for (const k of HIDDEN) if (k in value) delete value[k];
  for (const k of Object.keys(value)) strip(value[k], seen);
  return value;
}

/**
 * Quem não é da equipa (clientes, visitantes, apps e website) não vê o preço de compra nem a comissão dos produtos.
 * Antes a API pública devolvia o custo e dava para calcular a margem.
 */
@Injectable()
export class HideCostFieldsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const user = context.switchToHttp().getRequest()?.user;
    if (user && STAFF.has(String(user.role))) return next.handle();
    return next.handle().pipe(
      map((body) => {
        if (!body || typeof body !== 'object' || Buffer.isBuffer(body) || typeof (body as any).pipe === 'function' || typeof (body as any).getStream === 'function') {
          return body;
        }
        // cópia: nunca mexer em objetos que possam estar em cache e ser servidos depois à equipa
        return strip(JSON.parse(JSON.stringify(body)));
      }),
    );
  }
}
