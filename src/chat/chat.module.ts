import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatSession } from './entities/chat-session.entity';
import { ChatMessage } from './entities/chat-message.entity';
import { ChatConfig } from './entities/chat-config.entity';
import { QuickResponsesService } from './services/quick-responses.service';
import { KnowledgeBaseService } from './services/knowledge-base.service';
import { GeminiAIService } from './services/gemini-ai.service';
import { Product } from '../catalog/products/models/product.entity';
import { Shop } from '../catalog/shops/models/shop.entity';
import { Promotion } from '../catalog/promotions/models/promotion.entity';
import { CatalogVisibilityService } from '../catalog/products/catalog-visibility.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChatSession,
      ChatMessage,
      ChatConfig,
      Product,
      Shop,
      Promotion,
    ]),
  ],
  controllers: [ChatController],
  providers: [CatalogVisibilityService, 
    ChatService,
    QuickResponsesService,
    KnowledgeBaseService,
    GeminiAIService,
  ],
  exports: [ChatService],
})
export class ChatModule {}
