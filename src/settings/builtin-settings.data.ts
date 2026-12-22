import { SettingCreateDto } from './dto/setting-create.dto';
import { SettingType } from './models/setting-type.enum';

export const BUILTIN_SETTINGS: SettingCreateDto[] = [
  {
    builtin: true,
    name: 'Mostrar produtos sem categoria',
    description:
      'Apps e website: mostrar os produtos que não estão em nenhuma categoria (pesquisa, listas e início)',
    type: SettingType.Boolean,
    defaultValue: 'true',
  },
  {
    builtin: true,
    name: 'Currency',
    description: 'The currency to use for all prices',
    type: SettingType.Currency,
    defaultValue: 'USD',
  },
  {
    builtin: true,
    name: 'Countries',
    description: 'Possible countries for delivery',
    type: SettingType.CountriesList,
    defaultValue: 'US,CA',
  },
  {
    builtin: true,
    name: 'Convert images to JPEG',
    description:
      'Automatically convert uploaded images to JPEG format (recommended)',
    type: SettingType.Boolean,
    defaultValue: 'true',
  },
  {
    builtin: true,
    name: 'Thumbnail size',
    description:
      'Size of automatically generated thumbnails (in pixels, [SIZE]x[SIZE])',
    type: SettingType.Number,
    defaultValue: '400',
  },
  {
    builtin: true,
    name: 'Product ratings',
    description: 'Allow users to leave product ratings',
    type: SettingType.Boolean,
    defaultValue: 'true',
  },
  {
    builtin: true,
    name: 'Product rating photos',
    description: 'Allow users to upload photos for product ratings',
    type: SettingType.Boolean,
    defaultValue: 'true',
  },
  {
    builtin: true,
    name: 'Natal: último dia para encomendas (dia de dezembro)',
    description:
      'Website, época de Natal: dia de dezembro até ao qual uma encomenda chega antes do Natal (mostrado na contagem decrescente da home)',
    type: SettingType.Number,
    defaultValue: '22',
  },
  {
    builtin: true,
    name: 'Plataforma: estado (centro de controlo)',
    description:
      'Manutenção, avisos e versão mínima das apps (JSON). Editar na página "Estado da plataforma" do admin.',
    type: SettingType.String,
    defaultValue: '{}',
  },
  {
    builtin: true,
    name: 'Comunicação: só enviar email para estes domínios',
    description:
      'Domínios ou emails separados por vírgula (ex.: encontrarshopping.com, pessoa@gmail.com). Vazio = sem restrição. No staging, deixar só o domínio da equipa para nenhum email sair para fora por engano.',
    type: SettingType.String,
    defaultValue: '',
  },
  {
    builtin: true,
    name: 'Comunicação: remetente das campanhas',
    description:
      'Remetente dos emails de campanha, no formato Nome <email>. Tem de ser de um domínio verificado no Resend (subdomínio próprio para marketing).',
    type: SettingType.String,
    defaultValue: 'Encontrar Shopping <novidades@news.encontrarshopping.com>',
  },
];
