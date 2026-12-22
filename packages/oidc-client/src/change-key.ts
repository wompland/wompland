// node change-key.ts add|keep-newest <file>: see "Changing the key" in ../README.md
import { addKey, keepNewestKey } from './own-secrets.ts';

const [, , command, file] = process.argv;
if (file === undefined || (command !== 'add' && command !== 'keep-newest')) {
  console.error('Usage: node change-key.ts add|keep-newest <file>');
  process.exit(1);
}
if (command === 'add') {
  addKey(file);
  console.log('Made a new key. Restart the womp, then approve the key in AuthWomp.');
} else {
  keepNewestKey(file);
  console.log(
    'Kept only the newest key. Restart the womp, then take the old one away in AuthWomp.',
  );
}
