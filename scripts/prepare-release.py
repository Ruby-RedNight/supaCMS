#!/usr/bin/env python3
"""Create redistributable candidates from an explicit allowlist, never a checkout dump."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / 'dist' / 'release'
DIRECTORIES = ('.github/ISSUE_TEMPLATE', 'bin', 'src', 'scripts', 'migrations', 'ops', 'supabase', 'fixtures', 'tests', 'evals', 'docs', 'agent-kit')
FILES = ('package.json', 'package-lock.json', 'tsconfig.json', 'playwright.config.ts', '.env.example', '.gitignore', '.prettierrc.json', '.prettierignore', 'Dockerfile', '.dockerignore', 'openapi.json')
EXCLUDED = {'node_modules', 'dist', 'test-results', 'playwright-report', '.git', '.astro', '.data', '.local-logs', '__pycache__', '.DS_Store'}


def copy_file(source, destination):
    if source.is_symlink():
        raise RuntimeError(f'Refusing symlink in release: {source.relative_to(ROOT)}')
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)


def copy_tree(source, destination):
    if source.is_symlink():
        raise RuntimeError(f'Refusing symlink: {source}')
    for path in sorted(source.iterdir()):
        if path.name in EXCLUDED or path.name.startswith('.'):
            continue
        if path.is_symlink():
            raise RuntimeError(f'Refusing symlink: {path}')
        if path.is_dir():
            copy_tree(path, destination / path.name)
        else:
            copy_file(path, destination / path.name)


def archive(source, output, prefix):
    # Stable contents produce stable archive bytes, independent of local mtimes.
    with output.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as zipped, tarfile.open(fileobj=zipped, mode='w') as tar:
        for path in sorted(source.rglob('*')):
            if not path.is_file():
                continue
            data = path.read_bytes()
            info = tarfile.TarInfo(str(Path(prefix) / path.relative_to(source)))
            info.size = len(data)
            info.mode = 0o755 if path.name == 'supacms.mjs' else 0o644
            info.mtime = 0
            tar.addfile(info, io.BytesIO(data))


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    version = json.loads((ROOT / 'package.json').read_text())['version']
    with tempfile.TemporaryDirectory(prefix='supacms-release-') as temporary:
        stage = Path(temporary) / 'supacms'
        stage.mkdir()
        for name in FILES:
            copy_file(ROOT / name, stage / name)
        for path in sorted(ROOT.glob('*.md')):
            copy_file(path, stage / path.name)
        if (ROOT / 'LICENSE').exists():
            copy_file(ROOT / 'LICENSE', stage / 'LICENSE')
        for name in DIRECTORIES:
            copy_tree(ROOT / name, stage / name)
        copy_tree(ROOT / 'packages' / 'client', stage / 'packages' / 'client')
        copy_tree(ROOT / 'packages' / 'studio', stage / 'packages' / 'studio')
        copy_tree(ROOT / 'packages' / 'mcp', stage / 'packages' / 'mcp')
        copy_tree(ROOT / 'examples' / 'fieldnotes', stage / 'examples' / 'fieldnotes')
        copy_file(ROOT / 'local-stack' / 'supabase' / 'config.toml', stage / 'local-stack' / 'supabase' / 'config.toml')
        required = ('SECURITY.md', 'CONTRIBUTING.md', 'docs/PREVIEW.md', 'docs/studio.png', 'migrations/001_init.sql', 'migrations/002_discussions.sql', 'migrations/003_collaboration.sql', 'ops/runtime-role.sql', 'ops/pg-cron-tick.sql', 'supabase/config.toml', 'supabase/functions/supacms/index.ts', 'supabase/functions/supacms/app.bundle.js', 'supabase/functions/supacms/deno.json', 'scripts/init-supabase.ts', 'scripts/dev-supabase.ts', 'scripts/build-edge.ts', 'src/preview-session.ts', 'src/preview-dock.ts', 'packages/client/package.json', 'packages/studio/package.json', 'packages/mcp/src/cli.ts', 'evals/harness.ts', 'examples/fieldnotes/README.md', 'agent-kit/skills/supacms-integrate/SKILL.md')
        for name in required:
            if not (stage / name).is_file():
                raise RuntimeError(f'Missing release file: {name}')
        inventory = {str(p.relative_to(stage)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(stage.rglob('*')) if p.is_file()}
        (stage / 'SOURCE-MANIFEST.json').write_text(json.dumps({'version': version, 'files': inventory}, indent=2) + '\n')
        archive(stage, OUTPUT / 'supacms-source.tar.gz', 'supacms')
        archive(stage / 'agent-kit', OUTPUT / 'supacms-agent-kit.tar.gz', 'supacms-agent-kit')
    subprocess.run(['npm', 'pack', './packages/client', '--pack-destination', str(OUTPUT)], cwd=ROOT, check=True)
    subprocess.run(['npm', 'pack', './packages/mcp', '--pack-destination', str(OUTPUT)], cwd=ROOT, check=True)
    copy_file(ROOT / 'openapi.json', OUTPUT / 'openapi.json')
    artifacts = ('supacms-source.tar.gz', f'supacms-client-{version}.tgz', f'supacms-mcp-{version}.tgz', 'supacms-agent-kit.tar.gz', 'openapi.json')
    checksums = {name: hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() for name in artifacts}
    manifest = {'version': version, 'channel': 'self-hosted', 'licensing': 'selected-see-LICENSE' if (ROOT / 'LICENSE').exists() else 'decision-pending', 'artifacts': checksums, 'verification': 'Run npm run release:verify; hosted checks are separate. This manifest is not launch approval.'}
    (OUTPUT / 'release-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    checksums['release-manifest.json'] = hashlib.sha256((OUTPUT / 'release-manifest.json').read_bytes()).hexdigest()
    (OUTPUT / 'SHA256SUMS').write_text(''.join(f'{value}  {name}\n' for name, value in checksums.items()))
    print(f'Release candidates prepared in {OUTPUT}; licensing: {manifest["licensing"]}')


if __name__ == '__main__':
    main()
