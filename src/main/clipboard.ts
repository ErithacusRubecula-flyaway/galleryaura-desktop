import { spawn } from 'node:child_process';
import { join } from 'node:path';

const SCRIPT =
  '$ErrorActionPreference="Stop";' +
  '$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))|ConvertFrom-Json;' +
  'Set-Clipboard -LiteralPath @($p)';

/**
 * Puts real files on the Windows clipboard so Explorer, mail and chat apps can paste them.
 * Electron only writes MIME types, hence PowerShell. Paths travel base64 encoded over stdin,
 * never as script text, and without the length limit of a command line.
 */
export function copyFilesToClipboard(paths: string[]): Promise<void> {
  const powershell = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', SCRIPT], {
      windowsHide: true,
      timeout: 20_000,
      stdio: ['pipe', 'ignore', 'pipe']
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `PowerShell exit ${code}`))));
    child.stdin.end(Buffer.from(JSON.stringify(paths)).toString('base64'));
  });
}
