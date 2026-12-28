# Agentes de IA no MacleanFy (MCP)

O MacleanFy tem um servidor **MCP** (Model Context Protocol). Com ele, um agente de IA, como o
Claude Code, o Claude Desktop ou outro cliente MCP, analisa e limpa o Mac pelo próprio app. O
agente usa os mesmos scanners, as mesmas regras de segurança e o mesmo Acesso Total ao Disco
que a pessoa já deu ao app. Ele não ganha um caminho próprio para apagar arquivos.

## Ligar

Com o MacleanFy instalado em `/Applications`, uma vez:

```bash
claude mcp add --scope user macleanfy -- "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp"
```

No Claude Desktop, em `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "macleanfy": { "command": "/Applications/MacleanFy.app/Contents/Resources/bin/macleanfy-mcp" }
  }
}
```

A página **Sobre** do app mostra o comando com o caminho certo e um botão para copiá-lo. O app
não precisa estar aberto: na primeira chamada, o servidor o abre em segundo plano.

## Como funciona

```
agente ⇄ MCP (stdio) ⇄ macleanfy-mcp ⇄ socket Unix 0600 ⇄ MacleanFy aberto ⇄ disco
```

- **Quem manda é o app.** O `macleanfy-mcp` é o próprio executável do app rodando como Node
  (`ELECTRON_RUN_AS_NODE`), pelo lançador em `Contents/Resources/bin`. Ele só traduz cada chamada
  de ferramenta num pedido ao app. Não precisa de Node instalado.
- **O socket é da conta.** Ele fica em
  `~/Library/Application Support/MacleanFy/agentes/mcp.sock`, numa pasta 0700, e o próprio socket
  é 0600. Rodando do código-fonte, o app usa `mcp-dev.sock`, para não disputar com o app
  instalado.
- **As regras da interface valem aqui:**
  - só sai o que a última análise do agente listou;
  - item aberto agora (`running`) nunca entra;
  - caminho de sistema é recusado.
- **Nada é apagado sem aprovação.** Antes de apagar, o app traz a janela para a frente e mostra
  quem pede, quantos itens são, o total e a lista. Só o clique em **Apagar** libera. Cancelar, ou
  não responder, não apaga nada.
- **Chamada demorada vira tarefa.** A primeira medida do disco, uma análise grande ou uma limpeza
  esperando aprovação voltam como pendentes depois de ~40 s, e o agente acompanha com `wait_job`.
  Assim o cliente MCP não desiste no meio.
- **O agente tem a própria análise.** Ela não troca o que a pessoa está vendo na janela. O mapa
  do disco e o histórico são os mesmos da interface, e a limpeza de um agente conta no total
  liberado.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `get_status` | versão, espaço livre, Acesso Total ao Disco e as categorias que o app conhece |
| `whole_disk` | o disco inteiro em partes que fecham com o APFS; `overcount` é o que as pastas somam a mais por causa de clones |
| `disk_usage` | as maiores subpastas e arquivos de uma pasta da conta |
| `scan` | analisa categorias e devolve o total e os maiores itens de cada uma; `unmeasured` marca a que não deu para medir, como o Docker desligado |
| `list_items` | todos os itens de uma categoria, em páginas |
| `clean` | apaga itens da última análise, com aprovação na janela; `dry_run` só calcula |
| `scan_ai_leftovers` / `list_ai_leftovers` | o que as ferramentas de IA deixaram no disco |
| `remove_ai_leftovers` | manda essas sobras para a Lixeira, com aprovação |
| `get_history` | quanto o MacleanFy já liberou |
| `wait_job` | acompanha uma tarefa pendente |

O servidor também oferece o prompt **`limpeza-inteligente`**: o roteiro de uma limpeza com
critério, o mesmo da skill em `skills/limpeza-inteligente`.

## Categorias pensadas para quem programa com agentes

Três categorias novas, que também aparecem na interface:

- **`project-caches`, Cache de build dos projetos.** Os caches `.angular/cache`, `.next/cache`,
  `.nx/cache`, `.turbo`, `.parcel-cache`, `node_modules/.cache` e `node_modules/.vite`, nos
  projetos e nas worktrees de agentes (`.worktrees`, `.claude/worktrees`). O cache do Angular
  ganha uma cópia de 0,6–0,9 GB a cada variação das opções de build e nunca apaga as antigas.
  Projeto com `ng serve`, `next dev`, `vite` ou testes rodando fica marcado como aberto.
- **`ide-versions`, Versões antigas de IDEs.** O que as versões antigas das IDEs JetBrains e do
  Android Studio deixaram em Caches, Logs e Application Support. Ficam a versão mais nova de cada
  produto e a que o app instalado usa (`dataDirectoryName` do `product-info.json`).
- **`installers`, Instaladores de apps instalados.** Arquivos `.dmg` e `.pkg` em Downloads e na
  Mesa de apps que já estão em `/Applications`. Imagem montada fica.

E duas mudanças em categorias que já existiam:
- **Docker:** limpa só o tipo marcado (`builder prune`, `image prune` ou `container prune`), não
  mais tudo com `system prune`. Os volumes, que guardam bancos de dados, nunca entram.
- **Cache de desenvolvimento:** agora inclui o cache HTTP do NuGet. O `~/.nuget/packages` não
  entra, porque guarda pacotes de feeds privados.

## Desenvolvimento

```bash
pnpm build && pnpm start                     # o app do código-fonte escuta em mcp-dev.sock
MACLEANFY_SOCKET="$HOME/Library/Application Support/MacleanFy/agentes/mcp-dev.sock" node out/main/mcp.js
```

Com `MACLEANFY_SOCKET` o servidor nunca abre o app, e `MACLEANFY_NO_LAUNCH=1` faz o mesmo no
socket padrão. O código está em `src/main/agents` (o lado do app) e em `src/mcp` (o servidor),
e o contrato entre os dois, em `src/shared/agents.ts`.
