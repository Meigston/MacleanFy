import type { CategoryId, ItemFlag, Unmeasured } from '../core/types';
import type { PixOption } from './support';

/**
 * Contrato entre o processo principal e a interface.
 *
 * O renderer roda isolado e sem Node; tudo o que toca o disco passa por aqui.
 * Uma regra atravessa as chamadas destrutivas: a interface só devolve
 * identificadores (categoria + caminho) de coisas que o processo principal
 * acabou de listar. Caminho que não veio da última análise é ignorado.
 * Processos seguem a mesma regra: só pid e grupo da última leitura de memória,
 * conferidos de novo antes do sinal.
 */

export const CHANNELS = {
  systemInfo: 'system:info',
  whatsNew: 'system:whats-new',
  historyGet: 'history:get',
  scanRun: 'scan:run',
  scanProgress: 'scan:progress',
  cleanRun: 'clean:run',
  cleanProgress: 'clean:progress',
  appsList: 'apps:list',
  appsProgress: 'apps:progress',
  appsUninstall: 'apps:uninstall',
  maintenanceRun: 'maintenance:run',
  maintenanceInfo: 'maintenance:info',
  maintenanceNoDsStore: 'maintenance:no-ds-store',
  startupList: 'startup:list',
  startupSetEnabled: 'startup:set-enabled',
  loginApps: 'startup:login-apps',
  loginAppSet: 'startup:login-app-set',
  diskList: 'disk:list',
  diskProgress: 'disk:progress',
  diskTrash: 'disk:trash',
  diskWhole: 'disk:whole',
  diskWholeProgress: 'disk:whole-progress',
  aiScan: 'ai:scan',
  aiProgress: 'ai:progress',
  aiRemove: 'ai:remove',
  openLoginItems: 'shell:login-items',
  openAutomation: 'shell:automation',
  openFullDiskAccess: 'shell:full-disk-access',
  openExternal: 'shell:open-external',
  reveal: 'shell:reveal',
  copyPixCode: 'support:copy-pix',
  performanceSample: 'performance:sample',
  performanceMemory: 'performance:memory',
  performanceEnd: 'performance:end',
  openActivityMonitor: 'shell:activity-monitor',
  updateState: 'update:state',
  updateChanged: 'update:changed',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  agentsInfo: 'agents:info',
  agentsCopy: 'agents:copy',
} as const;

export interface ItemDTO {
  path: string;
  name: string;
  size: number;
  isDirectory: boolean;
  /** Milissegundos desde a época. */
  modifiedAt?: number;
  /** Diz mais que o caminho e aparece no lugar dele (ex.: "iPhone 17 Pro · iOS 26.2"). */
  detail?: string;
  /** Quando foi aberto pela última vez, nos itens que se abrem em vez de se escrever. */
  usedAt?: number;
  /** Avisos que a interface traduz. Item `running` não pode ser marcado. */
  flags?: ItemFlag[];
}

export interface ScanResultDTO {
  categoryId: CategoryId;
  items: ItemDTO[];
  totalSize: number;
  error?: string;
  /** Não deu para medir: o total zero não quer dizer que não há o que limpar. */
  unmeasured?: Unmeasured;
}

export interface ScanProgress {
  completed: number;
  total: number;
  result: ScanResultDTO;
}

export interface CleanSelection {
  categoryId: CategoryId;
  paths: string[];
}

export interface CleanOptions {
  /** Percorre tudo sem apagar nada. */
  dryRun?: boolean;
}

export interface CleanResultDTO {
  categoryId: CategoryId;
  cleanedItems: number;
  freedSpace: number;
  errors: string[];
}

export interface CleanSummaryDTO {
  results: CleanResultDTO[];
  totalFreedSpace: number;
  totalCleanedItems: number;
  totalErrors: number;
  dryRun: boolean;
}

export interface CleanProgress {
  completed: number;
  total: number;
  /** Categoria em andamento; ausente no aviso final. */
  categoryId?: CategoryId;
  /** Bytes já apagados e o total escolhido: é por eles que a barra anda. */
  doneBytes: number;
  totalBytes: number;
}

export interface SystemInfo {
  appVersion: string;
  osVersion: string;
  locale: string;
  modelName: string;
  chip: string;
  memory: string;
  disk: {
    volumeName: string;
    total: number;
    free: number;
  };
  fullDiskAccess: boolean;
}

export interface HistoryEntry {
  at: number;
  kind: 'clean' | 'uninstall';
  freedSpace: number;
  items: number;
  /** Categorias limpas, ou nomes dos apps removidos. */
  labels: string[];
}

