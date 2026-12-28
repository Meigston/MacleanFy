import type { Locale } from '../i18n/locale';

export interface ReleaseNote {
  title: string;
  text: string;
}

/**
 * O que cada versão trouxe, para o aviso que abre na primeira vez depois de instalar ou
 * atualizar. Versão sem entrada não abre aviso. O histórico completo fica nas releases
 * do GitHub; aqui entra só o que a pessoa nota ao abrir o app.
 */
export const RELEASE_NOTES: Record<string, Record<Locale, ReleaseNote[]>> = {
  '0.1.9': {
    'pt-BR': [
      {
        title: 'O disco inteiro com a conta certa',
        text: 'O Chrome guarda uma cópia dele mesmo cada vez que abre, e o macOS grava essas cópias sem repetir os dados. O MacleanFy contava cada uma por inteiro, e a barra do disco podia mostrar centenas de GB a mais em caches. Agora cada arquivo repetido conta uma vez só.',
      },
      {
        title: 'Docker desligado',
        text: 'Com o Docker desligado, a linha dele mostrava “Nada encontrado”, como se não houvesse o que limpar. Agora ela diz “Docker desligado”, e ao passar o mouse aparece quanto ele ocupa no disco. Abra o Docker e analise de novo para ver o que dá para limpar.',
      },
      {
        title: 'Rascunhos do Claude Code',
        text: 'As versões novas do Claude Code guardam os rascunhos das sessões em outra pasta, que o MacleanFy não olhava. Em Sessões de IA eles voltam a aparecer, com o tamanho e a data de cada um. São só para ver, porque a sessão pode estar aberta: o próprio macOS os apaga com o tempo.',
      },
    ],
    en: [
      {
        title: 'The whole disk, added up right',
        text: 'Chrome keeps a copy of itself every time it opens, and macOS stores those copies without repeating the data. MacleanFy counted each one in full, so the disk bar could show hundreds of GB too much under caches. Now each repeated file counts only once.',
      },
      {
        title: 'Docker is off',
        text: 'With Docker off, its line said “Nothing found”, as if there were nothing to clean. Now it says “Docker is off”, and hovering over it shows how much Docker takes on disk. Open Docker and scan again to see what can be cleaned.',
      },
      {
        title: 'Claude Code scratch files',
        text: 'Newer versions of Claude Code keep session scratch files in another folder, which MacleanFy did not look at. They are back under AI sessions, with the size and date of each one. They are for viewing only, because the session may be open: macOS deletes them over time.',
      },
    ],
  },
  '0.1.8': {
    'pt-BR': [
      {
        title: 'Agentes de IA',
        text: 'O Claude Code, o Claude Desktop e outros agentes de IA analisam e limpam o Mac pelo MacleanFy, com as mesmas regras do app. Antes de apagar, o MacleanFy mostra nesta janela quem pede, quantos itens são e o total, e nada sai sem o seu clique em Apagar. Em Sobre fica o comando que liga o Claude Code ao app, com um botão de copiar.',
      },
      {
        title: 'Limpeza para quem programa',
        text: 'Três categorias novas: o cache de build dos projetos e das worktrees (Angular, Next.js, Nx, Turborepo, Parcel, Vite), que cresce a cada build e nunca diminui sozinho; o que versões antigas das IDEs JetBrains e do Android Studio deixaram para trás; e os instaladores .dmg e .pkg de apps que já estão instalados. Projeto com build rodando e imagem de disco montada ficam de fora.',
      },
      {
        title: 'Docker sem surpresa',
        text: 'Marcar o cache de build do Docker limpa só o cache de build, e não mais as imagens e os contêineres junto. Os volumes, que guardam bancos de dados, não aparecem mais. O cache de desenvolvimento passa a incluir o cache de downloads do NuGet.',
      },
    ],
    en: [
      {
        title: 'AI agents',
        text: 'Claude Code, Claude Desktop and other AI agents scan and clean the Mac through MacleanFy, under the same rules as the app. Before deleting, MacleanFy shows in this window who is asking, how many items and the total, and nothing goes until you click Delete. About shows the command that connects Claude Code to the app, with a copy button.',
      },
      {
        title: 'Cleanup for developers',
        text: 'Three new categories: the build caches of projects and worktrees (Angular, Next.js, Nx, Turborepo, Parcel, Vite), which grow with every build and never shrink on their own; what older versions of JetBrains IDEs and Android Studio left behind; and the .dmg and .pkg installers of apps that are already installed. Projects with a build running and mounted disk images stay out.',
      },
      {
        title: 'Docker without surprises',
        text: 'Ticking the Docker build cache cleans only the build cache, no longer the images and containers along with it. Volumes, which hold databases, are no longer listed. The development cache now includes the NuGet download cache.',
      },
    ],
  },
  '0.1.7': {
    'pt-BR': [
      {
        title: 'Memória por app',
        text: 'Em Desempenho, “Apps e processos” junta numa linha só os processos de cada app: o próprio app, os ajudantes de dentro dele e os serviços do macOS que ele está usando. A memória de cada processo é contada como no Monitor de Atividade e somada por app, com o total em cima. Clique no app para ver cada processo, com o pid, o processador e a memória de cada um, e ordene por memória ou por processador.',
      },
      {
        title: 'Encerrar o que pesa',
        text: 'Dá para encerrar o app inteiro ou um processo só, sempre com confirmação. O app recebe o pedido para sair, como no menu Encerrar dele, e costuma perguntar antes se houver algo sem salvar; “Forçar encerrar” só aparece quando ele não fecha. Os processos do macOS e de outros usuários, o shell de um terminal e o próprio MacleanFy ficam sem botão, com o motivo ao lado.',
      },
      {
        title: 'Espaço livre à vista',
        text: 'O cartão Saúde do Mac mostra o espaço livre e quanto ele é do disco, como “38,2 GB livres (7%)”, logo abaixo da saúde. Ele se atualiza sozinho depois de cada análise, limpeza, desinstalação ou ida para a Lixeira; o que vai para a Lixeira só conta como livre depois que ela é esvaziada.',
      },
    ],
    en: [
      {
        title: 'Memory by app',
        text: 'Under Performance, “Apps and processes” puts each app’s processes on one line: the app itself, the helpers inside it and the macOS services it is using. Each process’s memory is counted the way Activity Monitor counts it and added up per app, with the total at the top. Click an app to see each process with its pid, processor and memory, and sort by memory or by processor.',
      },
      {
        title: 'Quit what weighs on your Mac',
        text: 'You can quit a whole app or a single process, always after confirming. The app is asked to quit, as with its own Quit menu, and usually asks first if anything is unsaved; “Force quit” only shows up when it doesn’t close. macOS processes, other users’ processes, a terminal’s shell and MacleanFy itself have no button, with the reason next to them.',
      },
      {
        title: 'Free space in sight',
        text: 'The Mac health card shows the free space and its share of the disk, such as “38.2 GB free (7%)”, right below the health. It updates on its own after every scan, cleanup, uninstall or move to the Trash; anything in the Trash only counts as free once the Trash is emptied.',
      },
    ],
  },
  '0.1.6': {
    'pt-BR': [
      {
        title: 'O disco inteiro',
        text: 'Na Visão geral, o cartão Saúde do Mac agora abre o disco inteiro numa barra: o que é do macOS e não dá para mexer (sistema, inicialização e recuperação, memória virtual e arquivos do sistema), o que o macOS protege e não deixa identificar, e o que é seu, com um atalho para onde cada parte é limpa ou aberta.',
      },
      {
        title: 'A pasta pessoal em fatias',
        text: 'Desenvolvimento, IA, caches, iCloud, Fotos, Mail, Mensagens, Lixeira, dados de apps e o resto, e “Como a conta fecha” mostra como as partes somam o disco inteiro. Depois de uma limpeza, a medida avisa que ficou velha e pode ser refeita com um clique.',
      },
      {
        title: 'Simuladores e emuladores',
        text: 'Em Desenvolvimento, cada simulador do iOS e cada emulador do Android aparece com a versão do sistema, quando foi aberto e quanto ocupa. Os que não abrem mais ganham um aviso, e os que estão abertos não podem ser marcados.',
      },
    ],
    en: [
      {
        title: 'The whole disk',
        text: 'On the Overview, the Mac health card now opens the whole disk in one bar: what belongs to macOS and can’t be changed (system, startup and recovery, virtual memory and system files), what macOS protects and won’t let the app identify, and what is yours, with a shortcut to where each part is cleaned or opened.',
      },
      {
        title: 'Your home folder in slices',
        text: 'Development, AI, caches, iCloud, Photos, Mail, Messages, Trash, app data and the rest, and “How the numbers add up” shows how the parts make up the whole disk. After a cleanup, the measurement says it is out of date and can be redone with one click.',
      },
      {
        title: 'Simulators and emulators',
        text: 'Under Development, each iOS simulator and Android emulator shows up with its system version, when it was last opened and how much space it takes. The ones that no longer open get a warning, and the ones that are open can’t be ticked.',
      },
    ],
  },
  '0.1.5': {
    'pt-BR': [
      {
        title: 'Apps ao entrar na conta',
        text: 'Em Desempenho, a lista “Abrir ao iniciar sessão” dos Ajustes aparece com um interruptor para cada app. Ao clicar em “Mostrar apps”, o macOS pergunta uma vez se o MacleanFy pode controlar os Eventos do Sistema; sem a sua permissão, nada é lido.',
      },
      {
        title: 'Desligar o que abre sozinho',
        text: 'Os itens em segundo plano agora incluem os ajudantes de login que os apps cadastram, e os que abrem sozinhos ganham um interruptor. Desligar vale a partir do próximo login, só na sua conta e sem senha: o que está aberto continua aberto.',
      },
      {
        title: 'Serviços do sistema',
        text: 'Os que pedem a senha de administrador ganham um botão que abre Itens de Início, nos Ajustes do Mac, onde dá para desligá-los.',
      },
    ],
    en: [
      {
        title: 'Apps at login',
        text: 'Under Performance, the “Open at Login” list from Settings shows up with a switch for each app. When you click “Show apps”, macOS asks once whether MacleanFy may control System Events; without your permission, nothing is read.',
      },
      {
        title: 'Turn off what opens on its own',
        text: 'Background items now include the login helpers that apps register, and the ones that open on their own get a switch. Turning one off takes effect at your next login, only in your account and without a password: what is open stays open.',
      },
      {
        title: 'System services',
        text: 'The ones that need the administrator password get a button that opens Login Items in your Mac’s settings, where you can turn them off.',
      },
    ],
  },
  '0.1.4': {
    'pt-BR': [
      {
        title: 'Sessões de IA',
        text: 'Tela nova com o que o Claude Code, o Codex, o Gemini, o Cursor, o Copilot, o LM Studio, o Ollama e outras ferramentas de IA deixam no disco: sessões, worktrees, caches, modelos baixados e versões antigas.',
      },
      {
        title: 'Frio e quente',
        text: 'O que está parado há mais de 7 dias aparece como frio, junto com sobras como versões antigas e temporários sem dono; dá para ver por ferramenta ou por projeto. “Marcar o que está frio” só pega o que se sabe parado: modelos que só têm a data do download e conversas com imagens geradas ficam para você marcar à mão.',
      },
      {
        title: 'Sem perder trabalho',
        text: 'Sessão aberta, app aberto e worktree com mudanças ficam bloqueados. Quase tudo vai para a Lixeira, inclusive as worktrees, que depois saem da lista do git com o branch preservado. Modelos do Ollama saem pelo próprio Ollama, que precisa estar aberto, e são apagados de vez. Configurações, credenciais e memórias nunca aparecem para remover.',
      },
    ],
    en: [
      {
        title: 'AI sessions',
        text: 'A new screen shows what Claude Code, Codex, Gemini, Cursor, Copilot, LM Studio, Ollama and other AI tools leave on disk: sessions, worktrees, caches, downloaded models and old versions.',
      },
      {
        title: 'Cold and hot',
        text: 'Anything unused for more than 7 days shows as cold, along with leftovers such as old versions and orphaned temporary files; you can view it by tool or by project. “Tick what is cold” only picks what is known to be idle: models with only a download date and conversations with generated images are left for you to tick by hand.',
      },
      {
        title: 'No lost work',
        text: 'Open sessions, open apps and worktrees with changes are locked. Almost everything goes to the Trash, worktrees included; git then drops them from its list and their branch stays. Ollama models are removed through Ollama, which must be running, and are deleted for good. Settings, credentials and memories are never offered for removal.',
      },
    ],
  },
};

/** A versão das notas: um beta mostra as da versão que ele antecede. */
const base = (version: string) => version.split('-')[0];

export function hasReleaseNotes(version: string): boolean {
  return Object.hasOwn(RELEASE_NOTES, base(version));
}

/** As novidades da versão no idioma da interface. */
export function releaseNotes(version: string, locale: Locale): ReleaseNote[] | null {
  return hasReleaseNotes(version) ? RELEASE_NOTES[base(version)][locale] : null;
}
