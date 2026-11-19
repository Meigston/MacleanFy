import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, OctagonX, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { EndResultDTO, MemoryBlock, MemoryGroupDTO, MemoryProcessDTO, MemoryReportDTO } from '../../../shared/api';
import { useT } from '../i18n';
import type { StringKey } from '../i18n/strings';
import {
  endTarget,
  endView,
  formatPercent,
  keptText,
  orderKeys,
  shownGroups,
  withoutProcesses,
  type EndTarget,
  type EndView,
} from '../lib/memory';
import { useStore } from '../state/store';
import { Button, Modal, Spinner } from './ui';

/** A lista é lida de 5 em 5 segundos, como o Monitor de Atividade, e só com a tela aberta e à vista. */
const INTERVAL_MS = 5000;
/** Grupos antes do "Mostrar todos"; os abertos abaixo deles continuam à mostra. */
const VISIBLE_GROUPS = 12;
/** Processos de um grupo aberto antes do "Mostrar todos" dele. */
const VISIBLE_PROCESSES = 30;

type By = 'memory' | 'cpu';

interface Dialog {
  target: EndTarget;
  phase: 'confirm' | 'running' | 'result';
  force: boolean;
  result?: EndResultDTO;
  error?: true;
}

const KIND_TEXT: Record<EndTarget['kind'], StringKey> = {
  app: 'perf.mem.dialog.app',
  process: 'perf.mem.dialog.process',
  helper: 'perf.mem.dialog.helper',
};

const VIEW_ICON: Record<EndView, LucideIcon> = {
  done: CircleCheck,
  partial: CircleCheck,
  unasked: TriangleAlert,
  open: TriangleAlert,
  still: TriangleAlert,
  stuck: CircleAlert,
  none: CircleAlert,
};

/** Tira as chaves que não existem mais; devolve o mesmo conjunto quando nada muda. */
function keepExisting(keys: ReadonlySet<string>, existing: ReadonlySet<string>): ReadonlySet<string> {
  for (const key of keys) {
    if (!existing.has(key)) return new Set([...keys].filter((candidate) => existing.has(candidate)));
  }
  return keys;
}

/** Só o foco de teclado para a lista: o foco que o clique deixa num botão não conta. */
function keyboardFocusIn(list: HTMLElement | null): boolean {
  const active = document.activeElement;
  return !!list && active instanceof HTMLElement && list.contains(active) && active.matches(':focus-visible');
}

/** O motivo de não ter botão, com a explicação na dica e para o leitor de tela. */
function BlockTag({ block, id }: { block: MemoryBlock; id?: string }) {
  const { t } = useT();
  const tip = t(`perf.mem.block.${block}.tip`);
  return (
    <span id={id} className="item__tag" data-tip={tip}>
      {t(`perf.mem.block.${block}`)}
      <span className="sr-only">: {tip}</span>
    </span>
  );
}

/**
 * Para onde a memória está indo: cada app com os processos dele somados, que abrem para mostrar
 * cada um. Encerrar pede confirmação; o app recebe o pedido para sair, como no menu Encerrar, e o
 * Forçar só aparece depois de um pedido normal que não terminou.
 */