export interface History {
  /** Primeiro uso registrado; base do "desde ...". */
  since: number;
  totalFreedSpace: number;
  totalItems: number;
  entries: HistoryEntry[];
}

export interface InstalledAppDTO {
  name: string;
  path: string;
  size: number;
  /** Na Biblioteca da conta. `personal` são configurações e documentos, que dá para manter. */
  related: Array<{ path: string; size: number; personal: boolean }>;
  /** Fora da conta, em /Library: jobs do launchd e ajudantes. Só saem com a senha de administrador. */
  system: Array<{ path: string; size: number }>;
  totalSize: number;
  /** Ícone do app como data URL. */
  icon?: string;
}

export interface AppsProgress {
  completed: number;
  total: number;
}

export interface UninstallOptionsDTO {
  /** Deixa configurações e documentos para uma reinstalação. */
  keepPersonal?: boolean;
}

export interface UninstallResultDTO {
  uninstalled: number;
  freedSpace: number;
  /** Nomes dos apps que não puderam ser removidos. */
  errors: string[];
  /** Arquivos fora da conta: quantos saíram e quantos ficaram, se a senha foi negada ou deu erro. */
  system?: { removed: number; kept: number };
}

export type MaintenanceTask = 'dns' | 'quicklook' | 'spotlight' | 'snapshots';

/** O que a tela de manutenção mostra antes de qualquer tarefa rodar. Nulo quando não deu para saber. */
export interface MaintenanceInfo {
  /** Bytes que o macOS libera sozinho quando precisa. */
  purgeable: number | null;
  /** Datas dos snapshots locais do Time Machine no disco de inicialização. */
  snapshots: string[];
  /** Se o Spotlight indexa o disco de inicialização. */
  spotlight: boolean | null;
  /** Se o Finder deixou de gravar .DS_Store em pastas de rede e pendrives. */
  noDsStore: boolean | null;
}

