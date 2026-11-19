import { create } from 'zustand';
import { CATEGORIES, type CategoryId } from '../../../core/types';
import type {
  AiProgress,
  AiRemoveResultDTO,
  AiScanDTO,
  AppsProgress,
  CleanProgress,
  CleanSummaryDTO,
  History,
  InstalledAppDTO,
  ItemDTO,
  ScanResultDTO,
  SystemInfo,
  UninstallOptionsDTO,
  UninstallResultDTO,
  UpdateState,
} from '../../../shared/api';
import { initialLocale, persistLocale, type Locale } from '../i18n/locale';
import { isRemovable, isSurelyCold } from '../lib/ai';
import { hasReleaseNotes } from '../lib/releases';
import { ALL_CATEGORY_IDS, type GroupRoute } from '../lib/catalog';

export type Route =
  | 'overview'
  | 'performance'
  | 'smart'
  | GroupRoute
  | 'disk'
  | 'ai'
  | 'uninstaller'
  | 'maintenance'
  | 'support'
  | 'about';

const ROUTES: Route[] = [
  'overview',
  'performance',
  'smart',
  'system',
  'development',
  'storage',
  'browsers',
  'large',
  'disk',
  'ai',
  'uninstaller',
  'maintenance',
  'support',
  'about',
];