export function MemoryApps() {
  const tr = useT();
  const { t } = tr;
  const baseId = useId();
  const setMemoryBusy = useStore((state) => state.setMemoryBusy);

  const [report, setReport] = useState<MemoryReportDTO | null>(null);
  const [failed, setFailed] = useState(false);
  /** Ainda sem a primeira resposta (sucesso ou falha). */
  const [first, setFirst] = useState(true);
  const [by, setBy] = useState<By>('memory');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  /** Grupos abertos com todos os processos à mostra. */
  const [full, setFull] = useState<ReadonlySet<string>>(() => new Set());
  const [allGroups, setAllGroups] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [pointerInside, setPointerInside] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);

  const listRef = useRef<HTMLUListElement>(null);
  /** O relatório na tela, para o encerrar descontar quem saiu e o Forçar somar a memória. */
  const reportRef = useRef<MemoryReportDTO | null>(null);
  /** Diálogo aberto: o laço não lê. */
  const paused = useRef(false);
  /** Pede uma leitura agora (ou logo depois da que estiver em curso). */
  const readNow = useRef<() => void>(() => undefined);

  const accept = useCallback((next: MemoryReportDTO) => {
    reportRef.current = next;
    setReport(next);
    // Grupo que sumiu (encerrado) sai dos abertos.
    const keys = new Set(next.groups.map((group) => group.key));
    setOpen((previous) => keepExisting(previous, keys));
    setFull((previous) => keepExisting(previous, keys));
  }, []);

  // Uma corrente de leitura só: a próxima sai 5 s depois que a anterior chegou. As marcas de "lendo" e
  // "de novo" ficam dentro do efeito, e não em refs, para a remontagem do StrictMode não herdar uma
  // leitura da montagem anterior e deixar a nova corrente parada.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let again = false;
    let initial = true;

    const tick = async () => {
      if (inFlight) {
        again = true;
        return;
      }
      clearTimeout(timer);
      inFlight = true;
      try {
        // A primeira leitura sai mesmo com a janela escondida: a captura de tela roda fora da tela.
        const skip = paused.current || (!initial && document.visibilityState !== 'visible');
        if (!skip) {
          try {
            const next = await window.macleanfy.performance.memory();
            if (alive) {
              setKeyboardFocus(keyboardFocusIn(listRef.current));
              accept(next);
              setFailed(false);
            }
          } catch {
            // Uma leitura perdida não apaga a anterior; sem anterior, a tela avisa e continua tentando.
            if (alive) setFailed(true);
          }
          if (initial) {
            initial = false;
            if (alive) setFirst(false);
          }
        }
      } finally {
        inFlight = false;
        if (alive) {
          timer = setTimeout(() => void tick(), again ? 0 : INTERVAL_MS);
          again = false;
        }
      }
    };

    // Ao voltar para o app, a lista não espera os 5 s.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    readNow.current = () => void tick();
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      readNow.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accept]);

  // A captura espera a primeira leitura e a espera do encerrar.
  const ending = dialog?.phase === 'running';
  useEffect(() => {
    setMemoryBusy(first || ending);
  }, [first, ending, setMemoryBusy]);
  useEffect(() => () => setMemoryBusy(false), [setMemoryBusy]);

  // A ordem só muda com 10% de diferença, e fica parada com o mouse ou o foco de teclado na lista.
  const frozen = pointerInside || keyboardFocus || dialog !== null;
  const groupOrder = useRef<{ by: By; keys: string[] }>({ by, keys: [] });
  const orderedGroups = useMemo(() => {
    if (!report) return [];
    // Trocar a ordenação descarta a ordem anterior: a lista reordena na hora.
    const previous = groupOrder.current.by === by ? groupOrder.current.keys : [];
    const keys = orderKeys(
      previous,
      report.groups.map((group) => ({ key: group.key, name: group.name, value: group[by] })),
      frozen
    );
    const byKey = new Map(report.groups.map((group) => [group.key, group]));
    return keys.map((key) => byKey.get(key)).filter((group): group is MemoryGroupDTO => !!group);
  }, [report, by, frozen]);
  useEffect(() => {
    groupOrder.current = { by, keys: orderedGroups.map((group) => group.key) };
  }, [orderedGroups, by]);

  const processOrder = useRef(new Map<string, { by: By; keys: string[] }>());
  const orderedProcesses = useMemo(() => {
    const lists = new Map<string, MemoryProcessDTO[]>();
    for (const group of orderedGroups) {
      if (!open.has(group.key)) continue;
      const before = processOrder.current.get(group.key);
      const keys = orderKeys(
        before && before.by === by ? before.keys : [],
        group.processes.map((entry) => ({ key: String(entry.pid), name: entry.name, value: entry[by] })),
        frozen
      );
      const byPid = new Map(group.processes.map((entry) => [String(entry.pid), entry]));
      lists.set(
        group.key,
        keys.map((key) => byPid.get(key)).filter((entry): entry is MemoryProcessDTO => !!entry)
      );
    }
    return lists;
  }, [orderedGroups, open, by, frozen]);
  useEffect(() => {
    processOrder.current = new Map(
      [...orderedProcesses].map(([key, list]) => [key, { by, keys: list.map((entry) => String(entry.pid)) }])
    );
  }, [orderedProcesses, by]);

  // Os 12 primeiros, mais os abertos que caíram abaixo deles; com a lista parada, recolher um deles não o
  // tira do lugar.
  const shownRef = useRef<ReadonlySet<string>>(new Set());
  const visibleGroups = shownGroups(orderedGroups, {
    all: allGroups,
    limit: VISIBLE_GROUPS,
    open,
    frozen,
    shown: shownRef.current,
  });
  useEffect(() => {
    shownRef.current = new Set(visibleGroups.map((group) => group.key));
  });

  const toggle = (key: string, setter: typeof setOpen) =>
    setter((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // Com um diálogo aberto (do pedido ao Concluir), nenhum botão da lista atrás dele troca o alvo nem
  // abre um segundo pedido: pelo teclado, o Tab ainda chega aos botões escondidos pelo fundo.
  const ask = (target: EndTarget) => {
    if (paused.current) return;
    paused.current = true;
    setDialog({ target, phase: 'confirm', force: false });
  };

  const close = () => {
    paused.current = false;
    setDialog(null);
    readNow.current();
  };

  const run = async (target: EndTarget, force: boolean) => {
    setDialog({ target, phase: 'running', force });
    try {
      const result = await window.macleanfy.performance.end({ key: target.key, pids: target.pids, force });
      // O que saiu some na hora, sem esperar a próxima leitura.
      const current = reportRef.current;
      if (current) accept(withoutProcesses(current, result.ended));
      setDialog({ target, phase: 'result', force, result });
    } catch {
      setDialog({ target, phase: 'result', force, error: true });
    }
  };

  /** Só os que o pedido normal deixou abertos; o aviso de perda já está na tela. */
  const forceEnd = (target: EndTarget, result: EndResultDTO) => {
    const running = new Set(result.running);
    const memory = (reportRef.current?.groups ?? [])
      .flatMap((group) => group.processes)
      .filter((entry) => running.has(entry.pid))
      .reduce((sum, entry) => sum + entry.memory, 0);
    void run({ ...target, pids: result.running, memory }, true);
  };

  const cell = (on: boolean) => `perf__cell${on ? ' perf__cell--on' : ''}`;

  const renderProcess = (group: MemoryGroupDTO, process: MemoryProcessDTO) => (
    <li key={process.pid} className="mem__item">
      <span className="perf__name">
        {process.name}
        <span className="mem__pid">{t('perf.mem.pid', { pid: process.pid })}</span>
        {process.main && <span className="item__tag">{t('perf.mem.main')}</span>}
        {process.blocked && <BlockTag block={process.blocked} />}
      </span>
      <span className={cell(by === 'cpu')}>{formatPercent(process.cpu, tr.locale, 1)}</span>
      <span className={cell(by === 'memory')}>{tr.memory(process.memory)}</span>
      {process.blocked ? (
        <span aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="mem__end"
          data-action="memory-end"
          aria-label={t('perf.mem.end.process', { name: process.name, pid: process.pid })}
          data-tip={t('perf.mem.end')}
          data-tip-pos="left"
          // O único principal fecha o app inteiro, e o plano mostra o grupo todo; com dois, só esta instância.
          onClick={() => ask(endTarget(group, process))}
        >
          <OctagonX size={14} />
        </button>
      )}
    </li>
  );

  const renderGroup = (group: MemoryGroupDTO, index: number) => {
    const isOpen = open.has(group.key);
    const itemsId = `${baseId}-${index}`;
    const tagId = `${baseId}-${index}-tag`;
    const count = group.processes.length;
    const processes = orderedProcesses.get(group.key) ?? group.processes;
    const shown = full.has(group.key) ? processes : processes.slice(0, VISIBLE_PROCESSES);
    return (
      <li key={group.key} className={`mem__group${isOpen ? ' mem__group--open' : ''}`} data-group={group.key}>
        <div className="mem__row">
          <button
            type="button"
            className="mem__toggle"
            aria-expanded={isOpen}
            aria-controls={isOpen ? itemsId : undefined}
            aria-label={t('perf.mem.group', {
              name: group.name,
              count: tr.plural('process', count),
              memory: tr.memory(group.memory),
              cpu: formatPercent(group.cpu, tr.locale, 1),
            })}
            aria-describedby={group.blocked ? tagId : undefined}
            onClick={() => {
              toggle(group.key, setOpen);
              // O foco de teclado só é relido a cada leitura: o Enter que recolhe já para a lista.
              setKeyboardFocus(keyboardFocusIn(listRef.current));
            }}
          >
            <span className="mem__chevron">{isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
            <span className="perf__name">
              {group.name}
              {count > 1 && <span className="perf__count">×{count}</span>}
              {group.blocked && <BlockTag block={group.blocked} id={tagId} />}
            </span>
            <span className={cell(by === 'cpu')}>{formatPercent(group.cpu, tr.locale, 1)}</span>
            <span className={cell(by === 'memory')}>{tr.memory(group.memory)}</span>
          </button>
          {group.endable > 0 ? (
            <button
              type="button"
              className="mem__end"
              data-action="memory-end"
              aria-label={t('perf.mem.end.group', { name: group.name })}
              data-tip={t('perf.mem.end')}
              data-tip-pos="left"
              onClick={() => ask(endTarget(group))}
            >
              <OctagonX size={15} />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
        </div>
        {isOpen && (
          <ul id={itemsId} className="mem__items">
            {shown.map((process) => renderProcess(group, process))}
            {count > VISIBLE_PROCESSES && (
              <li className="mem__more">
                <button type="button" className="link" onClick={() => toggle(group.key, setFull)}>
                  {full.has(group.key) ? t('perf.mem.less') : t('perf.mem.more', { n: count })}
                </button>
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <article className="card perf__apps mem" aria-busy={!report && !failed}>
        <div className="perf__apps-header">
          <span className="card__label">{t('perf.mem.title')}</span>
          <div className="segmented" role="radiogroup" aria-label={t('perf.mem.by')}>
            {(['memory', 'cpu'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={by === option}
                className={`segmented__option${by === option ? ' segmented__option--on' : ''}`}
                onClick={() => setBy(option)}
              >
                {t(option === 'memory' ? 'perf.mem.memory' : 'perf.mem.cpu')}
              </button>
            ))}
          </div>
        </div>
  
        {report && (
          <p className="mem__summary">
            <strong>{tr.memory(report.total)}</strong>
            <span>{t('perf.mem.total', { count: tr.plural('process', report.count) })}</span>
            {report.used > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('perf.mem.used', { size: tr.memory(report.used) })}</span>
              </>
            )}
            {report.system > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('perf.mem.system', { size: tr.memory(report.system) })}</span>
              </>
            )}
          </p>
        )}
  
        {!report ? (
          failed ? (
            <div className="mem__state" role="status">
              {t('perf.mem.error')}
            </div>
          ) : (
            <div className="mem__state">
              <Spinner size={18} />
              {t('perf.mem.loading')}
            </div>
          )
        ) : report.groups.length === 0 ? (
          <p className="card__empty">{t('perf.mem.empty')}</p>
        ) : (
          <ul
            ref={listRef}
            className="mem__list"
            aria-label={t('perf.mem.title')}
            onPointerEnter={() => setPointerInside(true)}
            onPointerLeave={() => setPointerInside(false)}
          >
            {visibleGroups.map(renderGroup)}
          </ul>
        )}
  
        {orderedGroups.length > VISIBLE_GROUPS && (
          <p className="mem__more">
            <button
              type="button"
              className="link"
              data-action="memory-all"
              onClick={() => {
                // "Mostrar menos" corta na hora, mesmo com a lista parada.
                shownRef.current = new Set();
                setAllGroups((value) => !value);
              }}
            >
              {allGroups ? t('perf.mem.less') : t('perf.mem.more', { n: orderedGroups.length })}
            </button>
          </p>
        )}
        {report?.source === 'rss' && <p className="card__sub">{t('perf.mem.rss')}</p>}
        <p className="card__sub">{t('perf.mem.note')}</p>
      </article>
      {/* Fora do cartão: o backdrop-filter dele prenderia o fundo fixo do diálogo dentro dele. */}
      {dialog && <EndDialog dialog={dialog} onClose={close} onRun={run} onForce={forceEnd} />}
    </>
  );
}

interface EndDialogProps {
  dialog: Dialog;
  onClose(): void;
  onRun(target: EndTarget, force: boolean): Promise<void>;
  onForce(target: EndTarget, result: EndResultDTO): void;
}

/** Confirmar → esperando fechar → o que aconteceu. O Forçar só aparece no resultado de um pedido normal. */
function EndDialog({ dialog, onClose, onRun, onForce }: EndDialogProps) {
  const tr = useT();
  const { t } = tr;
  const { target, phase, force, result, error } = dialog;
  const name = target.name;

  if (phase === 'result') {
    const outcome = result && !error ? endView(result, target, force) : null;
    const Icon = outcome ? VIEW_ICON[outcome.view] : CircleAlert;
    const title = !outcome
      ? t('perf.mem.result.error', { name })
      : outcome.view === 'done' || outcome.view === 'partial'
        ? t('perf.mem.result.ended', { name })
        : outcome.view === 'none'
          ? t('perf.mem.result.none', { name })
          : t('perf.mem.result.open', { name });
    const running = result ? t('perf.mem.result.running', { count: tr.plural('process', result.running.length) }) : '';
    const freed = result && result.freed > 0 ? t('perf.mem.result.freed', { size: tr.memory(result.freed) }) : null;
    const text: Record<EndView, string | null> = {
      done: freed,
      partial: freed,
      unasked: t('perf.mem.result.unasked'),
      open: t('perf.mem.result.open.app'),
      still: running,
      stuck: t('perf.mem.result.stuck'),
      none: t('perf.mem.result.none.text'),
    };
    const body = outcome ? text[outcome.view] : t('perf.mem.result.error.text');

    return (
      <Modal onClose={onClose} labelledBy="mem-end-title">
        <div className="result">
          <span className="result__icon">
            <Icon size={30} />
          </span>
          <h2 id="mem-end-title" className="result__title">
            {title}
          </h2>
          {body && <p className="modal__text">{body}</p>}
          {outcome && result && result.failed > 0 && (
            <p className="modal__text">
              {t(result.failed === 1 ? 'perf.mem.result.failed.one' : 'perf.mem.result.failed', {
                count: tr.plural('process', result.failed),
              })}
            </p>
          )}
          {outcome && result && result.skipped > 0 && (
            <p className="modal__text">
              {t(result.skipped === 1 ? 'perf.mem.result.skipped.one' : 'perf.mem.result.skipped', {
                count: tr.plural('process', result.skipped),
              })}
            </p>
          )}
        </div>
        {outcome?.canForce && (
          <div className="notice notice--warning">
            {outcome.view === 'partial' ? `${running} ${t('perf.mem.result.force')}` : t('perf.mem.result.force')}
          </div>
        )}
        <div className="modal__actions">
          {outcome?.canForce && result && (
            <Button variant="danger" icon={<OctagonX size={15} />} data-action="force-end" onClick={() => onForce(target, result)}>
              {t('perf.mem.force')}
            </Button>
          )}
          {outcome?.view === 'none' && (
            <Button onClick={() => void window.macleanfy.performance.openActivityMonitor()}>{t('perf.activityMonitor')}</Button>
          )}
          <Button variant="primary" data-action="end-done" onClick={onClose}>
            {t('action.done')}
          </Button>
        </div>
      </Modal>
    );
  }

  // Confirmar e esperar: o mesmo plano; esperando, nada fecha o diálogo.
  const running = phase === 'running';
  const kept = force ? null : keptText(target);
  return (
    <Modal onClose={running ? undefined : onClose} labelledBy="mem-end-title">
      <div>
        <h2 id="mem-end-title" className="modal__title">
          {t('perf.mem.dialog.title', { name })}
        </h2>
        <p className="modal__text">
          {force ? t('perf.mem.result.force') : t(KIND_TEXT[target.kind], { app: target.app ?? '' })}
        </p>
      </div>
      <ul className="plan">
        <li className="plan__row">
          <span className="plan__name">{name}</span>
          {/* Fora do nome, que corta com reticências: é o pid que separa instâncias de mesmo nome. */}
          {target.pid !== undefined && <span className="mem__pid plan__pid">{t('perf.mem.pid', { pid: target.pid })}</span>}
          <span className="plan__count">{tr.plural('process', target.pids.length)}</span>
          <span className="plan__size">{tr.memory(target.memory)}</span>
        </li>
      </ul>
      {kept && <div className="notice notice--warning">{t(kept, { count: tr.plural('process', target.kept) })}</div>}
      {running && (
        <p className="modal__text" role="status">
          {t('perf.mem.dialog.waiting')}
        </p>
      )}
      <div className="modal__actions">
        <Button disabled={running} onClick={onClose}>
          {t('action.cancel')}
        </Button>
        <Button
          variant="danger"
          disabled={running || target.pids.length === 0}
          icon={running ? <Spinner /> : <OctagonX size={15} />}
          data-action="confirm-end"
          onClick={() => void onRun(target, false)}
        >
          {t(force ? 'perf.mem.force' : 'perf.mem.end')}
        </Button>
      </div>
    </Modal>
  );
}