export interface MaintenanceResultDTO {
  success: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface DiskEntryDTO {
  name: string;
  path: string;
  /** Bytes ocupados no disco. */
  size: number;
  directory: boolean;
}

/** Uma pasta da conta e o que tem dentro, do maior para o menor. */
export interface DiskFolderDTO {
  path: string;
  /** Da pasta pessoal até aqui. */
  crumbs: Array<{ name: string; path: string }>;
  size: number;
  entries: DiskEntryDTO[];
  /** Quando a pasta pessoal foi medida. */
  scannedAt: number;
  /** Tamanho da pasta pessoal inteira. */
  home: number;
  disk: { total: number; free: number };
}

/** Enquanto mede: quanto do primeiro nível já está somado e por onde o du anda. */
export interface DiskProgress {
  bytes: number;
  path: string;
}

/**
 * O disco inteiro, em partes que fecham a conta com o APFS. O que é do sistema
 * vem dos volumes, na hora; o volume de dados é separado por duas medidas com
 * `du` (fora da pasta pessoal, e a própria pasta pessoal), e o que nenhuma delas
 * alcança aparece com o próprio nome, em vez de espalhado pelos outros.
 */

/**
 * A fototeca do Fotos é um pacote: inteira ou aos pedaços, nada dela vai para a
 * Lixeira pelo explorador, ou o Fotos perde a biblioteca.
 */
export const isInPhotosLibrary = (path: string): boolean => /\.photoslibrary(\/|$)/i.test(path);

/** Ordem fixa: é a ordem da barra, da legenda e das cores. */
export const WHOLE_SEGMENTS = [
  'macos',
  'boot',
  'vm',
  'system-data',
  'unknown',
  'pending',
  'caches',
  'dev',
  'home',
  'apps',
  'others',
  'other-volumes',
] as const;
export type WholeSegmentId = (typeof WHOLE_SEGMENTS)[number];
/** Do macOS (não dá para mexer), sem dono conhecido, ou da pessoa. */
export type WholeGroup = 'system' | 'unknown' | 'yours';

/** apfs: o volume informou; du: soma das pastas; rest: o que sobra de uma subtração; statfs: reserva sem APFS. */
export type WholeSource = 'apfs' | 'du' | 'rest' | 'statfs';

export interface WholePartDTO {
  /** Nome do volume ("Preboot") ou caminho visível ("/Library/Developer"); vazio em `special`. */
  label: string;
  /** Caminho visível, para mostrar no Finder; ausente em volume e subtração. */
  path?: string;
  bytes: number;
  source: WholeSource;
  /** Partes sem nome próprio, que a interface traduz. */
  special?: 'structure';
}

export interface WholeSegmentDTO {
  id: WholeSegmentId;
  group: WholeGroup;
  bytes: number;
  /** De onde vem cada byte: a soma das partes é `bytes`. */
  parts: WholePartDTO[];
  /** As maiores subpastas, para dizer onde dentro dele. */
  top: Array<{ label: string; path: string; bytes: number }>;
  /** O macOS negou alguma pasta daqui: o número é um piso. */
  partial: boolean;
}

export const HOME_SHARES = ['dev', 'ai', 'caches', 'icloud', 'photos', 'mail', 'messages', 'trash', 'app-data', 'rest'] as const;
export type HomeShareId = (typeof HOME_SHARES)[number];

/** Uma fatia da pasta pessoal; as fatias somam a pasta inteira. */
export interface HomeShareDTO {
  id: HomeShareId;
  bytes: number;
  /** Caminhos que existem e entraram, do maior para o menor. */
  paths: Array<{ path: string; bytes: number }>;
  partial: boolean;
}

export type WholePhase = 'idle' | 'running' | 'done' | 'failed';

export interface WholeDiskDTO {
  volumeName: string;
  /** `basic` quando o diskutil não respondeu: o sistema vira um bloco só, tirado do statfs. */
  mode: 'apfs' | 'basic';
  total: number;
  free: number;
  /** O que o Finder soma ao livre; já está dentro dos segmentos e nunca é somado de novo. */
  purgeable: number | null;
  /** Datas dos snapshots locais do Time Machine. */
  snapshots: string[];
  /** O que o volume de dados ocupa agora. */
  data: number;
  /** macOS, inicialização, recuperação e memória virtual, mais a estrutura do APFS. */
  systemVolumes: number;
  otherVolumes: number;
  /** Estrutura do próprio APFS (já dentro de `boot`). */
  overhead: number;
  /** Na ordem de WHOLE_SEGMENTS, só os maiores que zero. Σ bytes + free === total quando overcount é 0. */
  segments: WholeSegmentDTO[];
  /** A pasta pessoal por fatias, que somam o segmento `home`. Nulo antes de medi-la. */
  home: HomeShareDTO[] | null;
  homePath: string;
  phases: { outside: WholePhase; home: WholePhase };
  /** A mais antiga das duas medidas; nulo enquanto alguma não terminou. */
  measuredAt: number | null;
  /** O quanto as pastas somam além do que o volume de dados ocupa (clones do APFS contados de novo). */
  overcount: number;
  /** Quanto o volume de dados mudou desde o fim da medida. */
  drift: number;
  /** A medida ficou para trás: o disco mudou mais de 1 GB, ou houve uma limpeza depois dela. */
  stale: boolean;
  /** A pasta pessoal fica em outro disco e não entra na conta. */
  homeElsewhere: boolean;
  /** Contas deste Mac que não dá para medir sem senha. */
  otherAccounts: number;
  fullDiskAccess: boolean;
}

export interface WholeDiskProgress {
  phase: 'outside' | 'home';
  bytes: number;
  path: string;
  /** A fase acabou (ou já estava medida e foi reaproveitada): a tela pede o disco de novo. */
  done?: boolean;
  /** A fase não terminou: a tela mostra o erro dela, sem o "pronto". */
  failed?: boolean;
}

/** Dias sem uso para o que uma ferramenta de IA deixou contar como frio. */
export const AI_COLD_DAYS = 7;

/** Como a tela de IA agrupa as ferramentas. */
export type AiFamily = 'assistant' | 'editor' | 'model' | 'automation';

/** As ferramentas que a tela de IA conhece. O nome é a marca: igual nos dois idiomas. */
export const AI_TOOLS = {
  'claude-code': { name: 'Claude Code', family: 'assistant' },
  'claude-desktop': { name: 'Claude', family: 'assistant' },
  codex: { name: 'Codex', family: 'assistant' },
  chatgpt: { name: 'ChatGPT', family: 'assistant' },
  'gemini-cli': { name: 'Gemini CLI', family: 'assistant' },
  copilot: { name: 'GitHub Copilot', family: 'assistant' },
  opencode: { name: 'opencode', family: 'assistant' },
  aider: { name: 'Aider', family: 'assistant' },
  goose: { name: 'Goose', family: 'assistant' },
  amp: { name: 'Amp', family: 'assistant' },
  'qwen-code': { name: 'Qwen Code', family: 'assistant' },
  crush: { name: 'Crush', family: 'assistant' },
  granola: { name: 'Granola', family: 'assistant' },
  conductor: { name: 'Conductor', family: 'assistant' },
  'claude-squad': { name: 'Claude Squad', family: 'assistant' },
  'vibe-kanban': { name: 'Vibe Kanban', family: 'assistant' },
  crystal: { name: 'Crystal', family: 'assistant' },
  vscode: { name: 'VS Code', family: 'editor' },
  cursor: { name: 'Cursor', family: 'editor' },
  windsurf: { name: 'Windsurf', family: 'editor' },
  antigravity: { name: 'Antigravity', family: 'editor' },
  trae: { name: 'Trae', family: 'editor' },
  kiro: { name: 'Kiro', family: 'editor' },
  zed: { name: 'Zed', family: 'editor' },
  cline: { name: 'Cline', family: 'editor' },
  'roo-code': { name: 'Roo Code', family: 'editor' },
  'kilo-code': { name: 'Kilo Code', family: 'editor' },
  continue: { name: 'Continue', family: 'editor' },
  jetbrains: { name: 'JetBrains AI', family: 'editor' },
  'lm-studio': { name: 'LM Studio', family: 'model' },
  ollama: { name: 'Ollama', family: 'model' },
  'hugging-face': { name: 'Hugging Face', family: 'model' },
  jan: { name: 'Jan', family: 'model' },
  gpt4all: { name: 'GPT4All', family: 'model' },
  'chrome-ai': { name: 'Chrome (Gemini Nano)', family: 'model' },
  rembg: { name: 'rembg', family: 'model' },
  torch: { name: 'PyTorch', family: 'model' },
  whisper: { name: 'Whisper', family: 'model' },
  remotion: { name: 'Remotion', family: 'automation' },
  'chrome-headless': { name: 'Chrome headless', family: 'automation' },
  playwright: { name: 'Playwright', family: 'automation' },
  puppeteer: { name: 'Puppeteer', family: 'automation' },
  npx: { name: 'npx', family: 'automation' },
} as const satisfies Record<string, { name: string; family: AiFamily }>;

export type AiToolId = keyof typeof AI_TOOLS;

/** O que é cada coisa que uma ferramenta de IA deixou no disco. */
export type AiKind =
  /** Conversas e transcrições. */
  | 'sessions'
  /** Cópia do repositório onde um agente trabalhou. */
  | 'worktree'
  /** Pontos de volta: rewind, snapshots de edição, histórico de arquivos. */
  | 'checkpoints'
  /** Sessões que rodaram em segundo plano e o rascunho delas. */
  | 'jobs'
  /** Rascunho de sessão em /tmp. */
  | 'scratch'
  | 'cache'
  /** Índice de busca do código, refeito sozinho. */
  | 'index'
  | 'logs'
  | 'model'
  /** Motores e runtimes baixados pela ferramenta (Python, llama.cpp, Node). */
  | 'runtime'
  /** Versão antiga de um binário ou de uma extensão. */
  | 'versions'
  /** Temporário de automação: perfil de navegador, sobra de render. */
  | 'temp'
  /** Pacote baixado pelo npx, quase sempre para rodar um servidor MCP. */
  | 'packages'
  /** Disco de máquina virtual. */
  | 'vm'
  /** O que ficou de um app que já foi desinstalado. */
  | 'leftovers';

/** Por que um item não pode sair agora. */
export type AiBlock =
  /** Um processo vivo está usando. */
  | 'in-use'
  /** O app está aberto: feche-o para remover. */
  | 'app-open'
  /** Sessão aberta agora. */
  | 'live-session'
  /** Worktree com mudança que não foi commitada. */
  | 'uncommitted'
  /** Worktree com commits que não estão em nenhum branch. */
  | 'detached'
  /** Worktree com um segredo ignorado pelo git (.env, chave) que só existe nela. */
  | 'env-only'
  /** Worktree trancada por uma ferramenta que ainda roda. */
  | 'locked'
  /** Worktree com submódulo: o git só a tira à força, e o repositório do submódulo iria junto. */
  | 'submodule'
  /** Worktree com arquivo ignorado pelo git que é trabalho (render, imagem, outro repositório) ou que não deu para ler inteiro. */
  | 'ignored-work'
  /** É a versão em uso. */
  | 'current'
  /** O macOS ou a própria ferramenta apaga sozinho. */
  | 'self-cleaning'
  /** Só sai pelo próprio app, que sabe o que mais limpar junto. */
  | 'via-app'
  /** Está no git do projeto. */
  | 'tracked'
  /** Não deu para conferir agora (o git falhou, ou o item mudou desde a análise). */
  | 'unverified'
  /** Mexido há menos de uma hora: pode ser de algo que ainda está rodando. */
  | 'recent'
  /** Sai pelo app da ferramenta, que precisa estar aberto (o ollama rm fala com o servidor). */
  | 'app-closed';

/** Um aviso a mais, quando o texto do tipo não basta. */
export type AiHint =
  /** O Claude Code apaga sozinho as sessões mais velhas que cleanupPeriodDays. */
  | 'cleanup-period'
  /** O modelo volta se a IA no dispositivo do Chrome continuar ligada. */
  | 'chrome-ai'
  /** O disco da VM do Cowork sai pelo app Claude. */
  | 'cowork-vm'
  /** O macOS apaga o que fica três dias sem uso em /tmp. */
  | 'tmp-cleaner'
  /** O branch e os commits ficam no repositório. */
  | 'branch-kept'
  /** A ferramenta baixa de novo quando precisar. */
  | 'redownload'
  /** Sai pelo comando da própria ferramenta (ollama rm). */
  | 'tool-command'
  /** Arquive no app antes: apagar direto deixa a conversa na lista, sem abrir. */
  | 'archive-first'
  /** Depois de remover, /chronicle reindex no Copilot CLI acerta a busca. */
  | 'reindex'
  /** O modelo nunca foi carregado desde o download. */
  | 'never-loaded'
  /** Leva junto as imagens geradas na conversa, que podem ser a única cópia. */
  | 'generated-images'
  /** Conversa guardada de propósito (/chat save da Gemini CLI). */
  | 'saved-chat';

export interface AiItemDTO {
  /** Identifica o item na última análise; é o que a interface devolve para remover. */
  id: string;
  tool: AiToolId;
  kind: AiKind;
  /** Nome do que está ali (projeto, modelo, versão, worktree), como está no disco. */
  label: string;
  /** Pasta do projeto a que pertence, quando dá para saber. */
  project: string | null;
  /** O caminho que "Mostrar no Finder" aponta. */
  path: string;
  /** Bytes no disco. Clones do APFS contam inteiros, então o que volta pode ser menos. */
  size: number;
  /** Quantas sessões, arquivos ou pastas o item junta. */
  count: number;
  /** Último uso, em ms; zero quando não há como saber. */
  lastUsed: number;
  /** `low` quando a data é a do download ou da instalação, e não a do uso. */
  confidence: 'high' | 'low';
  /** Frio: mais de AI_COLD_DAYS sem uso, ou lixo em qualquer idade. */
  heat: 'hot' | 'cold';
  /** Lixo em qualquer idade: temporário sem dono vivo, ou versão que nada mais usa. */
  junk?: 'orphan' | 'old-version';
  safety: 'safe' | 'moderate';
  /** Como sai: para a Lixeira, pelo git, pelo comando da ferramenta, ou não sai (só se mostra). */
  removal: 'trash' | 'git' | 'command' | 'none';
  blocked?: AiBlock;
  hint?: AiHint;
}

export interface AiScanDTO {
  scannedAt: number;
  items: AiItemDTO[];
  /** Ferramentas cuja leitura falhou; o resto da lista vale. */
  failed: string[];
}

export interface AiProgress {
  done: number;
  total: number;
}

export interface AiRemoveResultDTO {
  removed: number;
  freedSpace: number;
  /** O que não saiu e, quando se sabe, por quê. */
  failed: Array<{ id: string; blocked?: AiBlock }>;
}

/**
 * De quem é o item: da sua conta, de todas as contas, do sistema, ou o ajudante que um app
 * cadastra para abrir junto com a conta.
 */
export type StartupScope = 'user' | 'agent' | 'daemon' | 'helper';
/**
 * Ao carregar (entrar na conta, ou ligar o Mac para o sistema), de tempos em tempos ou quando
 * chamado; `unknown` quando só o root lê o plist.
 */
export type StartupWhen = 'load' | 'schedule' | 'demand' | 'unknown';

/** Algo que o launchd abre sozinho. */
export interface StartupItemDTO {
  /** O que a interface devolve para ligar e desligar: o plist, ou o rótulo do ajudante. */
  id: string;
  label: string;
  /** O plist que cadastra o item, ou o app do ajudante; é ele que "Mostrar no Finder" aponta. */
  path: string;
  scope: StartupScope;
  /** Nome do app dono, quando dá para saber. */
  app: string | null;
  program: string | null;
  when: StartupWhen;
  /** O programa que ele chama não existe mais: sobra de app removido. */
  missing: boolean;
  disabled: boolean;
  running: boolean;
  /**
   * O MacleanFy liga e desliga o item, só na sua conta. Serviços do sistema pedem a senha de
   * administrador e ficam com os Ajustes do Mac.
   */
  toggleable: boolean;
}

/** Um app da lista "Abrir ao iniciar sessão" dos Ajustes. */
export interface LoginAppDTO {
  name: string;
  path: string;
  /** Abre escondido. */
  hidden: boolean;
  /** Tirado da lista pelo MacleanFy: não abre mais sozinho e pode voltar. */
  off: boolean;
}

/**
 * `unasked`: o macOS ainda não perguntou se o MacleanFy pode ler a lista; `denied`: a pessoa
 * não deixou; `error`: o System Events não respondeu.
 */
export type LoginAppsStatus = 'unasked' | 'granted' | 'denied' | 'error';

export interface LoginAppsDTO {
  status: LoginAppsStatus;
  apps: LoginAppDTO[];
}

export type ThermalState = 'unknown' | 'nominal' | 'fair' | 'serious' | 'critical';
export type MemoryPressure = 'normal' | 'warning' | 'critical';

/** Por que um processo não tem o botão de encerrar. */
export type MemoryBlock =
  /** Do macOS: encerrar pode travar o Mac ou desconectar a sessão. */
  | 'system'
  /** Serviço do macOS que um app está usando (as páginas do Safari, a VM do Docker): costuma sair com o app. */
  | 'service'
  /** De outro usuário do Mac (root, _windowserver): só com senha de administrador. */
  | 'other-user'
  /** O próprio MacleanFy, os processos dele e de onde ele veio. */
  | 'self'
  /** O shell de um terminal: fecha-se a aba ou a janela. */
  | 'shell';

/**
 * Quando nenhum processo de um grupo pode sair, o motivo que o grupo mostra é o primeiro
 * desta lista que aparecer nele. Vale no processo principal, no demo e na interface.
 */
export const MEMORY_BLOCK_ORDER: readonly MemoryBlock[] = ['self', 'system', 'service', 'other-user', 'shell'];

export interface MemoryProcessDTO {
  pid: number;
  /** Nome do executável ("Google Chrome Helper (Renderer)"); no principal, o nome do app. Nunca o caminho. */
  name: string;
  /** Bytes. Pegada (phys_footprint), a coluna "Memória" do Monitor de Atividade; RSS quando `source` é 'rss'. */
  memory: number;
  /** % de um núcleo, média do ps. */
  cpu: number;
  /** O processo do app: é ele que recebe o pedido para sair. */
  main: boolean;
  blocked?: MemoryBlock;
}

/** Um app (ou um executável) e todos os processos dele, somados. */
export interface MemoryGroupDTO {
  /** Identifica o grupo nas leituras: `app:<caminho do .app>` ou `exe:<nome>`. Igual de uma leitura para a outra. */
  key: string;
  name: string;
  /** `app`: há um app aberto, que recebe o pedido para sair; `process`: só processos. */
  kind: 'app' | 'process';
  memory: number;
  cpu: number;
  /** Do que mais usa memória para o que menos usa. */
  processes: MemoryProcessDTO[];
  /** Quantos dos processos o MacleanFy pode encerrar. */
  endable: number;
  /** Presente quando nenhum pode: o motivo que vale para o grupo. */
  blocked?: MemoryBlock;
}

/** Para onde a memória está indo agora. */
export interface MemoryReportDTO {
  at: number;
  /** `footprint` normalmente; `rss` quando o top não respondeu e os números vieram do ps. */
  source: 'footprint' | 'rss';
  /** Do que mais usa para o que menos usa. */
  groups: MemoryGroupDTO[];
  /** Soma de todos os processos. Não fecha com `used`: veja a nota da tela. */
  total: number;
  count: number;
  /** "Memória em uso", contada como o cartão Memória conta (vm_stat). */
  used: number;
  /** Memória física do Mac. */
  physical: number;
  /** Do total, o que é do macOS e de outros usuários (`system` e `other-user`; sem os `service`). */
  system: number;
}

/** O que a interface pede para encerrar: só processos de um grupo da última leitura. */
export interface EndRequestDTO {
  key: string;
  pids: number[];
  /** SIGKILL na hora, sem pedido para sair. */
  force: boolean;
}

export interface EndResultDTO {
  /** Saíram (ou já tinham saído) depois do pedido. */
  ended: number[];
  /** Memória que eles usavam na última leitura, somada: aproximada. */
  freed: number;
  /** Ainda abertos no fim da espera, ou principais que não receberam o pedido: são os que dá para forçar. */
  running: number[];
  /** Dos `running`, os principais a quem não deu para pedir que saíssem (recusado, app não achado, osascript sem resposta). */
  unasked: number[];
  /** Não receberam nada: não estavam na última leitura, não podem ser encerrados, mudaram desde ela ou dependiam de um app que não recebeu o pedido. */
  skipped: number;
  /** O macOS recusou o pedido (`refused`) ou o sinal (EPERM e outros). */
  failed: number;
}

export interface BatteryDTO {
  percent: number;
  charging: boolean;
  plugged: boolean;
  cycles: number;
  /** Capacidade atual sobre a de fábrica, de 0 a 1. */
  health: number | null;
  /** Graus Celsius. */
  temperature: number | null;
}

/**
 * Algo que explica um Mac lento. O diagnóstico só lê: aponta o que pesa e o
 * que fazer, e nunca encerra nem muda nada.
 */
export type PerformanceFinding =
  | { id: 'memory'; severity: 'warning' | 'critical'; apps: string[] }
  | { id: 'swap'; severity: 'warning'; used: number; apps: string[] }
  | { id: 'cpu'; severity: 'warning'; load: number; cores: number; apps: string[] }
  | { id: 'runaway'; severity: 'warning'; app: string; hours: number; average: number }
  | { id: 'spotlight'; severity: 'info'; cpu: number }
  | { id: 'thermal'; severity: 'warning' | 'critical' }
  | { id: 'uptime'; severity: 'info' | 'warning'; days: number };

export type FindingSeverity = PerformanceFinding['severity'];

/** Como o Mac está agora. Taxas em bytes por segundo, medidas desde a leitura anterior. */
export interface PerformanceSample {
  at: number;
  cpu: {
    /** De 0 a 1, média de todos os núcleos. */
    usage: number;
    cores: number[];
    /** Média de 1, 5 e 15 minutos. */
    load: number[];
  };
  memory: {
    total: number;
    used: number;
    cached: number;
    pressure: MemoryPressure;
    swapUsed: number;
    swapTotal: number;
  };
  disk: { read: number; write: number };
  network: { iface: string | null; down: number; up: number };
  battery: BatteryDTO | null;
  /** Segundos desde que o Mac ligou. */
  uptime: number;
  thermal: ThermalState;
  findings: PerformanceFinding[];
}

/**
 * Em que pé está a atualização do app. Quem decide é o processo principal; a
 * interface só mostra e pede o próximo passo.
 */
export type UpdateState =
  /** Rodando do código-fonte: não há instalação para atualizar. */
  | { status: 'unsupported' }
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; checkedAt: number }
  | { status: 'available'; version: string }
  | { status: 'downloading'; version: string; transferred: number; total: number }
  /** Baixada e conferida; entra quando o app reiniciar ou for fechado. */
  | { status: 'ready'; version: string }
  | { status: 'error' };