function initialRoute(): Route {
  const hash = window.location.hash.replace(/^#/, '');
  return ROUTES.includes(hash as Route) ? (hash as Route) : 'overview';
}

type Selection = Partial<Record<CategoryId, ReadonlySet<string>>>;

interface State {
  locale: Locale;
  route: Route;
  system: SystemInfo | null;
  history: History | null;

  scanning: boolean;
  /** Categorias ainda sem resposta na análise em curso. */
  pending: CategoryId[];
  scanDone: number;
  scanTotal: number;
  results: Partial<Record<CategoryId, ScanResultDTO>>;
  scannedAt: number | null;
  selection: Selection;

  cleaning: boolean;
  cleanProgress: CleanProgress | null;

  apps: InstalledAppDTO[] | null;
  appsLoading: boolean;
  appsProgress: AppsProgress | null;
  appSelection: ReadonlySet<string>;

  /** Medindo o espaço da conta; a captura de tela espera acabar. */
  diskBusy: boolean;
  /** Lendo ou medindo o disco inteiro; separado do explorador para um não desligar o outro. */
  diskWholeBusy: boolean;
  /** A lista de memória da tela Desempenho ainda sem a primeira leitura, ou esperando um app sair: a captura espera. */
  memoryBusy: boolean;
  /** Quem abriu a tela de disco pelo cartão da Visão geral quer o disco inteiro: a tela começa a medir sozinha. */
  diskIntent: 'whole' | null;

  /** O que as ferramentas de IA deixaram no disco, na última análise. */
  ai: AiScanDTO | null;
  aiLoading: boolean;
  aiProgress: AiProgress | null;
  /** A última análise falhou inteira (não só uma ferramenta). */
  aiError: boolean;
  aiSelection: ReadonlySet<string>;

  update: UpdateState;
  /** O aviso de atualização está aberto? Abre sozinho uma vez por versão e quando ela fica pronta. */
  updatePrompt: boolean;
  /** A versão cujas novidades estão abertas: a recém-instalada, na primeira abertura dela. */
  whatsNew: string | null;

  init(): Promise<void>;
  setLocale(locale: Locale): void;
  navigate(route: Route): void;
  /** Relê o disco do cartão de saúde e o histórico. Pedidos durante uma leitura viram uma só a mais; nunca rejeita. */
  refresh(): Promise<void>;
  scan(categoryIds?: CategoryId[]): Promise<void>;
  setCategorySelected(id: CategoryId, selected: boolean): void;
  toggleItem(id: CategoryId, path: string): void;
  clean(categoryIds: CategoryId[], dryRun: boolean): Promise<CleanSummaryDTO>;
  loadApps(): Promise<void>;
  toggleApp(path: string): void;
  uninstallSelected(options?: UninstallOptionsDTO): Promise<UninstallResultDTO>;
  setUpdatePrompt(open: boolean): void;
  closeWhatsNew(): void;
  setDiskBusy(busy: boolean): void;
  setDiskWholeBusy(busy: boolean): void;
  setMemoryBusy(busy: boolean): void;
  /** Vai para o disco inteiro, a partir do cartão da Visão geral. */
  openWholeDisk(): void;
  /** O pedido do cartão vale uma vez: quem o lê o apaga. */
  consumeDiskIntent(): 'whole' | null;

  loadAi(): Promise<void>;
  toggleAiItem(id: string): void;
  setAiSelected(ids: readonly string[], selected: boolean): void;
  /** Marca o que se sabe frio e pode sair; com `ids`, só entre eles (o que o filtro mostra). */
  selectColdAi(ids?: readonly string[]): void;
  clearAiSelection(): void;
  removeAiSelected(): Promise<AiRemoveOutcome>;
}

/**
 * Só o que é seguro já vem marcado; o resto espera a escolha de quem usa.
 * O Docker fica de fora mesmo sendo "seguro": a limpeza dele é um prune de tudo
 * o que não está em uso — dezenas de GB de imagens num clique que ninguém pediu.
 */
/** Item que está aberto agora (um simulador ligado, por exemplo): aparece, mas não se marca. */
export function isLocked(item: ItemDTO): boolean {
  return item.flags?.includes('running') ?? false;
}

function defaultSelection(result: ScanResultDTO): ReadonlySet<string> {
  const preselected = CATEGORIES[result.categoryId].safetyLevel === 'safe' && result.categoryId !== 'docker';
  return preselected ? new Set(result.items.filter((item) => !isLocked(item)).map((item) => item.path)) : new Set();
}

let subscribed = false;
/** Versão que já teve o aviso aberto nesta sessão: fechar com "Depois" vale até o app reabrir. */
let promptedVersion: string | null = null;
/** A leitura do cartão de saúde em curso; quem pede durante ela espera a mesma. */
let refreshing: Promise<void> | null = null;
/** Alguém pediu durante a leitura em curso: o que mudou no disco no meio dela pede mais uma. */
let refreshAgain = false;

/** O resultado da remoção; `error` quando ela nem respondeu, e não se sabe o que saiu. */
export type AiRemoveOutcome = AiRemoveResultDTO & { error?: true };

export const useStore = create<State>((set, get) => ({
  locale: initialLocale(),
  route: initialRoute(),
  system: null,
  history: null,

  scanning: false,
  pending: [],
  scanDone: 0,
  scanTotal: 0,
  results: {},
  scannedAt: null,
  selection: {},

  cleaning: false,
  cleanProgress: null,

  apps: null,
  appsLoading: false,
  diskBusy: false,
  diskWholeBusy: false,
  memoryBusy: false,
  diskIntent: null,
  appsProgress: null,
  appSelection: new Set(),

  ai: null,
  aiLoading: false,
  aiProgress: null,
  aiError: false,
  aiSelection: new Set(),

  update: { status: 'idle' },
  updatePrompt: false,
  whatsNew: null,

  async init() {
    if (!subscribed) {
      subscribed = true;

      window.macleanfy.scan.onProgress(({ completed, result }) => {
        set((state) => ({
          scanDone: completed,
          pending: state.pending.filter((id) => id !== result.categoryId),
          results: { ...state.results, [result.categoryId]: result },
          selection: { ...state.selection, [result.categoryId]: defaultSelection(result) },
        }));
      });
      window.macleanfy.clean.onProgress((cleanProgress) => set({ cleanProgress }));
      window.macleanfy.apps.onProgress((appsProgress) => set({ appsProgress }));
      window.macleanfy.ai.onProgress((aiProgress) => set({ aiProgress }));

      const receive = (update: UpdateState) =>
        set((state) => {
          let { updatePrompt } = state;
          if (update.status === 'available' && update.version !== promptedVersion) {
            promptedVersion = update.version;
            updatePrompt = true;
          } else if (update.status === 'ready' && state.update.status !== 'ready') {
            updatePrompt = true;
          } else if (update.status === 'current' || update.status === 'idle') {
            updatePrompt = false;
          }
          return { update, updatePrompt };
        });
      window.macleanfy.updates.onChange(receive);
      void window.macleanfy.updates.state().then(receive);
      // Versão sem notas não abre aviso nenhum, e um aviso que não abre não pode segurar o de atualização.
      void window.macleanfy.system
        .whatsNew()
        .then((version) => set({ whatsNew: version && hasReleaseNotes(version) ? version : null }));
    }
    await get().refresh();
  },

  setLocale(locale) {
    persistLocale(locale);
    document.documentElement.lang = locale;
    set({ locale });
  },

  navigate(route) {
    set({ route });
  },

  refresh() {
    // Quem pede durante uma leitura ganha mais uma depois dela: o que acabou de mudar no disco entra.
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    refreshing = (async () => {
      try {
        do {
          refreshAgain = false;
          try {
            const [system, history] = await Promise.all([window.macleanfy.system.info(), window.macleanfy.history.get()]);
            set({ system, history });
          } catch {
            // Uma leitura perdida não apaga a anterior; a próxima ação ou o relógio da Visão geral lê de novo.
          }
        } while (refreshAgain);
      } finally {
        // Logo depois da última conferência do `refreshAgain`, sem microtarefa no meio: um pedido que
        // chegasse entre o fim do laço e um `.finally()` de fora ficaria sem a releitura.
        refreshing = null;
      }
    })();
    return refreshing;
  },

  async scan(categoryIds) {
    if (get().scanning) return;

    const target = categoryIds ?? ALL_CATEGORY_IDS;
    set({ scanning: true, pending: target, scanDone: 0, scanTotal: target.length });
    // O cartão de saúde mostra o disco de agora já no começo, e de novo no fim, mesmo se a análise falhar.
    void get().refresh();
    try {
      await window.macleanfy.scan.run(categoryIds);
      set({ scannedAt: Date.now() });
    } finally {
      set({ scanning: false, pending: [] });
      // O `refresh` nunca rejeita: o erro da análise, se houver, continua sendo o que sobe.
      await get().refresh();
    }
  },

  setCategorySelected(id, selected) {
    const result = get().results[id];
    if (!result) return;
    const paths = selected
      ? new Set(result.items.filter((item) => !isLocked(item)).map((item) => item.path))
      : new Set<string>();
    set((state) => ({ selection: { ...state.selection, [id]: paths } }));
  },

  toggleItem(id, path) {
    const item = get().results[id]?.items.find((entry) => entry.path === path);
    if (item && isLocked(item)) return;
    const next = new Set(get().selection[id]);
    if (!next.delete(path)) next.add(path);
    set((state) => ({ selection: { ...state.selection, [id]: next } }));
  },

  async clean(categoryIds, dryRun) {
    const { selection } = get();
    const request = categoryIds
      .map((categoryId) => ({ categoryId, paths: [...(selection[categoryId] ?? [])] }))
      .filter((entry) => entry.paths.length > 0);

    set({ cleaning: true, cleanProgress: null });
    try {
      const summary = await window.macleanfy.clean.run(request, { dryRun });
      // O que foi limpo saiu do disco: a lista dessas categorias precisa ser refeita.
      if (!dryRun) void get().scan(request.map((entry) => entry.categoryId));
      return summary;
    } finally {
      set({ cleaning: false, cleanProgress: null });
      // Mesmo uma limpeza que falhou no meio pode ter apagado parte do que foi pedido; a simulação não mexe no disco.
      if (!dryRun) void get().refresh();
    }
  },

  async loadApps() {
    if (get().appsLoading) return;

    set({ appsLoading: true, appsProgress: null });
    void get().refresh();
    try {
      const apps = await window.macleanfy.apps.list();
      set({ apps, appSelection: new Set() });
    } finally {
      set({ appsLoading: false });
      void get().refresh();
    }
  },

  toggleApp(path) {
    const next = new Set(get().appSelection);
    if (!next.delete(path)) next.add(path);
    set({ appSelection: next });
  },

  async uninstallSelected(options) {
    let result: UninstallResultDTO;
    try {
      result = await window.macleanfy.apps.uninstall([...get().appSelection], options);
    } catch (error) {
      // Sem resposta, parte pode ter ido para a Lixeira: o cartão relê, e quem chamou recebe o erro.
      void get().refresh();
      throw error;
    }
    await Promise.all([get().loadApps(), get().refresh()]);
    return result;
  },

  setUpdatePrompt(open) {
    set({ updatePrompt: open });
  },

  closeWhatsNew() {
    set({ whatsNew: null });
  },

  setDiskWholeBusy(busy) {
    set({ diskWholeBusy: busy });
  },

  setMemoryBusy(busy) {
    set({ memoryBusy: busy });
  },

  openWholeDisk() {
    set({ route: 'disk', diskIntent: 'whole' });
  },

  consumeDiskIntent() {
    const intent = get().diskIntent;
    if (intent) set({ diskIntent: null });
    return intent;
  },

  setDiskBusy(busy) {
    set({ diskBusy: busy });
  },

  async loadAi() {
    if (get().aiLoading) return;

    set({ aiLoading: true, aiProgress: null, aiError: false });
    void get().refresh();
    try {
      const ai = await window.macleanfy.ai.scan();
      // Nada vem marcado: sessão, worktree e modelo são escolha de quem usa, item a item.
      set({ ai, aiSelection: new Set() });
    } catch {
      set({ aiError: true });
    } finally {
      set({ aiLoading: false });
      void get().refresh();
    }
  },

  toggleAiItem(id) {
    const item = get().ai?.items.find((entry) => entry.id === id);
    if (!item || !isRemovable(item)) return;
    const next = new Set(get().aiSelection);
    if (!next.delete(id)) next.add(id);
    set({ aiSelection: next });
  },

  setAiSelected(ids, selected) {
    const wanted = new Set(ids);
    const next = new Set(get().aiSelection);
    for (const item of get().ai?.items ?? []) {
      if (!wanted.has(item.id) || !isRemovable(item)) continue;
      if (selected) next.add(item.id);
      else next.delete(item.id);
    }
    set({ aiSelection: next });
  },

  selectColdAi(ids) {
    const scope = ids ? new Set(ids) : null;
    const next = new Set(get().aiSelection);
    for (const item of get().ai?.items ?? []) {
      if (isSurelyCold(item) && (!scope || scope.has(item.id))) next.add(item.id);
    }
    set({ aiSelection: next });
  },

  clearAiSelection() {
    set({ aiSelection: new Set() });
  },

  async removeAiSelected() {
    const chosen = get().aiSelection;
    let result: AiRemoveResultDTO;
    try {
      result = await window.macleanfy.ai.remove([...chosen]);
    } catch {
      // Sem resposta, não se sabe o que saiu: a lista e a marcação ficam como estão, e o diálogo
      // mostra a falha em vez de voltar calado para a confirmação. O cartão de saúde relê assim mesmo.
      void get().refresh();
      return { removed: 0, freedSpace: 0, failed: [...chosen].map((id) => ({ id })), error: true };
    }
    const failed = new Map(result.failed.map((entry) => [entry.id, entry.blocked]));
    // O que saiu some da lista na hora; refazer a análise levaria dezenas de segundos.
    // O que ficou mostra o motivo que a nova conferência deu; o selo e o calor saem dele (lib/ai).
    set((state) => {
      if (!state.ai) return { aiSelection: new Set() };
      const items = state.ai.items.flatMap((item) => {
        if (!chosen.has(item.id)) return [item];
        if (!failed.has(item.id)) return [];
        const blocked = failed.get(item.id);
        if (!blocked) return [item];
        return [{ ...item, blocked }];
      });
      return { ai: { ...state.ai, items }, aiSelection: new Set() };
    });
    void get().refresh();
    return result;
  },
}));

/** Quanto de uma categoria está marcado para limpeza. */
export function selectedOf(result: ScanResultDTO | undefined, selected: ReadonlySet<string> | undefined) {
  if (!result || !selected || selected.size === 0) return { size: 0, count: 0 };
  if (selected.size === result.items.length) return { size: result.totalSize, count: result.items.length };

  let size = 0;
  let count = 0;
  for (const item of result.items) {
    if (selected.has(item.path)) {
      size += item.size;
      count++;
    }
  }
  return { size, count };
}
