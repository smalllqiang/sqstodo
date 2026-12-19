import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretsDir = resolve(root, '.secrets');

const dbPassword = randomBytes(24).toString('hex');
const files = new Map([
  ['db_password', `${dbPassword}\n`],
  ['api_token', `${randomBytes(32).toString('base64url')}\n`],
  ['database_url', `postgresql://sqstodo:${dbPassword}@db:5432/sqstodo\n`],
]);

const existing = [...files.keys()].filter((name) => existsSync(resolve(secretsDir, name)));
if (existing.length > 0) {
  console.error(
    `拒绝覆盖已存在的 secret 文件：${existing.map((name) => `.secrets/${name}`).join('、')}`,
  );
  process.exitCode = 1;
} else {
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  chmodSync(secretsDir, 0o700);
  for (const [name, content] of files) {
    const target = resolve(secretsDir, name);
    writeFileSync(target, content, { encoding: 'utf8', mode: 0o600 });
    chmodSync(target, 0o600);
    console.log(`已生成 .secrets/${name}`);
  }
  console.log('请将 .secrets/ 保存在部署主机上，不要提交到版本控制。');
}
