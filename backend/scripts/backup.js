/**
 * CLI tool to create, verify (dry-run restore test) and restore OptiSell backups.
 *
 *   npm run backup -- list
 *   npm run backup -- create
 *   npm run backup -- verify                  # verifies the newest server backup
 *   npm run backup -- verify <folder|file.json>
 *   npm run backup -- restore <folder|file.json>
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const [command = 'list', target] = process.argv.slice(2);
const valid = ['list', 'create', 'verify', 'restore'];
if (!valid.includes(command)) {
  console.error('Usage: npm run backup -- list | create | verify [name|file.json] | restore <name|file.json>');
  process.exit(1);
}

const { closeStorage, flush, load } = await import('../src/db/store.js');
const backupSvc = await import('../src/services/backup.service.js');
await load();

const isJsonFile = (t) => Boolean(t && (t.endsWith('.json') || fs.existsSync(path.resolve(t))));

try {
  if (command === 'list') {
    const list = backupSvc.listBackups();
    if (!list.length) console.log('No backups found.');
    for (const b of list) console.log(`${b.name}\t${b.created_at}\t${b.size_bytes} bytes`);
  } else if (command === 'create') {
    const created = backupSvc.createBackup();
    console.log('Backup created:', created);
  } else if (command === 'verify') {
    let report;
    if (isJsonFile(target)) {
      const payload = JSON.parse(fs.readFileSync(path.resolve(target), 'utf8'));
      report = backupSvc.verifyBackupPayload(payload);
    } else {
      const name = target || backupSvc.listBackups()[0]?.name;
      if (!name) throw new Error('No backup available to verify');
      report = backupSvc.verifyBackupFolder(name);
    }
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } else if (command === 'restore') {
    if (!target) throw new Error('Specify a backup folder name or .json file path to restore');
    let result;
    if (isJsonFile(target)) {
      const payload = JSON.parse(fs.readFileSync(path.resolve(target), 'utf8'));
      result = await backupSvc.restoreFromPayload(payload);
    } else {
      result = await backupSvc.restoreFromFolder(target);
    }
    await flush();
    console.log('Restore completed:', JSON.stringify(result, null, 2));
  }
} finally {
  await closeStorage();
}
