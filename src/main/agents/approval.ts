import { formatSize } from '../../shared/agents';
import type { Approval } from './service';

/**
 * O texto da janela de aprovação. Fica fora do Electron para os testes conferirem o que a pessoa
 * lê antes de clicar.
 */
export interface ApprovalText {
  message: string;
  detail: string;
  buttons: [cancel: string, confirm: string];
}

export function approvalText(request: Approval, pt: boolean): ApprovalText {
  const locale = pt ? 'pt-BR' : 'en';
  const size = formatSize(request.bytes, locale);
  const who = request.client ?? (pt ? 'Um agente de IA' : 'An AI agent');
  const items = pt ? `${request.count} ${request.count === 1 ? 'item' : 'itens'}` : `${request.count} ${request.count === 1 ? 'item' : 'items'}`;

  const message =
    request.action === 'trash'
      ? pt
        ? `${who} pede para mandar ${items} para a Lixeira (${size})`
        : `${who} asks to move ${items} to the Trash (${size})`
      : pt
        ? `${who} pede para apagar ${items} (${size})`
        : `${who} asks to delete ${items} (${size})`;

  const lines = request.lines.map((line) => {
    const count = line.count && line.count > 1 ? (pt ? ` · ${line.count} itens` : ` · ${line.count} items`) : '';
    return `• ${line.label}${count} — ${formatSize(line.bytes, locale)}`;
  });
  const shown = request.lines.reduce((sum, line) => sum + (line.count ?? 1), 0);
  if (shown < request.count) lines.push(pt ? `• e mais ${request.count - shown}` : `• and ${request.count - shown} more`);

  const footer =
    request.action === 'trash'
      ? pt
        ? 'Vai para a Lixeira: dá para trazer de volta até esvaziá-la.'
        : 'It goes to the Trash: you can bring it back until you empty it.'
      : pt
        ? 'Apaga de vez, sem passar pela Lixeira. Só entra o que o MacleanFy listou na análise, e nada sai sem o seu clique.'
        : 'Deletes for good, without the Trash. Only what MacleanFy listed in its scan is included, and nothing goes without your click.';

  return {
    message,
    detail: `${lines.join('\n')}\n\n${footer}`,
    buttons: pt
      ? ['Cancelar', request.action === 'trash' ? 'Mandar para a Lixeira' : 'Apagar']
      : ['Cancel', request.action === 'trash' ? 'Move to Trash' : 'Delete'],
  };
}
