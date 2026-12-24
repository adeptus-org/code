import { expect, it } from "@effect/vitest"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mainRiskOf, riskOf } from "./guard.server"

// Claude's usual way to write a commit message: a here-document in a substitution.
const commit = (message: string) => `git add -A && git commit -m "$(cat <<'EOF'\n${message}\nEOF\n)"`

it("holds what rewrites or deletes pushed work, however it is written", () => {
  for (const command of [
    "git push --force",
    "git push origin main --force",
    "git push -f",
    "git push -uf origin main",
    "git push --force-with-lease=main:abc origin main",
    "git push origin +main",
    "git push origin '+main:main'",
    "git push --mirror backup",
    "git push origin --delete old",
    "git push -d origin old",
    "git push origin :old",
    "git -C /repo -c user.name=x push --force",
    "/usr/bin/git push --force",
    "npm test && git push --force",
    "npm test; git push 2>&1 --force",
    "git push \\\n  --force",
    "git status\ngit push --force",
    "(cd app && git push --force)",
    "if npm test; then git push --force; fi",
    "GIT_SSH_COMMAND='ssh -v' git push --force",
    "sudo -u me git push --force",
    "timeout 30 git push --force",
    "echo main | xargs -n 1 git push --force origin",
    "bash -lc 'git push --force'",
    `sh -c "cd app && git push \\"--force\\""`,
    "eval 'git push --force'",
    "bash <<'EOF'\ngit push --force\nEOF",
    "bash <<< 'git push --force'",
    'echo "$(git push --force)"',
    "echo `git push --force`",
    "cat <<EOF\n$(git push --force)\nEOF",
    commit("Fix it") + " && git push --force",
    commit("Fix it") + "\ngit push --force",
    "echo $'it\\'s' && git push --force",
  ]) expect.soft(riskOf(command), command).toMatch(/force-push|deletes/)
})

it("holds what deploys or publishes", () => {
  for (const command of [
    "npm run deploy",
    "npm run deploy --dry-run",
    "npm --prefix site run deploy:prod",
    "pnpm deploy:prod",
    "yarn deploy",
    "npm publish --access public",
    "npm -w packages/core publish",
    "npm run release",
    "npx wrangler deploy",
    "npx -y wrangler@4 --env prod deploy",
    "npm exec -- wrangler deploy",
    "pnpm dlx vercel --prod",
    "vercel",
    "fly deploy",
    "terraform -chdir=infra apply",
    "docker push me/app",
    "gh release create v1",
    "gh workflow run deploy.yml",
    "./scripts/deploy.sh",
    "bash scripts/deploy.sh prod",
    "node scripts/release.mjs",
    "make deploy",
    // The script comes after an option's value or another command's name.
    "npm run -w web deploy",
    "pnpm --filter web deploy",
    "pnpm -w deploy",
    "yarn workspace web deploy",
    "npx turbo run deploy",
    "make -C infra deploy",
    "deno task deploy",
    "node --import tsx scripts/deploy.ts",
    "bun alchemy.run.ts",
    "python3 -m twine upload dist/*",
    "gh -R o/r release create v1",
    "gh pr merge 12 --squash --delete-branch",
    "gh api -X DELETE repos/o/r/git/refs/heads/old",
    "npx wrangler secret put KEY",
    "npx wrangler d1 migrations apply db --remote",
    "aws s3 sync dist s3://site",
    "git push heroku main",
    "npm run build-and-deploy",
    "bash deploy.sh",
    "bash -euo pipefail scripts/deploy.sh",
    // What follows the file belongs to the script.
    "bash scripts/deploy.sh -n production",
    "node scripts/deploy.mjs -e production",
    "npm run cdk deploy",
    // The script may ignore these.
    "npm run deploy -- --help",
    "./scripts/deploy.sh --dry-run",
    "npm run check-and-deploy",
    "npm run build:publish",
    "docker compose -f docker-compose.prod.yml push",
    "npx nx run-many -t lint test deploy",
    "cf d1 execute db --remote --command 'delete from t'",
    "vercel dist --prod",
    "uv run deploy.py",
    "npx -w web wrangler deploy",
    "npx cross-env NODE_ENV=production wrangler deploy",
    "npx dotenv -e .env -- wrangler deploy",
    "pnpm recursive run deploy",
    "npx nx affected --target=deploy",
    "cf deploy",
    "vercel ./dist",
    "gh api repos/o/r/releases -f tag_name=v1",
    "docker buildx build --push .",
    "kubectl -n web rollout restart deploy/web",
    "find . -name x -exec npm publish \\;",
    "ssh host 'cd app && npm run deploy'",
  ]) expect.soft(riskOf(command), command).toBeDefined()
})

