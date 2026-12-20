import { AccountBlockedException } from './account-blocked.exception';
import { isSuperAdmin } from '../super-admin/super-admin';
import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Get,
  Post,
  UseGuards,
  UseInterceptors,
  Req,
  Res,
  ForbiddenException,
} from '@nestjs/common';
import { Role } from '../users/models/role.enum';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { User } from '../users/models/user.entity';
import { LocalAuthGuard } from './guards/local-auth.guard';
import { SessionAuthGuard } from './guards/session-auth.guard';
import { Request, Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  PickType,
} from '@nestjs/swagger';
import { LoginDto } from './dto/login.dto';
import { SendVerificationCodeDto } from './dto/verificationCode.dto';
import { OAuth2Client } from 'google-auth-library';
import { UsersService } from 'src/users/users.service';
import { ADMIN_IDLE_MS, ADMIN_MAX_AGE_MS } from './admin-session';
import { Roles } from './decorators/roles.decorator';
import { LoginThrottleService } from './login-throttle.service';
import { LoginAuditService } from './login-audit.service';
import { UnlockLoginDto } from './dto/unlock-login.dto';

@ApiTags('auth')
@Controller('auth')
@UseInterceptors(ClassSerializerInterceptor)
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private usersService: UsersService,
    private readonly throttle: LoginThrottleService,
    private readonly audit: LoginAuditService,
  ) {}

  /** Suporte: desbloqueia o login de um email (e do IP, se indicado) antes dos 15 min */
  @UseGuards(SessionAuthGuard)
  @Roles(Role.Admin, Role.Manager)
  @Post('unlock')
  async unlock(@Body() body: UnlockLoginDto, @Req() req: Request) {
    const email = body.email.trim().toLowerCase();
    const wasLocked = await this.throttle.unlock(email, body.ip);
    await this.audit.record(req, { email, outcome: 'unlocked', userId: (req as any).user?.id });
    return { email, wasLocked };
  }

  @Post('register')
  @ApiCreatedResponse({ type: User, description: 'Registered user' })
  @ApiBadRequestResponse({ description: 'Invalid register data' })
  @ApiConflictResponse({ description: 'User with given email already exists' })
  async register(@Body() registerDto: RegisterDto, @Req() req: Request): Promise<User> {
    // Só um admin com sessão iniciada pode criar contas com outro perfil (sales, manager, admin).
    // Registos públicos (website/apps) ficam sempre como cliente.
    const requester = (req as any).user as User | undefined;
    if (registerDto.role && registerDto.role !== Role.Customer && requester?.role !== Role.Admin) {
      throw new ForbiddenException(['forbidden']);
    }
    return this.authService.register(registerDto);
  }

  @Post('send-verification-code')
  @ApiCreatedResponse({ type: SendVerificationCodeDto, description: 'Send Verification Code to User' })
  @ApiBadRequestResponse({ description: 'Invalid Email' })
  @ApiConflictResponse({ description: 'User with given email already exists' })
  async sendVerificationCode(@Body() codeDto: SendVerificationCodeDto): Promise<SendVerificationCodeDto> {
    return this.authService.sendVerificationCode(codeDto);
  }

  @Post('verify-code')
  @ApiCreatedResponse({ type: SendVerificationCodeDto, description: 'Send Verification Code to User' })
  @ApiBadRequestResponse({ description: 'Invalid Email' })
  @ApiConflictResponse({ description: 'User with given email does not exists' })
  async verifyCode(@Body() codeDto: SendVerificationCodeDto): Promise<SendVerificationCodeDto> {
   return this.authService.verifyCode(codeDto);
  }

  @UseGuards(LocalAuthGuard)
  @Post('login')
  @ApiBody({ type: LoginDto })
  @ApiCreatedResponse({
    type: PickType(User, ['id', 'firstName', 'email', 'role']),
    description: 'Logged in user',
  })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials' })
  async login(
    @Req() req: Request,
  ): Promise<Pick<User, 'id' | 'firstName' | 'email' | 'role'>> {
    return new Promise((resolve, reject) => {
      req.login(req.user, (err) => {
        if (err) return reject(err);
        // Início da sessão: base da duração máxima das sessões do admin
        (req.session as any).loginAt = Date.now();
        const u = req.user as User;
        // só o próprio super admin recebe a marca (o admin mostra-lhe os menus extra)
        resolve(isSuperAdmin(u) ? ({ ...u, superAdmin: true } as User) : u);
      });
    });
  }

  /** Prazos da sessão atual (o admin usa-os para avisar antes de expirar). Renova a inatividade. */
  @UseGuards(SessionAuthGuard)
  @Get('session')
  session(@Req() req: Request) {
    const s: any = req.session;
    const isAdmin = !!(req as any).isAdmin;
    const loginAt = Number(s?.loginAt || Date.now());
    return {
      area: isAdmin ? 'admin' : 'store',
      idleTimeoutMs: isAdmin ? ADMIN_IDLE_MS : null,
      maxAgeMs: isAdmin ? ADMIN_MAX_AGE_MS : null,
      loginAt: new Date(loginAt).toISOString(),
      expiresAt: isAdmin ? new Date(loginAt + ADMIN_MAX_AGE_MS).toISOString() : null,
      serverTime: new Date().toISOString(),
    };
  }

  @UseGuards(SessionAuthGuard)
  @Post('logout')
  @ApiCreatedResponse({ description: 'User logged out' })
  @ApiUnauthorizedResponse({ description: 'User is not logged in' })
  async logout(@Req() req: Request): Promise<void> {
    req.logOut(() => {
      req.session.cookie.maxAge = 0;
    });
  }

  @Post('google')
  async googleLogin(@Body('idToken') idToken: string, @Req() req: Request, @Res() res: Response) {
    try {
      // @ts-ignore: googleLogin is implemented in AuthService
      const user = await this.authService.googleLogin(idToken);
      if ((user as any)?.role === Role.Disabled) {
        return res.status(401).json({ message: 'Account disabled' });
      }
      if ((user as any)?.isBlocked) {
        return res.status(403).json(new AccountBlockedException().getResponse());
      }
      req.login(user, (err) => {
        if (err) {
          return res.status(500).json({ message: 'Login failed' });
        }
        return res.json({ message: 'Logged in with Google', user });
      });
    } catch (e) {
      return res.status(401).json({ message: 'Invalid Google token', error: e?.message });
    }
  }
}
