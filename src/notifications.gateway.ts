// notifications.gateway.ts
import {
    WebSocketGateway,
    WebSocketServer,
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    SubscribeMessage,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsersService } from './users/users.service';
import { REDIS_CLIENT } from './redis/redis.constants';
import { Role } from './users/models/role.enum';
import { PresenceService, PRESENCE_HEARTBEAT_MS } from './presence/presence.service';
import * as cookie from 'cookie';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const signature = require('cookie-signature');

/** Perfis que podem entrar no canal do próprio perfil. */
const ROLE_ROOMS = [Role.Admin, Role.Manager, Role.Sales] as string[];

@Injectable()
@WebSocketGateway({
    cors: {
        origin: [
            'https://admin.encontrarshopping.com',
            'https://staging-admin.encontrarshopping.com',
            'https://encontrarshopping.com',
            'http://localhost:4200',
            'http://localhost:3000',
            /\.vercel\.app$/, // Permitir todos os domínios Vercel
            // Origens extra por ambiente (ex.: staging), separadas por vírgula
            ...(process.env.CORS_EXTRA_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
            /^https:\/\/[a-z0-9-]+\.encontrarshopping\.com$/, // staging-admin e outros subdomínios
        ],
        credentials: true,
        methods: ['GET', 'POST'],
    },
    path: '/socket.io/', // Path explícito
    // WebSocket primeiro: com várias réplicas no Railway, o polling cai noutra réplica e dá "Session ID unknown".
    // O polling continua aceite para os clientes antigos (apps).
    transports: ['websocket', 'polling'],
    allowEIO3: true,
    pingTimeout: 60000,
    pingInterval: 25000,
    // Configurações importantes para Railway
    serveClient: false,
    cookie: false,
    // Configurações adicionais para ambientes cloud
    allowUpgrades: true,
    perMessageDeflate: false, // Desabilitar compressão
})
export class NotificationsGateway
    implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
    @WebSocketServer()
    server: Server;

    private clients: Map<number, string> = new Map(); // userId -> socket.id
    private userEmails: Map<number, string> = new Map(); // userId -> email
    private heartbeat?: NodeJS.Timeout;

    constructor(
        private usersService: UsersService,
        private configService: ConfigService,
        @Inject(REDIS_CLIENT) private readonly redis: any,
        private readonly presence: PresenceService,
    ) {}

    /**
     * Identifica o utilizador pela sessão do browser (cookie *.sid assinado + sessão no Redis),
     * em vez de confiar no userId enviado pelo cliente.
     */
    private async userFromSession(client: Socket): Promise<{ id: number; email: string; role: string; sid: string } | null> {
        try {
            const raw = client.handshake.headers.cookie;
            if (!raw) return null;
            const cookies = cookie.parse(raw);
            const secret = this.configService.get<string>('session.secret', '');
            // admin.sid / store.sid, com ou sem prefixo (ex.: stg.admin.sid no staging).
            // Em produção os dois cookies vão para .encontrarshopping.com: quem tem sessão no admin e na loja
            // envia ambos. Escolher o do painel de onde vem o socket (mesma regra do middleware de sessão).
            const { origin = '', referer = '' } = client.handshake.headers;
            const isAdmin = origin.includes('admin') || referer.includes('admin') || referer.includes('5000');
            const kind = isAdmin ? 'admin' : 'store';
            const names = Object.keys(cookies).filter((n) => new RegExp(`(^|\\.)${kind}\\.sid$`).test(n));
            for (const name of names) {
                const value = cookies[name];
                if (!value?.startsWith('s:')) continue;
                const sid = signature.unsign(value.slice(2), secret);
                if (!sid) continue;
                const data: string | null = await new Promise((resolve) =>
                    this.redis.get(`sess:${sid}`, (err: any, res: string | null) => resolve(err ? null : res)),
                );
                const userId = data ? Number(JSON.parse(data)?.passport?.user) : NaN;
                if (!userId) continue;
                const user = await this.usersService.findUserToSession(userId);
                if (user && user.role !== Role.Disabled) {
                    return { id: user.id, email: user.email, role: user.role, sid };
                }
            }
        } catch (e) {
            console.error('Socket auth error:', e?.message);
        }
        return null;
    }

    afterInit(server: Server) {
        console.log('🚀 WebSocket server initialized for notifications');
        console.log('📡 Transport: polling only (optimized for Railway)');
        // Presença (bolinha "online" no admin): renova os sockets desta réplica; quem saiu da sessão deixa de contar.
        this.heartbeat = setInterval(() => void this.refreshPresence(), PRESENCE_HEARTBEAT_MS);
    }

    onModuleDestroy() {
        if (this.heartbeat) clearInterval(this.heartbeat);
    }

    private async refreshPresence() {
        try {
            const alive: { userId: number; socketId: string }[] = [];
            for (const socket of this.server.sockets.sockets.values()) {
                const user = socket.data?.user;
                if (!user) continue;
                if (await this.presence.sessionExists(user.sid)) {
                    alive.push({ userId: user.id, socketId: socket.id });
                } else {
                    await this.presence.remove(user.id, socket.id);
                }
            }
            await this.presence.touch(alive);
        } catch (e) {
            console.error('Presence refresh error:', e?.message);
        }
    }

    async handleConnection(client: Socket) {
        const user = await this.userFromSession(client);
        if (!user) {
            // Sem sessão válida (ou conta desativada): não recebe notificações.
            client.disconnect(true);
            return;
        }
        client.data.user = user;
        await this.presence.touch([{ userId: user.id, socketId: client.id }]);
        this.clients.set(user.id, client.id);
        this.userEmails.set(user.id, user.email);
        if (ROLE_ROOMS.includes(user.role)) {
            client.join(`role_${user.role}`);
        }
        console.log(`✅ User ${user.email} (ID: ${user.id}, ${user.role}) connected with socket ${client.id}`);
    }

    handleDisconnect(client: Socket) {
        const user = client.data?.user;
        if (user) void this.presence.remove(user.id, client.id);
        const userId = [...this.clients.entries()].find(([, id]) => id === client.id)?.[0];
        if (userId) {
            const userEmail = this.userEmails.get(userId) || `user-${userId}`;
            this.clients.delete(userId);
            this.userEmails.delete(userId);
            console.log(`❌ User ${userEmail} (ID: ${userId}) disconnected`);
            console.log(`📊 Total connected clients: ${this.clients.size}`);
        }
    }

    sendNotificationToUser(userId: number, notification: any) {
        const socketId = this.clients.get(userId);
        const userEmail = this.userEmails.get(userId) || `user-${userId}`;
        console.log(`📤 Attempting to send notification to ${userEmail} (ID: ${userId}), socket: ${socketId}`);
        
        if (socketId) {
            this.server.to(socketId).emit('notification', notification);
            console.log(`✅ Notification sent to ${userEmail} (ID: ${userId})`);
        } else {
            console.log(`⚠️ User ${userEmail} (ID: ${userId}) not connected, notification not sent in real-time`);
        }
    }

    sendNotificationToRole(role: string, payload: any) {
        this.server.to(`role_${role}`).emit('notification', payload);
    }

    /** Encomendas novas/alteradas: só para a equipa que gere encomendas (admin e manager). */
    broadcastOrderCreated(order: any) {
        console.log('📦 Broadcasting order created:', order.id);
        this.server.to(['role_admin', 'role_manager']).emit('order:created', order);
    }

    broadcastOrderUpdated(order: any) {
        console.log('📝 Broadcasting order updated:', order.id);
        this.server.to(['role_admin', 'role_manager']).emit('order:updated', order);
    }

    /** Só pode entrar no canal do próprio perfil (definido pela sessão, não pelo cliente). */
    @SubscribeMessage('joinRole')
    handleJoinRole(client: Socket, role: string) {
        const user = client.data?.user;
        if (user && user.role === role && ROLE_ROOMS.includes(role)) {
            client.join(`role_${role}`);
        }
    }
}
