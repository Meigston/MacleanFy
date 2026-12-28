---
name: limpeza-inteligente
description: Libera espaço no Mac com critério. Mede o disco de verdade, sem cair nas pastas que fingem ocupar centenas de GB. Acha o que cresce com o trabalho, como o cache de build do Angular, Next e Nx nas worktrees, o cache de build do Docker, as versões antigas das IDEs JetBrains e do Android Studio, os caches de download do NuGet e do npm, os instaladores .dmg de apps já instalados, as sobras das sessões do Claude Code e o que as ferramentas de IA deixam. Confere quem está usando cada coisa e só apaga com aprovação. Usa o MacleanFy pelo MCP quando ele está ligado (ferramentas macleanfy) e o terminal quando não. Use quando o pedido for "libera espaço", "disco cheio", "o Mac está sem espaço", "limpeza inteligente", "o que dá para apagar", "faxina no Mac", "por que o disco encheu de novo".
---

# Limpeza inteligente do Mac

O disco do Mac de quem programa com agentes enche sozinho. Cada worktree tem o próprio cache de
build, o Docker guarda camadas de builds antigos, as IDEs deixam uma cópia por versão e as
sessões deixam builds no scratchpad. Limpar às cegas apaga trabalho, e limpar só o óbvio (a
Lixeira, os caches do sistema) quase não libera nada. Esta skill mede primeiro, confere quem usa
o quê e só apaga com o ok da pessoa.

## Regras que valem sempre

- **Nada sai sem aprovação.** Mostre a lista com os tamanhos e pergunte. Um pedido como "libera
  espaço" autoriza o que se refaz sozinho (caches de build e de download, instalador de app já
  instalado). O que é trabalho ou dado (VM, emulador, volume do Docker, mídia, evidência,
  backup) só sai com um sim para aquele item.
- **Não mexa no que outra sessão está usando.** Com várias sessões do Claude Code abertas, rode
  `ListAgents` antes. Sessão em estado `shell` está rodando comando agora. Pasta com processo
  aberto dentro (`lsof +D <pasta>`) ou com `ng serve`, `next dev` ou build rodando fica.
- **Quem liga, desliga.** Se você ligou o Docker, uma VM ou um emulador para limpar, desligue ao
  terminar. O que já estava ligado continua ligado.
- **Nunca:** apagar worktree suja, stash, branch com commits fora da main, volume do Docker sem
  pedido explícito, AVD ou simulador de outra sessão, nada em `/opt/homebrew`, `/usr`, `/Library`
  ou no Python do sistema.
- **No terminal:** apague com Python (`shutil.rmtree`), um alvo por vez, nunca com glob do zsh.
  Um padrão sem correspondência aborta o comando inteiro. Renomeie a pasta antes de apagar, para
  ninguém escrever nela no meio.

## 1. Medir de verdade

O número que importa é o livre do volume de dados, antes e depois:

```bash
df -h /System/Volumes/Data
```

**Tamanhos que enganam.** Não conte estes como espaço a recuperar:

| Pasta | Por que engana |
|---|---|
| `~/Library/Developer/CoreDevice/DeviceFS` | É uma montagem com os arquivos dos iPhones e iPads pareados. O `du` conta 100+ GB que não estão no disco do Mac. |
| `/private/var/folders/…/com.google.Chrome.code_sign_clone` | São clones do APFS. O `du` mostra ~170 GB, e o espaço próprio é quase zero. |
| `~/Library/Containers/com.docker.docker/…/Docker.raw` | É um arquivo esparso. O `ls` mostra o teto (900+ GB) e o real é o do `du -h`. |
| Pastas do iCloud otimizadas | Arquivos que só existem na nuvem aparecem com o tamanho cheio. |

Use `du -x` (não atravessa montagens). Com o MacleanFy, `whole_disk` já separa isso.

## 2. Onde o espaço costuma estar

Na ordem do que mais liberou nas limpezas reais:

