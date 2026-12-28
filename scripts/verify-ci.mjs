import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const repo = "Bassamalsaqqa/arabi-pos";
const root = resolve(import.meta.dirname, "..");
const gates = ["frontend", "backend", "backend-mysql", "e2e"];
// Never use npm's project .bin directories for Git, GitHub CLI or Bash.
const PATH = process.env.PATH.split(delimiter).filter(p => p.startsWith("/") && !p.includes("/node_modules/")).join(delimiter);

function command(program, ...args) {
  try {
    return execFileSync(program, args, {
      cwd: root, env: { ...process.env, PATH }, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    // Do not echo API responses, remote URLs, or credential diagnostics.
    throw new Error(program === "git" ? "Git command failed. Check the branch, origin and permissions."
      : "GitHub read failed. Check the pushed branch, GitHub CLI login and Actions/Checks read access.");
  }
}

const trustedOrigins = ["https://github.com/" + repo, "git@github.com:" + repo, "ssh://git@github.com/" + repo];
const gitCommand = (...args) => command("git", ...args);

export function current(git = gitCommand) {
  const origin = git("remote", "get-url", "origin").replace(/\.git$/, "");
  const branch = git("branch", "--show-current");
  const sha = git("rev-parse", "HEAD");
  if (!trustedOrigins.includes(origin)
      || !(branch === "main" || branch.startsWith("ci/")) || !/^[a-f0-9]{40}$/.test(sha)
      || git("status", "--porcelain", "--untracked-files=all")) {
    throw new Error("Use a clean, trusted main or ci/** branch of " + repo + ".");
  }
  return { branch, sha };
}

export function pushReviewed(sha, branch, git = gitCommand) {
  const url = git("remote", "get-url", "--push", "--all", "origin").replace(/\.git$/, "");
  if (!branch.startsWith("ci/") || !trustedOrigins.includes(url))
    throw new Error("Only a ci/** branch with one trusted push destination can be published.");
  git("push", "--no-follow-tags", "--recurse-submodules=no", "origin", sha + ":refs/heads/" + branch);
}

export async function verify({ current, get, local, sleep, log, push }, args = []) {
  if (args[0] === "--watch" && args.length !== 1)
    throw new Error("verify:ci accepts no arguments. Use push:ci or verify:local separately.");
  const { branch, sha } = current();
  if (args.length && args[0] !== "--watch") {
    if (args.length !== 2 || args[1] !== sha || !["--push", "--local"].includes(args[0]))
      throw new Error("Supply the full reviewed SHA matching the clean checkout.");
    if (args[0] === "--local") {
      log("Local-only verification of " + sha + ". GitHub status is unchanged.");
      await local(sha, branch);
      const head = current();
      if (branch !== head.branch || sha !== head.sha) throw new Error("Checkout changed during verification.");
      return "local only, GitHub verdict unverified";
    }
    push(sha, branch);
  }
  const ref = "git/ref/heads/" + branch.split("/").map(encodeURIComponent).join("/");
  function confirm() {
    const head = current();
    if (branch !== head.branch || sha !== head.sha || get(ref).object.sha !== sha)
      throw new Error("Local and GitHub branch heads must still match the original commit.");
  }
  confirm();
  const query = new URLSearchParams({ branch, head_sha: sha, event: "push", per_page: "1" });
  const runs = "actions/workflows/ci.yml/runs?" + query;
  function matches(next) {
    return Number.isSafeInteger(next?.id) && Number.isSafeInteger(next.run_attempt)
      && next.path === ".github/workflows/ci.yml" && next.event === "push"
      && next.head_repository?.full_name === repo && next.head_branch === branch && next.head_sha === sha;
  }
  let run;
  for (let poll = 0; poll < 1440; poll++) {
    const next = get(runs).workflow_runs[0];
    if (!next && !run && poll < 8) {
      await sleep(15_000);
      continue;
    }
    if (!matches(next) || (run && run.id !== next.id))
      throw new Error("No matching CI push run for this branch and commit.");
    if (!run) log("Watching " + sha + " at https://github.com/" + repo + "/actions/runs/" + next.id);
    run = next;
    if (run.status === "completed") break;
    await sleep(15_000);
  }
  if (run.status !== "completed") throw new Error("Timed out waiting for CI.");
  const { jobs, total_count } = get("actions/runs/" + run.id + "/jobs?filter=latest");
  if (total_count !== gates.length || jobs.length !== gates.length
      || !gates.every(name => jobs.some(job => job.name === name))
      || jobs.some(job => job.run_id !== run.id || job.head_sha !== sha || job.status !== "completed"))
    throw new Error("Missing or mismatched CI jobs.");
  function confirmAttempt() {
    confirm();
    const latest = get(runs).workflow_runs[0];
    if (!matches(latest) || latest.id !== run.id || latest.run_attempt !== run.run_attempt
        || latest.status !== "completed" || latest.conclusion !== run.conclusion)
      throw new Error("CI attempt changed during verification. Run verification again.");
  }
  if (run.conclusion === "success" && jobs.every(job => job.conclusion === "success")) {
    confirmAttempt();
    return "GitHub";
  }

  // GitHub sets started_at even for pre-run denials. Never trust test output
  // or a billing annotation on one job to excuse another job's failure.
  const failed = jobs.filter(job => job.conclusion !== "success");
  // A rerun can be denied after a genuine test failure on an earlier attempt.
  if (run.run_attempt !== 1 || run.conclusion !== "failure" || !failed.length || !failed.every(job =>
    job.conclusion === "failure" && job.runner_id === 0 && job.steps?.length === 0
    && job.run_attempt === run.run_attempt && Number.isSafeInteger(job.id)
    && deniedBeforeStart(get, job.id, sha)
  )) throw new Error("CI did not pass. Inspect the GitHub run.");

  confirmAttempt();
  log("GitHub Actions blocked by billing or minutes. Running local checks for " + sha);
  await local(sha, branch);
  confirmAttempt();
  return "local";
}

function deniedBeforeStart(get, id, sha) {
  const path = "check-runs/" + id;
  const check = get(path);
  const count = check.output?.annotations_count;
  if (check.id !== id || check.head_sha !== sha || check.app?.slug !== "github-actions"
      || check.conclusion !== "failure" || !Number.isInteger(count) || count < 1 || count > 100) return false;
  const annotations = get(path + "/annotations?per_page=100");
  return annotations.length === count && annotations.every(isDenial);
}

function isDenial({ annotation_level, message }) {
  if (annotation_level !== "failure" || !/^The job was not started because /i.test(message)) return false;
  if (/recent account payments have failed|spending limit|billing (?:issue|limit)/i.test(message)) return true;
  return /(?:included|free|Actions) minutes|minutes (?:quota|allowance|for GitHub Actions)/i.test(message)
    && /exceeded|used (?:up )?all|exhausted|run out/i.test(message);
}

function local(sha, branch) {
  // Pass no credentials, application settings, database configuration or Git overrides.
  const config = resolve(homedir(), ".config/arabi-pos/ci");
  const cache = resolve(homedir(), ".cache");
  const scratch = existsSync(cache) && Buffer.byteLength(cache) < 72 ? cache : "/tmp";
  execFileSync("bash", ["scripts/ci-local.sh", sha, branch, config, scratch], {
    cwd: root, stdio: "inherit", env: { PATH, CI: "1" },
  });
}

if (process.argv[1] === import.meta.filename) {
  const get = path => JSON.parse(command("gh", "api", "--hostname", "github.com", "repos/" + repo + "/" + path));
  try {
    const result = await verify({ current, get, local, sleep, log: console.log, push: pushReviewed }, process.argv.slice(2));
    console.log("Verification passed (" + result + ").");
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Could not parse the GitHub response." : error.message);
    process.exitCode = 1;
  }
}
