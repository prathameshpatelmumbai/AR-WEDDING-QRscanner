/**
 * Deploys the built dist/ folder directly to the gh-pages branch for GitHub Pages HTTPS hosting.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
if (!fs.existsSync(distDir)) {
  console.error('dist/ does not exist. Run "npm run build" first.');
  process.exit(1);
}

const worktreeDir = path.join(root, '.gh-pages-tmp');
if (fs.existsSync(worktreeDir)) {
  fs.rmSync(worktreeDir, { recursive: true, force: true });
}

// Create clean orphan commit from dist/ using an isolated git index in worktreeDir
fs.mkdirSync(worktreeDir, { recursive: true });
fs.cpSync(distDir, worktreeDir, { recursive: true });
// Disable Jekyll processing so underscore/asset paths always resolve cleanly
fs.writeFileSync(path.join(worktreeDir, '.nojekyll'), '');

const remoteUrl = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();

const run = (cmd) => execSync(cmd, { cwd: worktreeDir, stdio: 'inherit' });
run('git init -b gh-pages');
run('git config user.name "PRATHAMESH PATEL"');
run('git config user.email "prathameshpatelmumbai@users.noreply.github.com"');
run('git add -A');
run('git commit -m "chore: deploy WebAR build to GitHub Pages"');
run(`git remote add origin "${remoteUrl}"`);
run('git push -f origin gh-pages');

fs.rmSync(worktreeDir, { recursive: true, force: true });
console.log('Successfully pushed dist/ to origin gh-pages!');