| O quê | Onde | Como limpar | Segurança |
|---|---|---|---|
| **Cache de build de projeto** | `<projeto>/.angular/cache`, `.next/cache`, `.nx/cache`, `.turbo`, `.parcel-cache`, `node_modules/.cache` e `node_modules/.vite`, em cada worktree | Apagar a pasta. Cada variação das opções de build cria uma cópia nova de 0,6–0,9 GB e nenhuma antiga sai: uma worktree chegou a 42 GB em 5 dias | Seguro: só deixa o próximo build mais lento. Pule o projeto com `ng`, `next` ou `vite` rodando |
| **Cache de build do Docker** | dentro do `Docker.raw` | `docker builder prune -a -f` | Seguro. As imagens sem uso (`docker image prune -a`) exigem refazer builds, então pergunte. **Volumes, nunca sem pedido**: têm bancos de dados |
| **Versões antigas das IDEs** | `~/Library/{Caches,Logs,Application Support}/JetBrains/<Produto><versão>` e `…/Google/AndroidStudio<versão>` | Apagar as versões antigas. Ficam a mais nova de cada produto e a do app instalado (`<App>.app/Contents/Resources/product-info.json`, campo `dataDirectoryName`) | Seguro: a versão nova já importou as configurações |
| **Caches de download** | NuGet `~/.local/share/NuGet/http-cache`, npm `~/.npm/_cacache`, pnpm, Yarn, CocoaPods, Homebrew | `dotnet nuget locals http-cache --clear` (e `plugins-cache`, `temp`), `npm cache clean --force`, `pnpm store prune`, `brew cleanup` | Seguro. `~/.nuget/packages` e `~/.gradle/caches` são pesados de baixar de novo (feeds privados, builds offline): pergunte |
| **Instaladores de apps já instalados** | `.dmg` e `.pkg` em `~/Downloads` e `~/Desktop` | Apagar os que batem com um app em `/Applications` e não estão montados (`hdiutil info`) | Seguro |
| **ISO de VM** | `~/Library/Parallels/Downloads`, `~/Downloads` | Só se nenhuma VM a usa (no `config.pvs` do Parallels, o bloco `CdRom` dela sem `<Connected>1</Connected>`) | Seguro se desconectada |
| **Xcode** | DerivedData, Archives, `iOS DeviceSupport`, runtimes de simulador | DerivedData parado há 14+ dias; Archives além dos 2 mais novos de cada app; DeviceSupport além da versão mais nova de cada modelo; `xcrun simctl delete unavailable`; runtime beta duplicado (`xcrun simctl runtime list`) | Seguro, menos o runtime em uso |
| **Sobras das sessões do Claude Code** | scratchpads em `/private/tmp/claude-<uid>/…/scratchpad`, worktrees em `.claude/worktrees` e `.worktrees`, transcrições antigas | Só dentro do scratchpad o que é build e se refaz (cópias de exportação, pastas `build/`, modelos já instalados). Worktree só limpa e já na main (skill `limpar-mac`, se existir) | Mídia, vídeo, evidência e trabalho sem commit são da sessão: pergunte |
| **Repositórios** | branches e worktrees já na main, `bin`/`obj`, `android/app/build`, `ios/build` | skill `limpar-mac`, se existir, ou o mesmo critério à mão | Seguro dentro do critério |

**Grandes que sempre dependem de decisão.** Mostre o tamanho e pergunte:
- VM do Parallels: compactar libera o vazio e exige a VM desligada.
- Emuladores Android (AVD) e simuladores.
- Imagens e volumes do Docker.
- Backups do iPhone.
- Downloads antigos.
- Modelos de IA locais (LM Studio, Ollama).
- `~/.gradle/caches` e `~/.nuget/packages`.

## 3. Com o MacleanFy (MCP)

Quando as ferramentas do servidor `macleanfy` estão disponíveis, o app faz a medição e a remoção
com as regras dele. Ele só apaga o que a análise listou, recusa o que está aberto e pede aprovação
na janela antes de apagar.

1. `get_status`: espaço livre e Acesso Total ao Disco. Sem esse acesso, a Lixeira e o Mail
   aparecem vazios. Peça para a pessoa ligá-lo nos Ajustes.
2. `whole_disk`: onde está o espaço. A primeira medida pode voltar pendente; acompanhe com
   `wait_job`.
3. `scan` com `["project-caches", "ide-versions", "installers", "dev-cache", "docker", "simulators", "trash"]`.
   Categoria com `unmeasured` não foi medida: com o Docker desligado, diga quanto ele ocupa em vez
   de dizer que não há o que limpar. Depois, se precisar, `scan_ai_leftovers` para as sobras das
   ferramentas de IA.
4. `list_items` para ver os caminhos de uma categoria.
5. Mostre a tabela (o quê, quanto, se é seguro) e pergunte o que sai.
6. `clean` com as categorias e os caminhos aprovados. Avise: "o pedido de aprovação apareceu na
   janela do MacleanFy". Se voltar pendente, `wait_job` até terminar.
7. `remove_ai_leftovers` manda para a Lixeira. Para o espaço voltar, rode `scan` com `["trash"]`
   e depois `clean` com `{"category": "trash"}`.
8. `get_status` de novo, para dizer quanto liberou.

O MacleanFy não enxerga o que está fora da pasta pessoal nem o que exige decisão: VMs, ISOs,
volumes do Docker e o conteúdo dos scratchpads. Isso fica com o terminal e com a pessoa.

**Ligar o MCP**, uma vez, com o MacleanFy instalado em `/Applications`:

```bash
claude mcp add --scope user macleanfy -- "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp"
```

No Claude Desktop, em `claude_desktop_config.json`:

```json
{ "mcpServers": { "macleanfy": { "command": "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp" } } }
```

Se o app estiver fechado, o MCP o abre sozinho.

## 4. Sem o MacleanFy (terminal)

`scripts/levantamento.py` só lê: mede os lugares da tabela da seção 2 e imprime o que achou, com
o tamanho real (`du -x`) e o que está em uso. Rode com `python3 -I scripts/levantamento.py`, a
partir da pasta desta skill. Depois, apague item por item com as conferências da seção 2, medindo
o `df` antes e depois.

## 5. O relatório

Responda com:
- **O que saiu:** uma tabela com o item e quanto liberou.
- **O livre:** antes e depois.
- **O que ficou e por quê:** em uso, de outra sessão, trabalho sem commit.
- **O que depende de decisão:** com o tamanho de cada item.

Feche com a pergunta, num parágrafo próprio, nomeando cada ação. Por exemplo: "Quer que eu apague
as imagens do Docker sem uso e os emuladores Android?"

**Por que o disco enche de novo** vale uma linha no fim. Os culpados de sempre são o cache do
Angular nas worktrees, o build cache do Docker, os builds deixados nos scratchpads e a versão nova
da IDE que deixou a velha para trás.
