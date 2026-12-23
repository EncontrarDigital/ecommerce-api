import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { OperationLogsService } from './operation-logs.service';

/** Campos que nunca podem ficar gravados no registo de operações. */
const SECRET_KEYS = /^(password|newPassword|currentPassword|oldPassword|confirmPassword|passwordConfirmation|token|accessToken|refreshToken|idToken|secret|clientSecret|apiKey|otp)$/i;

/** Cópia do objeto com os campos secretos substituídos por '***' (recursivo). */
export function redactSecrets(value: any, depth = 0): any {
  if (value === null || typeof value !== 'object' || depth > 6) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => redactSecrets(v, depth + 1));
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEYS.test(k) ? '***' : redactSecrets(v, depth + 1);
  }
  return out;
}

@Injectable()
export class OperationLogInterceptor implements NestInterceptor {
  constructor(private readonly operationLogsService: OperationLogsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const method = request.method;
    const entity = this.extractEntityFromPath(request.path);
    const entityId = request.params?.id || undefined;
    const action = this.mapMethodToAction(method);

    // Exclude ProductPhotosController.addProductPhoto
    const controller = context.getClass().name;
    const handler = context.getHandler().name;
    if (controller === 'ProductPhotosController' && handler === 'addProductPhoto') {
      return next.handle();
    }
    // Logins são registados pelo LocalAuthGuard (com IP, dispositivo e tentativas falhadas)
    // "Já vi a nota de versão": acontece a toda a gente, não é uma operação
    if (controller === 'ReleaseNotesController' && handler === 'seen') {
      return next.handle();
    }
    if (controller === 'AuthController' && (handler === 'login' || handler === 'unlock')) {
      return next.handle();
    }

    if (!user || !action || !entity) {
      return next.handle();
    }

    return next.handle().pipe(
      tap(async (result) => {
        await this.operationLogsService.logOperation({
          userId: user.id,
          action,
          entity,
          entityId: entityId ? entityId.toString() : undefined,
          details: {
            body: redactSecrets(request.body),
            params: redactSecrets(request.params),
            result: redactSecrets(result),
          },
        });
      }),
    );
  }

  private mapMethodToAction(method: string): string | null {
    switch (method) {
      case 'POST':
        return 'create';
      case 'PUT':
      case 'PATCH':
        return 'update';
      case 'DELETE':
        return 'delete';
      default:
        return null;
    }
  }

  private extractEntityFromPath(path: string): string | null {
    // Example: /shops/123 -> shops
    const match = path.match(/^\/?([a-zA-Z0-9\-_]+)/);
    return match ? match[1].charAt(0).toUpperCase() + match[1].slice(1) : null;
  }
} 