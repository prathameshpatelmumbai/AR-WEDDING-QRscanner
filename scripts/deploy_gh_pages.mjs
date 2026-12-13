/** Publish a production build as a normal commit on the existing gh-pages branch. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const root = fs.realpathSync(process.cwd());
const dist = path.join(root, 'dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('Run npm run build first.');
const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {encoding:'utf8'}).trim();
const staging = fs.mkdtempSync(path.join(root, '.gh-pages-deploy-'));
const assertStagingPath = target => {
  const resolved = fs.realpathSync(target);
  if (resolved !== staging && !resolved.startsWith(staging + path.sep)) throw new Error('Unsafe deployment cleanup path');
  if (path.dirname(staging) !== root) throw new Error('Deployment staging must be inside the workspace');
};
const git = (...args) => execFileSync('git', args, {cwd:staging, stdio:'inherit'});
try {
  git('clone', '--branch', 'gh-pages', '--single-branch', remote, '.');
  for (const name of fs.readdirSync(staging)) {
    if (name === '.git') continue;
    const target=path.join(staging,name); assertStagingPath(target);
    fs.rmSync(target,{recursive:true,force:true});
  }
  fs.cpSync(dist, staging, {recursive:true});
  fs.writeFileSync(path.join(staging,'.nojekyll'),'');
  git('add','--all');
  git('-c','user.name=PRATHAMESH PATEL','-c','user.email=prathameshpatelmumbai@users.noreply.github.com','commit','-m','Publish custom cover and MindAR wedding invitation');
  git('push','origin','gh-pages');
} finally {
  assertStagingPath(staging);
  fs.rmSync(staging,{recursive:true,force:true});
}
