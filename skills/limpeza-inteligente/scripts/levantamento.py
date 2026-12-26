#!/usr/bin/env python3
"""Levantamento do que dá para limpar no Mac. SÓ LÊ: não apaga, não liga nada.

    python3 -I levantamento.py [--raizes ~/Documents ~/Developer]

Mede com `du -x` (não atravessa montagens, então DeviceFS e afins não inflam a conta) e marca o
que está em uso agora. A decisão de apagar fica com quem lê o relatório.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import time

H = os.path.expanduser('~')
UID = os.getuid()
DIA = 86400
CACHES_PROJETO = ['.angular/cache', '.next/cache', '.nx/cache', '.turbo', '.parcel-cache', 'node_modules/.cache', 'node_modules/.vite']
RAIZES = ['Documents', 'Developer', 'Projects', 'Projetos', 'projects', 'code', 'Code', 'src', 'repos', 'workspace', 'dev', 'git', 'GitHub']
DEV_PROC = re.compile(r'(^|[/\s])(ng|next|nx|vite|turbo|webpack|karma|jest|vitest)(\s|$)|@angular/cli|angular-devkit')
PARADA = {'arm64', 'x64', 'x86', 'x8664', 'intel', 'universal', 'mac', 'macos', 'osx', 'darwin', 'aarch64', 'setup', 'installer', 'latest', 'apple', 'silicon'}


def run(args, timeout=60):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ''


def du(path):
    """Bytes de verdade no disco, sem atravessar montagens."""
    out = run(['du', '-sxk', path], timeout=600)
    m = re.match(r'(\d+)', out)
    return int(m.group(1)) * 1024 if m else 0


def gb(n):
    return f'{n / 1e9:6.1f} GB' if n >= 1e8 else f'{n / 1e6:6.0f} MB'


def linha(tamanho, caminho, nota=''):
    print(f'  {gb(tamanho)}  {caminho.replace(H, "~")}{"  [" + nota + "]" if nota else ""}')


def secao(titulo):
    print(f'\n== {titulo}')


def livre():
    return shutil.disk_usage('/System/Volumes/Data').free


# ---------------------------------------------------------------- em uso agora

def processos_dev():
    """cwd dos processos de build e servidor de desenvolvimento rodando agora."""
    pids = [l.split(None, 1)[0] for l in run(['ps', '-axo', 'pid=,command=']).splitlines() if DEV_PROC.search(l)]
    if not pids:
        return []
    out = run(['lsof', '-a', '-d', 'cwd', '-Fn', '-p', ','.join(pids)])
    return [l[1:] for l in out.splitlines() if l.startswith('n/')]


def montados():
    return set(re.findall(r'image-path\s*:\s*(.+)', run(['hdiutil', 'info'])))


# ---------------------------------------------------------------- achados

def caches_de_projeto(raizes, cwds):
    achados = []

    def anda(d, prof):
        if prof > 6:
            return
        for rel in CACHES_PROJETO:
            p = os.path.join(d, rel)
            if os.path.isdir(p) and not os.path.islink(p):
                uso = any(c == d or c.startswith(d + '/') for c in cwds)
                achados.append((du(p), p, 'build rodando aqui: fica' if uso else ''))
        try:
            nomes = os.listdir(d)
        except OSError:
            return
        for n in nomes:
            p = os.path.join(d, n)
            if n in ('node_modules', '.git', 'Library') or not os.path.isdir(p) or os.path.islink(p):
                continue
            if n.startswith('.') and n not in ('.worktrees', '.claude'):
                continue
            if n == '.claude':
                p = os.path.join(p, 'worktrees')
                if not os.path.isdir(p):
                    continue
            anda(p, prof + 1)

    for r in raizes:
        if os.path.isdir(r):
            anda(r, 0)
    return sorted(achados, reverse=True)


def apps_instalados():
    apps = []
    for base in ('/Applications', os.path.join(H, 'Applications'), '/Applications/Utilities'):
        try:
            apps += [os.path.join(base, n) for n in os.listdir(base) if n.endswith('.app')]
        except OSError:
            pass
    return apps


def versoes_de_ide():
    em_uso = set()
    for app in apps_instalados():
        info = os.path.join(app, 'Contents/Resources/product-info.json')
        try:
            em_uso.add(json.load(open(info)).get('dataDirectoryName', ''))
        except (OSError, ValueError):
            pass
    grupos = {}
    for vendor in ('JetBrains', 'Google'):
        for tipo in ('Caches', 'Logs', 'Application Support'):
            base = os.path.join(H, 'Library', tipo, vendor)
            try:
                nomes = os.listdir(base)
            except OSError:
                continue
            for n in nomes:
                m = re.match(r'^([A-Za-z][A-Za-z-]*?)(\d{4}\.\d+(?:\.\d+)?)$', n)
                if m and (vendor == 'JetBrains' or m.group(1).startswith('AndroidStudio')):
                    grupos.setdefault(m.group(1), []).append((m.group(2), n, os.path.join(base, n), tipo))
    velhas = []
    for produto, itens in grupos.items():
        versoes = sorted({v for v, *_ in itens}, key=lambda v: [int(x) for x in v.split('.')])
        mais_nova = versoes[-1]
        for v, nome, caminho, tipo in itens:
            if v != mais_nova and nome not in em_uso:
                velhas.append((du(caminho), caminho, f'{produto} {v} · {tipo}; fica a {mais_nova}'))
    return sorted(velhas, reverse=True)


def chave(nome):
    return re.sub(r'[^a-z0-9]', '', nome.lower())


def instaladores():
    apps = []
    for app in apps_instalados():
        base = re.sub(r'\s*\(.*?\)', '', os.path.basename(app)[:-4])
        apps.append((chave(base), chave(base.split()[0]) if base.split() else ''))
    vivos = montados()
    achados = []
    for pasta in (os.path.join(H, 'Downloads'), os.path.join(H, 'Desktop')):
        try:
            nomes = os.listdir(pasta)
        except OSError:
            continue
        for n in nomes:
            if not re.search(r'\.(dmg|pkg|mpkg)$', n, re.I):
                continue
            partes = []
            for t in re.split(r'[-_.\s]+', n.rsplit('.', 1)[0]):
                if re.match(r'^v?\d', t, re.I) or chave(t) in PARADA:
                    break
                partes.append(t)
            k = chave(''.join(partes))
            if len(k) < 3:
                continue
            bate = any(
                k == a or (len(a) >= 5 and k.startswith(a)) or (len(k) >= 5 and a.startswith(k)) or (len(p) >= 8 and k.startswith(p))
                for a, p in apps
            )
            if bate:
                p = os.path.join(pasta, n)
                achados.append((du(p), p, 'montado agora: fica' if p in vivos else 'app já instalado'))
    return sorted(achados, reverse=True)


def device_support():
    base = os.path.join(H, 'Library/Developer/Xcode/iOS DeviceSupport')
    try:
        nomes = os.listdir(base)
    except OSError:
        return []
    por_modelo = {}
    for n in nomes:
        m = re.match(r'^(\S+?) (\d+(?:\.\d+)*)', n)
        modelo, versao = (m.group(1), m.group(2)) if m else ('?', n)
        por_modelo.setdefault(modelo, []).append(([int(x) for x in re.findall(r'\d+', versao)], n))
    velhas = []
    for modelo, itens in por_modelo.items():
        itens.sort()
        for _, n in itens[:-1]:
            p = os.path.join(base, n)
            velhas.append((du(p), p, f'fica {itens[-1][1]}'))
    return sorted(velhas, reverse=True)


def derived_data(dias=14):
    base = os.path.join(H, 'Library/Developer/Xcode/DerivedData')
    agora = time.time()
    achados = []
    try:
        nomes = os.listdir(base)
    except OSError:
        return []
    for n in nomes:
        p = os.path.join(base, n)
        try:
            idade = (agora - os.stat(p).st_mtime) / DIA
        except OSError:
            continue
        if idade >= dias:
            achados.append((du(p), p, f'parado há {int(idade)} dias'))
    return sorted(achados, reverse=True)


def runtimes():
    try:
        dados = json.loads(run(['xcrun', 'simctl', 'runtime', 'list', '-j'], timeout=60) or '{}')
    except ValueError:
        return []
    por_versao = {}
    for ident, r in dados.items():
        por_versao.setdefault((r.get('platformIdentifier', ''), r.get('version', '')), []).append((r.get('build', ''), ident, r.get('sizeBytes', 0)))
    duplicados = []
    for (plataforma, versao), itens in por_versao.items():
        if len(itens) > 1:
            for build, ident, tamanho in itens:
                duplicados.append((tamanho or 0, f'{plataforma.split(".")[-1]} {versao} build {build} ({ident})', 'versão duplicada: fica a usada pelo Xcode'))
    return sorted(duplicados, reverse=True)


def maiores_dentro(raiz, minimo=5e8, prof=3):
    """As subpastas grandes até `prof` níveis abaixo da raiz, sem contar a mesma coisa duas vezes."""
    out = run(['du', '-xk', '-d', str(prof), raiz], timeout=900)
    itens = []
    for l in out.splitlines():
        m = re.match(r'(\d+)\t(.+)', l)
        if m and int(m.group(1)) * 1024 >= minimo and m.group(2) != raiz:
            itens.append((int(m.group(1)) * 1024, m.group(2)))
    itens.sort(key=lambda x: (-len(x[1].split('/')), -x[0]))
    escolhidos = []
    for tamanho, p in itens:
        if not any(e.startswith(p + '/') for _, e in escolhidos):
            escolhidos.append((tamanho, p))
    return sorted(escolhidos, reverse=True)[:20]


def mostra(titulo, itens, total=True):
    secao(titulo)
    if not itens:
        print('  nada')
        return 0
    for t, p, *nota in itens:
        linha(t, p, nota[0] if nota else '')
    soma = sum(i[0] for i in itens)
    if total and len(itens) > 1:
        print(f'  {gb(soma)}  total')
    return soma


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--raizes', nargs='*', help='onde procurar projetos (padrão: as pastas de código de costume)')
    args = ap.parse_args()
    raizes = [os.path.expanduser(r) for r in args.raizes] if args.raizes else [os.path.join(H, r) for r in RAIZES]

    print(f'Livre agora: {livre() / 1e9:.1f} GB (volume de dados)')
    cwds = processos_dev()
    seguro = 0
    seguro += mostra('Cache de build de projetos (seguro: o próximo build fica mais lento)', [i for i in caches_de_projeto(raizes, cwds) if i[0] >= 5e7])
    seguro += mostra('Versões antigas de IDEs (seguro)', versoes_de_ide())
    seguro += mostra('Instaladores de apps já instalados (seguro)', instaladores())

    secao('Caches de download (seguro; os marcados "perguntar" são pesados de baixar de novo)')
    caches = [
        (os.path.join(H, '.local/share/NuGet/http-cache'), 'dotnet nuget locals http-cache --clear'),
        (os.path.join(H, '.local/share/NuGet/plugin-cache'), 'dotnet nuget locals plugins-cache --clear'),
        (os.path.join(H, '.npm/_cacache'), 'npm cache clean --force'),
        (os.path.join(H, 'Library/pnpm/store'), 'pnpm store prune'),
        (os.path.join(H, 'Library/Caches/Yarn'), 'yarn cache clean'),
        (os.path.join(H, 'Library/Caches/CocoaPods'), 'pod cache clean --all'),
        (os.path.join(H, 'Library/Caches/Homebrew'), 'brew cleanup -s'),
        (os.path.join(H, '.nuget/packages'), 'perguntar: pacotes de feeds privados'),
        (os.path.join(H, '.gradle/caches'), 'perguntar: o próximo build baixa tudo'),
    ]
    for p, como in caches:
        if os.path.isdir(p):
            t = du(p)
            linha(t, p, como)
            if 'perguntar' not in como:
                seguro += t

    secao('Docker')
    if run(['docker', 'info', '--format', '{{.ServerVersion}}'], timeout=8).strip():
        print(run(['docker', 'system', 'df'], timeout=30).rstrip())
        print('  build cache: docker builder prune -a -f (seguro). Imagens: perguntar. Volumes: nunca sem pedido.')
    else:
        print('  Docker desligado (não liguei). O cache de build só se limpa com ele ligado.')
    raw = os.path.join(H, 'Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw')
    if os.path.exists(raw):
        linha(du(raw), raw, 'tamanho real; o ls mostra o teto do arquivo esparso')

    seguro += mostra('Xcode: DerivedData parado há 14+ dias (seguro)', derived_data())
    seguro += mostra('Xcode: iOS DeviceSupport de versões antigas (seguro; o Xcode recopia ao conectar)', device_support())
    mostra('Simuladores: runtimes da mesma versão em dobro (conferir qual o Xcode usa)', runtimes())

    raiz_tmp = f'/private/tmp/claude-{UID}'
    if os.path.isdir(raiz_tmp):
        mostra(f'Sessões do Claude Code: o que pesa em {raiz_tmp} (decidir item a item; mídia e evidência são trabalho)', maiores_dentro(raiz_tmp, prof=5), total=False)

    secao('Grandes que dependem de decisão')
    grandes = []
    for base, padrao in ((os.path.join(H, 'Parallels'), r'\.pvm$'), (os.path.join(H, '.android/avd'), r'\.avd$')):
        try:
            grandes += [os.path.join(base, n) for n in os.listdir(base) if re.search(padrao, n)]
        except OSError:
            pass
    grandes += [os.path.join(H, p) for p in ('.Trash', 'Library/Application Support/MobileSync/Backup', '.lmstudio/models', '.ollama/models')]
    for pasta in (os.path.join(H, 'Downloads'), os.path.join(H, 'Library/Parallels/Downloads')):
        try:
            grandes += [os.path.join(pasta, n) for n in os.listdir(pasta) if n.lower().endswith('.iso')]
        except OSError:
            pass
    for t, p in sorted(((du(p), p) for p in grandes if os.path.exists(p)), reverse=True):
        if t >= 1e8:
            linha(t, p)

    print(f'\nSeguro de limpar, somado: {seguro / 1e9:.1f} GB. Livre agora: {livre() / 1e9:.1f} GB.')


if __name__ == '__main__':
    main()