it("lets ordinary work through, also when it only mentions these", () => {
  for (const command of [
    "git push",
    "git push origin main",
    "git push -u origin feature/force-push",
    "git push --follow-tags origin HEAD:main",
    "git push -o foo origin main",
    "git push --force --dry-run",
    "git push --no-force origin main",
    "git fetch --force",
    "git checkout -f main",
    "git branch -d old",
    'git commit -m "Stop git push --force; npm run deploy"',
    commit("Don't let an agent git push --force\n\nnpm run deploy\n`git push -f` is held too."),
    "git commit -F - <<'EOF'\ngit push --force\nEOF",
    'rg "git push --force" src',
    "rg deploy src && cat docs/deploy.md",
    "cat scripts/deploy.sh",
    "# git push --force\ngit status",
    "git log --oneline > deploy.txt",
    "npm install release-it",
    "npm test -- deploy",
    "npm run build",
    "npm run typecheck && npm test",
    "npm run dev -- --port 5300 --strictPort",
    "npm publish --dry-run",
    "npx wrangler deployments list",
    "npx wrangler dev",
    "terraform plan",
    "kubectl get pods",
    "docker build -t app .",
    "gh run list --workflow deploy.yml",
    "vercel --version",
    "command -v vercel",
    "nx test deploy",
    "npx nx run deploy:test",
    "./gradlew :deploy:test",
    "node packages/deploy/build.js",
    "source deploy/.env",
    "aws deploy list-applications",
    "cargo test publish",
    "kubectl apply --dry-run=server -f x.yaml",
    "kubectl rollout status deploy/web",
    "vercel alias ls",
    "npm run build:release",
    "npm run deploy:check",
    "cf cli search deploy",
    "cf dev",
    "git ls-files | xargs grep -n vercel",
    "npm explain vercel",
    "npm help publish",
    "npx vitest run src/deploy.test.ts",
    "npx eslint src/deploy.ts",
    "node --test src/deploy.test.ts",
    "node --check scripts/release.mjs",
    "bash -n scripts/deploy.sh",
    "make -n deploy",
    "npx wrangler deploy --help",
    "terraform output apply",
    "npm run test:deploy",
    "pnpm --filter deploy-tool build",
    "gh pr merge 12 --squash",
    "npx wrangler d1 migrations apply db --local",
    "aws s3 cp s3://site/index.html .",
    "echo $((1 + 2)) 'unclosed",
    "",
  ]) expect.soft(riskOf(command), command).toBeUndefined()
})

it("keeps the agents of a conversation off the main branch, and off packages that others use", () => {
  const root = mkdtempSync(join(tmpdir(), "guard-"))
  const worktrees = join(root, ".adeptus-code/worktrees")
  const own = join(worktrees, "one")
  mkdirSync(join(own, "src"), { recursive: true })
  mkdirSync(join(root, "node_modules"))
  symlinkSync(join(root, "node_modules"), join(own, "node_modules"))
  const judge = (command: string, cwd = own) => Object.keys(mainRiskOf(command, { cwd, own, root, worktrees, target: "main" })).join()
  for (const command of [
    `cd ${root} && git merge ship-it`,
    `cd ../../.. && git commit -am x`,
    `git -C ${root} commit -am x`,
    `git -C ../../.. merge ship-it`,
    `git --git-dir=${root}/.git --work-tree=${root} commit -am x`,
    `GIT_DIR=${root}/.git git commit -am x`,
    `bash -c "cd ${root} && git pull"`,
    `(cd ${root}; git reset --hard HEAD~1)`,
    `cd "$MAIN" && git commit -am x`,
    `git update-ref refs/heads/main HEAD`,
    `git branch -f main HEAD`,
    `git fetch . HEAD:main`,
    `npm install left-pad`,
    `cd src && npm i left-pad`,
    `npm ci`,
  ]) expect([command, judge(command)]).toEqual([command, "refused"])
  expect(judge("git commit -am x", root)).toBe("refused")
  for (const command of ["git push origin main", "git push origin HEAD:main", "git push origin HEAD:refs/heads/main", "git push --all", `cd ${root} && git push`, `git -C ${root} push origin HEAD`, "gh pr merge 4 --squash"])
    expect([command, judge(command)]).toEqual([command, "asked"])
  for (const command of [
    "git add -A && git commit -m 'merge main'",
    `cd ${own} && git commit -am x`,
    `cd src && git commit -am x`,
    "git merge main",
    `git -C ${root} log main`,
    `git -C ${root} status`,
    "git push -u origin ship-it",
    "git push origin HEAD",
    "git diff main...HEAD",
    "npm test",
    "npm run typecheck",
    commit("cd /somewhere and git merge main"),
  ]) expect([command, judge(command)]).toEqual([command, ""])
  // A repository that isn't this one is none of its business.
  expect(judge(`cd ${tmpdir()} && git commit -am x`)).toBe("")
  // With packages of its own, it may change them.
  rmSync(join(own, "node_modules"))
  mkdirSync(join(own, "node_modules"))
  expect(judge("npm install left-pad")).toBe("")
  rmSync(root, { recursive: true, force: true })
})
