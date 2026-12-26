import { app, BrowserWindow, dialog, shell } from 'electron';
import { resolve } from 'node:path';
import type { AgentsInfo } from '../../shared/api';
import { agentSocketPath } from '../../shared/agents';
import { COLLECTORS } from '../ai/collectors';
import { createContext } from '../ai/context';
import { AiScanner } from '../ai/scanner';
import type { DiskMap } from '../disk';
import { Engine } from '../engine';
import type { HistoryStore } from '../history';
import { getSystemInfo } from '../system';
import type { WholeDisk } from '../whole-disk';
import { approvalText } from './approval';
import { AgentBridge } from './bridge';
import { AgentService, type Approval } from './service';

/**
 * Liga os agentes de IA ao app aberto: o socket do `macleanfy-mcp` e o serviço por trás dele.
 *
 * O agente tem o próprio motor e a própria leitura da tela de IA, para a análise dele não trocar
 * o que a pessoa está vendo na janela. O mapa do disco, o disco inteiro e o histórico são os
 * mesmos da interface: medir de novo custaria minutos, e a limpeza de um agente conta no total.
 */

export interface SharedServices {
  disk: DiskMap;
  whole: WholeDisk;
  history: HistoryStore;
}

const isPortuguese = () => (app.getPreferredSystemLanguages()[0] ?? app.getLocale()).toLowerCase().startsWith('pt');

/** Uma janela de aprovação por vez, na frente de tudo, presa à janela do app quando há uma. */
function electronApproval(window: () => BrowserWindow | null): (request: Approval) => Promise<boolean> {
  let queue: Promise<unknown> = Promise.resolve();
  const ask = async (request: Approval): Promise<boolean> => {
    const text = approvalText(request, isPortuguese());
    const win = window();
    app.focus({ steal: true });
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
    }
    const options = {
      type: 'warning' as const,
      message: text.message,
      detail: text.detail,
      buttons: text.buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return response === 1;
  };
  return (request) => {
    const next = queue.then(() => ask(request));
    queue = next.catch(() => undefined);
    return next;
  };
}

let listening = false;

/** O lançador fica dentro do app instalado; rodando do código-fonte não há um. */
export function agentsInfo(): AgentsInfo {
  const launcher = resolve(app.getPath('exe'), '../../Resources/bin/macleanfy-mcp');
  return {
    command: app.isPackaged ? `claude mcp add --scope user macleanfy -- "${launcher}"` : null,
    listening,
  };
}

export async function startAgents(shared: SharedServices, window: () => BrowserWindow | null): Promise<AgentBridge | null> {
  const dev = !app.isPackaged;
  const engine = new Engine();
  const ai = new AiScanner(COLLECTORS, () => createContext({ trash: (path) => shell.trashItem(path) }));
  const service = new AgentService({
    engine,
    ai,
    disk: shared.disk,
    whole: shared.whole,
    history: shared.history,
    systemInfo: getSystemInfo,
    approve: electronApproval(window),
    version: app.getVersion(),
    dev,
  });

  const path = agentSocketPath(app.getPath('userData'), dev, process.getuid?.() ?? 0);
  const bridge = new AgentBridge(path, (request) => service.handle(request));
  try {
    if (!(await bridge.start())) return null;
    listening = true;
  } catch (error) {
    console.error('MacleanFy: o socket dos agentes não abriu:', error);
    return null;
  }
  app.on('will-quit', () => void bridge.close());
  return bridge;
}
