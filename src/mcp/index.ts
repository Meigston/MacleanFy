import { homedir } from 'node:os';
import { join } from 'node:path';
import pkg from '../../package.json';
import skill from '../../skills/limpeza-inteligente/SKILL.md?raw';
import { agentSocketPath, APP_BUNDLE_ID, APP_DATA } from '../shared/agents';
import { AppClient, launchApp } from './client';
import { serveMcp } from './server';
import { TOOLS } from './tools';

/**
 * O `macleanfy-mcp`: o servidor MCP que liga um agente de IA ao MacleanFy aberto.
 *
 * Roda dentro do próprio executável do app, como Node (ELECTRON_RUN_AS_NODE), pelo lançador em
 * Contents/Resources/bin. Quem analisa, mede e apaga é o app; aqui só se traduz.
 *
 *   MACLEANFY_SOCKET     fala com outro socket (o do app rodando do código-fonte) e nunca abre o app
 *   MACLEANFY_NO_LAUNCH  não abre o app quando ele está fechado
 *   MACLEANFY_APP        o .app a abrir (o lançador põe o próprio)
 */

const INSTRUCTIONS = `O MacleanFy é um app de limpeza do Mac. Estas ferramentas falam com o app aberto (e o abrem se preciso): analisam o disco, medem onde está o espaço e limpam.
Regras: só se limpa o que a última análise (scan ou scan_ai_leftovers) listou; item "running" está aberto e não sai; antes de apagar, o app pede aprovação na janela dele, então avise a pessoa para olhar o MacleanFy; confirme no chat antes de chamar clean ou remove_ai_leftovers.
Ferramentas demoradas podem voltar pendentes: acompanhe com wait_job. O prompt limpeza-inteligente traz o roteiro completo de uma limpeza.`;

function stripFrontmatter(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n+/, '');
}

const custom = process.env.MACLEANFY_SOCKET;
const socket = custom || agentSocketPath(join(homedir(), APP_DATA), false, process.getuid?.() ?? 0);
const launch = custom || process.env.MACLEANFY_NO_LAUNCH === '1' ? null : () => launchApp(process.env.MACLEANFY_APP, APP_BUNDLE_ID);
const app = new AppClient(socket, launch);

process.stdout.on('error', () => process.exit(0));

void serveMcp(process.stdin, process.stdout, {
  version: pkg.version,
  instructions: INSTRUCTIONS,
  tools: TOOLS,
  prompts: [
    {
      name: 'limpeza-inteligente',
      title: 'Limpeza inteligente do Mac',
      description: 'Roteiro para liberar espaço com critério: medir de verdade, achar o que cresce com o trabalho, conferir quem usa e só apagar com aprovação.',
      text: stripFrontmatter(skill),
    },
  ],
  call: (method, params, client) => app.call(method, params, client),
}).then(() => process.exit(0));