/** O servidor MCP dos agentes de IA, como a página Sobre mostra. */
export interface AgentsInfo {
  /** O comando que liga o Claude Code ao app instalado; nulo rodando do código-fonte. */
  command: string | null;
  /** O app está atendendo os agentes (o socket abriu). */
  listening: boolean;
}

export type Unsubscribe = () => void;

export interface MacleanFyApi {
  system: {
    info(): Promise<SystemInfo>;
    /** A versão recém-instalada ou atualizada, só na primeira abertura dela; senão, nulo. */
    whatsNew(): Promise<string | null>;
    openFullDiskAccessSettings(): Promise<void>;
    openExternal(url: string): Promise<void>;
    reveal(path: string): Promise<void>;
    /** Copia um dos códigos Pix do projeto para a área de transferência. */
    copyPixCode(option: PixOption): Promise<void>;
    /** Como ligar um agente de IA ao app (docs/mcp.md). */
    agents(): Promise<AgentsInfo>;
    /** Copia o comando que liga o Claude Code ao MacleanFy. */
    copyAgentCommand(): Promise<void>;
  };
  history: {
    get(): Promise<History>;
  };
  scan: {
    /** Sem lista, analisa todas as categorias. */
    run(categoryIds?: CategoryId[]): Promise<ScanResultDTO[]>;
    onProgress(listener: (progress: ScanProgress) => void): Unsubscribe;
  };
  clean: {
    run(selection: CleanSelection[], options?: CleanOptions): Promise<CleanSummaryDTO>;
    onProgress(listener: (progress: CleanProgress) => void): Unsubscribe;
  };
  apps: {
    list(): Promise<InstalledAppDTO[]>;
    onProgress(listener: (progress: AppsProgress) => void): Unsubscribe;
    uninstall(appPaths: string[], options?: UninstallOptionsDTO): Promise<UninstallResultDTO>;
  };
  performance: {
    sample(): Promise<PerformanceSample>;
    /** Cada app e os processos dele, com a memória como o Monitor de Atividade mostra. Só lê. */
    memory(): Promise<MemoryReportDTO>;
    /**
     * Só processos que a última leitura mostrou, de um grupo. Sem `force`, o app recebe o pedido para sair
     * (como o menu Encerrar) e processo sem app recebe SIGTERM; com `force`, SIGKILL. Espera sair antes de voltar.
     */
    end(request: EndRequestDTO): Promise<EndResultDTO>;
    openActivityMonitor(): Promise<void>;
  };
  disk: {
    /**
     * Sem caminho, a pasta pessoal. `cachedOnly` não mede nada: devolve nulo se
     * ainda não houver medida. `refresh` mede tudo de novo.
     */
    list(path?: string, options?: { refresh?: boolean; cachedOnly?: boolean }): Promise<DiskFolderDTO | null>;
    onProgress(listener: (progress: DiskProgress) => void): Unsubscribe;
    /** Só algo que a última listagem mostrou. */
    trash(path: string): Promise<boolean>;
    /**
     * O disco inteiro. Sem `measure`, só lê os volumes e o que já estiver medido:
     * nunca roda du. `measure` mede o que falta; `refresh` mede tudo de novo.
     */
    whole(options?: { measure?: boolean; refresh?: boolean }): Promise<WholeDiskDTO>;
    onWholeProgress(listener: (progress: WholeDiskProgress) => void): Unsubscribe;
  };
  ai: {
    /** Lê o que as ferramentas de IA deixaram no disco. Só lê: nada muda. */
    scan(): Promise<AiScanDTO>;
    onProgress(listener: (progress: AiProgress) => void): Unsubscribe;
    /** Só itens da última análise; cada um é conferido de novo antes de sair. */
    remove(ids: string[]): Promise<AiRemoveResultDTO>;
  };
  startup: {
    list(): Promise<StartupItemDTO[]>;
    /**
     * Só itens da última lista que o app sabe ligar e desligar. Vale a partir do próximo login:
     * o que está aberto continua aberto. Verdadeiro se o macOS confirmou a mudança.
     */
    setEnabled(id: string, on: boolean): Promise<boolean>;
    /**
     * Os apps de "Abrir ao iniciar sessão", lidos pelo System Events. Só com `ask` o macOS
     * pergunta pela permissão; sem ele, a lista só vem se a permissão já foi dada antes.
     */
    loginApps(ask?: boolean): Promise<LoginAppsDTO>;
    /** Só apps da última lista. `done` diz se o macOS fez a mudança; `list` é a lista lida depois. */
    setLoginApp(path: string, on: boolean): Promise<{ done: boolean; list: LoginAppsDTO }>;
    /** Ajustes → Geral → Itens de Início, onde se liga e desliga cada um. */
    openSettings(): Promise<void>;
    /** Ajustes → Privacidade e Segurança → Automação, para devolver a permissão negada. */
    openAutomationSettings(): Promise<void>;
  };
  maintenance: {
    info(): Promise<MaintenanceInfo>;
    run(task: MaintenanceTask): Promise<MaintenanceResultDTO>;
    /** Liga ou desliga a gravação de .DS_Store em pastas de rede e pendrives. */
    setNoDsStore(on: boolean): Promise<MaintenanceResultDTO>;
  };
  updates: {
    state(): Promise<UpdateState>;
    /** Busca pedida por quem usa: sempre termina num estado que a tela mostra. */
    check(): Promise<void>;
    download(): Promise<void>;
    /** Fecha o app, instala a versão baixada e abre de novo. */
    install(): Promise<void>;
    onChange(listener: (state: UpdateState) => void): Unsubscribe;
  };
}
