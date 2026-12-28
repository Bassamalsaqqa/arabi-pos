import { execFileSync } from "node:child_process";
import { delimiter, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const repo = "Bassamalsaqqa/arabi-pos";
const root = resolve(import.meta.dirname, "..");
const gates = ["frontend", "backend", "backend-mysql", "e2e"];
// Never use npm's project .bin directories for Git, GitHub CLI or Bash.
const PATH = process.env.PATH.split(delimiter).filter(p => p.startsWith("/") && !p.includes("/node_modules/")).join(delimiter);

function read(program, ...args) {
  try {
    return execFileSync(program, args, {
      cwd: root, env: { ...process.env, PATH }, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    // Do not echo API responses, remote URLs, or credential diagnostics.
    throw new Error(program + " read failed. Check the checkout, GitHub CLI login and Actions/Checks read access.");
  }
}

export function current(git = (...args) => read("git", ...args)) {
  const origin = git("remote", "get-url", "origin").replace(/\.git$/, "");
  const branch = git("branch", "--show-current");
  const sha = git("rev-parse", "HEAD");
  if (!["https://github.com/" + repo, "git@github.com:" + repo, "ssh://git@github.com/" + repo].includes(origin)
      || !(branch === "main" || branch.startsWith("ci/")) || !/^[a-f0-9]{40}$/.test(sha)
      || git("status", "--porcelain", "--untracked-files=all")) {
    throw new Error("Use a clean, trusted main or ci/** branch of " + repo + ".");
  }
  return { branch, sha };
}

export async function verify({ current, get, local, sleep, log }) {
  const { branch, sha } = current();
  const ref = "git/ref/heads/" + branch.split("/").map(encodeURIComponent).join("/");
  function confirm() {
    const head = current();
    if (branch !== head.branch || sha !== head.sha || get(ref).object.sha !== sha)
      throw new Error("Local and GitHub branch heads must still match the original commit.");
  }
  confirm();
  const query = new URLSearchParams({ branch, head_sha: sha, event: "push", per_page: "1" });
  const runs = "actions/workflows/ci.yml/runs?" + query;
  let run;
  for (let poll = 0; poll < 1440; poll++) {
    const next = get(runs).workflow_runs[0];
    if (!next && !run && poll < 8) {
      await sleep(15_000);
      continue;
    }
    if (!next || !Number.isSafeInteger(next.id) || !Number.isSafeInteger(next.run_attempt)
        || next.path !== ".github/workflows/ci.yml"
        || next.event !== "push" || next.head_repository?.full_name !== repo
        || next.head_branch !== branch || next.head_sha !== sha || (run && run.id !== next.id))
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
  if (run.conclusion === "success" && jobs.every(job => job.conclusion === "success")) {
    confirm();
    return "GitHub";
  }

  // GitHub sets started_at even for pre-run denials. Never trust test output
  // or a billing annotation on one job to excuse another job's failure.
  const failed = jobs.filter(job => job.conclusion !== "success");
  if (run.conclusion !== "failure" || !failed.length || !failed.every(job =>
    job.conclusion === "failure" && job.runner_id === 0 && job.steps?.length === 0
    && job.run_attempt === run.run_attempt && Number.isSafeInteger(job.id)
    && get("check-runs/" + job.id + "/annotations").some(isDenial)
  )) throw new Error("CI did not pass. Inspect the GitHub run.");

  confirm();
  log("GitHub Actions blocked by billing or minutes. Running local checks for " + sha);
  await local(sha, branch);
  confirm();
  const latest = get(runs).workflow_runs[0];
  if (latest?.id !== run.id || latest.run_attempt !== run.run_attempt
      || latest.status !== run.status || latest.conclusion !== run.conclusion)
    throw new Error("CI attempt changed during local verification. Run verification again.");
  return "local";
}

function isDenial({ annotation_level, message }) {
  if (annotation_level !== "failure" || !/^The job was not started because /i.test(message)) return false;
  if (/recent account payments have failed|spending limit|billing (?:issue|limit)/i.test(message)) return true;
  return /(?:included|free|Actions) minutes|minutes (?:quota|allowance|for GitHub Actions)/i.test(message)
    && /exceeded|used (?:up )?all|exhausted|run out/i.test(message);
}

function local(sha, branch) {
  // Pass no credentials, application settings, database configuration or Git overrides.
  execFileSync("bash", ["scripts/ci-local.sh", sha, branch], {
    cwd: root, stdio: "inherit", env: { PATH, CI: "1" },
  });
}

if (process.argv[1] === import.meta.filename) {
  const get = path => JSON.parse(read("gh", "api", "--hostname", "github.com", "repos/" + repo + "/" + path));
  try {
    const result = await verify({ current, get, local, sleep, log: console.log });
    console.log("Verification passed (" + result + ").");
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Could not parse the GitHub response." : error.message);
    process.exitCode = 1;
  }
}
