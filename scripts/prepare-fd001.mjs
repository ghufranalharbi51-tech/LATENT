import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../shared/fd001-prediction-manifest.json' with { type: 'json' };
import { verifyPredictions, verifySensors } from './verify-fd001.mjs';

const archiveUrl = 'https://codeload.github.com/jiaxiang-cheng/PyTorch-LSTM-for-RUL-Prediction/zip/7fe94452c27843f6a7bd1f794dcfb12bfd9d92de';
const importer = fileURLToPath(new URL('./import-cmapss.mjs', import.meta.url));
const publicRoot = fileURLToPath(new URL('../public/', import.meta.url));

async function prepare(archive) {
  await verifyPredictions(publicRoot);
  if (!archive && await verifySensors(publicRoot, { allowUnprepared: true })) {
    console.log('Reusing the verified FD001 catalog and sensor splits.');
    return;
  }

  const temporary = archive ? undefined : await mkdtemp(join(tmpdir(), 'latent-fd001-'));
  try {
    if (temporary) {
      archive = join(temporary, 'fd001.zip');
      execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl',
        ['--fail', '--silent', '--show-error', '--max-time', '60',
          '--max-filesize', '20000000', '--output', archive, archiveUrl], { stdio: 'inherit' });
    }
    execFileSync(process.execPath, [importer, archive, manifest.archiveSha256, 'FD001'], { stdio: 'inherit' });
    await verifySensors(publicRoot);
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}

try {
  await prepare(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
